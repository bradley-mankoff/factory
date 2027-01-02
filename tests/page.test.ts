/**
 * The status page's server and the facts it serves (bin/factory_core/page/): what each project's
 * section says, how it stays right while bd or Archon is slow or broken, what the person may do from
 * it, and who counts as the person. What the browser draws from the facts is tests/page-view.test.ts.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { PROFILE_ENDING_DEMOS_LINK, factoryHome, promised, root } from "./fixtures/factory-home.ts";
import { putProgram } from "./fixtures/copy-template.ts";
import type { ArchonRun, Bead, Home } from "./fixtures/factory-home.ts";
import { asksOf, pause, servePage } from "./fixtures/page-server.ts";
import type { Ask, PageData, PageServer, Run, RunsData } from "./fixtures/page-server.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const notices = (mac: Home, pane: string): string => {
	try {
		return readFileSync(join(mac.factory, "notices", `${pane}.md`), "utf8");
	} catch {
		return "";
	}
};

const bead = (mac: Home, project: string, id: string): Bead => {
	const found = mac.beads(project).find((each) => each.id === id);
	assert.ok(found, `${project} holds ${id}`);

	return found;
};

const epic = (id: string, more: Partial<Bead> = {}): Bead => ({ id, title: `Epic ${id}`, issue_type: "epic", parent: `${id.split("-")[0]}-root`, ...more });
const task = (id: string, more: Partial<Bead> = {}): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", ...more });

/** A Run line as the main page is given it. */
const line = (each: Run): Array<string> => [each.title, each.step, each.on];

/** Puts an Ask as a Manager does. */
const ask = (mac: Home, folder: string, id: string, kind: string, question: string, pane = ""): void => {
	const asked = mac.run("factory", ["ask", id, kind, question], { cwd: folder, env: pane ? { FACTORY_PM_AGENT: pane } : {} });
	assert.equal(asked.status, 0, asked.stderr);
};

/** The round the page tests ask with its parts: Q4 to Q6, its last question's text left out. */
const pageRound = {
	heading: "Round 2",
	questions: [
		{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
		{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
		{ number: 6, title: "When does it arrive?", recommended: "From the first day" },
	],
};

/** Puts a grilling round Ask with its parts, as a Manager does. */
const askRound = (mac: Home, folder: string, id: string, pane = ""): void => {
	const asked = mac.run("factory", ["ask", id, "grilling", "--round"], { cwd: folder, env: pane ? { FACTORY_PM_AGENT: pane } : {}, input: JSON.stringify(pageRound) });
	assert.equal(asked.status, 0, asked.stderr);
};

const run = (id: string, project: string, more: Partial<ArchonRun> = {}): ArchonRun => ({
	id, status: "running", workflow_name: "factory-build", codebase_name: `someone/${project}`, started_at: "2026-12-25T10:00:00Z", ...more,
});

/** Pictures as the page sends them, judged by their content whatever a name claims: the least bytes of each kind. */
const JPEG_PICTURE = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
const PNG_PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]);
const GIF_PICTURE = Buffer.from("GIF89a.......");
const WEBP_PICTURE = Buffer.concat([Buffer.from("RIFF"), Buffer.from([8, 0, 0, 0]), Buffer.from("WEBP...")]);
const postedPicture = (bytes: Buffer, name = "photo.jpg") => ({ name, data: bytes.toString("base64") });

/** The full paths standing on lines of their own in an answer's words. */
const pathsIn = (text: string): Array<string> => text.split("\n").filter((line) => line.startsWith("/"));

/** Every file saved under the Factory's answer-pictures folder, if it stands yet. */
const pictureFilesUnder = (mac: Home): Array<string> => {
	const folder = join(mac.factory, "answer-pictures");

	if (!existsSync(folder)) {return [];}

	const walk = (where: string): Array<string> => readdirSync(where, { withFileTypes: true }).flatMap((each) => (each.isDirectory() ? walk(join(where, each.name)) : [join(where, each.name)]));

	return walk(folder);
};

/** Makes calls to a project's bd take this many seconds, or answer at once again. */
const slow = (folder: string, calls: Record<string, number>): void => { writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify(calls)); };

/** Whether each Run under the first project's Epics is marked as waiting for the person. */
const marks = (data: PageData): Array<boolean> => data.projects[0].epics.flatMap((each) => each.runs?.map((one) => one.waiting) ?? []);

const askOn = (data: PageData, project: string, id: string): Ask | undefined => asksOf(data, project).find((each) => each.bead === id);

/** What names one question in an answer the page sends, as the page now shows it: its project, Bead, Run and id. */
const shownOn = async (page: PageServer, project: string, id: string): Promise<{ project: string; bead: string; run: string | null; ask: string }> => {
	const shown = askOn(await page.data(), project, id);
	assert.ok(shown?.id, `the page shows a question on ${id}, with its id`);

	return { project, bead: id, run: shown.run, ask: shown.id };
};

void test("each project with something open or going has a section, in the person's order, each Run and question under the Epic that holds its Bead, and one section for an Epic whose Owner and Manager both run", async () => {
	const mac = factoryHome();

	const alpha = mac.project("alpha", { priority: 2, beads: [
		epic("alpha-1", { title: "The mobile page", priority: 1, metadata: { short_name: "mobile page" } }), task("alpha-1.1", { parent: "alpha-1" }),
		epic("alpha-2", { priority: 2 }), task("alpha-2.1", { parent: "alpha-2" }),
		epic("alpha-3", { priority: 2, metadata: { short_name: "aardvark list" } }), task("alpha-3.1", { parent: "alpha-3" }),
	] });

	// The Human's order on the root Bead: at P2 alpha-2 stands before alpha-3, though its name
	// ("Epic alpha-2") sorts after alpha-3's short name ("aardvark list").
	execFileSync("bd", ["-C", alpha, "update", "alpha-root", "--set-metadata", "epic_order=alpha-2,alpha-3,alpha-1"], { env: mac.env });

	mac.project("Zulu", { priority: 0, beads: [epic("Zulu-1")] });
	mac.project("beta", { priority: 0, due: "2099-01-01", beads: [epic("beta-1"), epic("beta-2", { status: "closed" })] });
	const gamma = mac.project("gamma", { priority: 1, beads: [task("gamma-1")] });
	mac.project("quiet", { priority: 0, beads: [epic("quiet-1", { status: "closed" })] });
	mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle", session: "/a/session" });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder: alpha, state: "working" });
	const owner = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder: alpha, state: "idle" });
	mac.runs([
		run("run-build", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["work"], metadata: { terminal_graph: { node_ids: ["bead", "work", "land"] } } }),
		run("run-question", "alpha", { user_message: "pm-alpha · Which feed is best?", workflow_name: "factory-research" }),
		run("run-review", "alpha", { user_message: "eo-alpha-alpha-1 · alpha-1", workflow_name: "factory-epic-review" }),
		run("run-other-epic", "alpha", { user_message: "em-alpha-alpha-1 · alpha-2.1" }),
		run("run-third-epic", "alpha", { user_message: "pm-alpha · alpha-3.1" }),
		run("run-elsewhere", "not-listed", { user_message: "pm-not-listed · other-1" }),
		run("run-gate", "gamma", { status: "paused", user_message: "pm-gamma · gamma-1", working_path: gamma, question: "Does it look right?" }),
	]);
	const session = ["s-1", "run-step", "", "alpha", "work", "alpha-1", "alpha-1.1", "run-build", "factory-build", "work", "codex-a", "gpt-6.1-lumen", "high", "1", "x", "2026-12-25T10:00:00Z", "", "", ""];
	assert.equal(mac.run("record", ["session", ...session]).status, 0);
	const at = new Date().toISOString();
	assert.equal(mac.run("record", ["session", "a-session", "manager", "eo-alpha-alpha-1", alpha, "eo", "alpha-1", "", "", "", "", "owner-login", "owner-model", "high", String(owner.pid), "x", at, at, at, ""]).status, 0);
	ask(mac, alpha, "alpha-1.1", "decision", "Should the second Bead start today?", "pm-alpha");
	ask(mac, alpha, "alpha-root", "decision", "A question on the project itself?");

	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(data.counts, { projects: 2, epics: 3, runs: 6 }, "a Run of a project this Mac does not list counts nowhere");
	assert.deepEqual(
		data.projects.map((each) => [each.project, each.priority, each.due ?? null, each.open_epics, each.run_count]),
		[["beta", 0, "2099-01-01", 1, 0], ["Zulu", 0, null, 1, 0], ["gamma", 1, null, 0, 1], ["alpha", 2, null, 3, 5]],
	);
	const beta = data.projects.find((each) => each.project === "beta");
	assert.deepEqual([beta?.open_epics, beta?.epics], [1, []], "a resting Epic has no section and stands in its project's count");

	const [first] = data.projects.slice(-1);
	assert.deepEqual(first.runs?.map(line), [["Which feed is best?", "", ""]], "a research Run, asking on no Bead, stands at the project's own level");
	assert.deepEqual(first.asks.map((each) => each.question), ["A question on the project itself?"], "a question on the root Bead stands at the project's own level");
	assert.deepEqual(first.epics.map((each) => each.id), ["alpha-1", "alpha-2", "alpha-3"], "Epic sections stand in the order of the Epics page: by level, then by place in the root Bead's epic_order");
	const [held, second, third] = first.epics;
	assert.deepEqual([held.name, held.run_count, held.asks.map((each) => each.question)], ["mobile page", 2, ["Should the second Bead start today?"]], "one section for the Epic, named by its short name, its question under it whoever asked it");
	assert.deepEqual([first.open_ask_count, first.epics.map((each) => each.ask_count)], [2, [1, 0, 0]], "the facts hold how many questions wait in each section, the project's with its Epics'");
	assert.deepEqual([held.manager?.pane, held.manager?.on], ["eo-alpha-alpha-1", "owner-model/high"], "the section carries its Epic Owner's facts — its model and thinking level only — never its Epic Manager's");
	assert.deepEqual(Object.keys(held.manager ?? {}).sort(), ["on", "pane", "role"], "no login, no time of its last answer and no usage stands in an Epic Owner's facts");
	assert.ok(!JSON.stringify(held.manager).includes("owner-login"), "the Epic Owner's login is not in its facts at all");
	assert.deepEqual(held.runs?.map(line), [["Bead alpha-1.1", "work", "gpt-6.1-lumen/high"], ["Epic review", "", ""]], "each of an Epic's Runs stands under it, whichever pane started it");
	assert.deepEqual(held.runs?.[0].steps?.map((each) => [each.name, each.on, each.role ?? null, each.state]).filter((each) => each[0] === "work"), [["work", "gpt-6.1-lumen/high", "work", "now"]], "each Run line carries its steps for folding open on the main page, each step's model without its login");
	assert.ok(!(held.runs?.[0].steps ?? []).some((each) => each.on.includes("codex-a")), "no step's login stands in the main page's facts");
	assert.deepEqual([third.name, third.manager ?? null, third.runs?.map(line)], ["aardvark list", null, [["Bead alpha-3.1", "", ""]]], "an Epic with only a Run going has a section, with nothing when no Owner runs");
	assert.deepEqual([second.name, second.runs?.map(line)], ["Epic alpha-2", [["Bead alpha-2.1", "", ""]]]);
	assert.doesNotMatch(JSON.stringify([first.runs, ...first.epics.flatMap((each) => each.runs ?? [])]), /(em|eo|pm)-alpha|factory-(build|research|epic-review)/, "a Run's line on the main page names no pane and no Workflow");
	assert.deepEqual(asksOf(data, "gamma").map((each) => [each.kind, each.run, each.question]), [["gate", "run-gate", "Does it look right?"]]);
});

void test("a new question on an Epic without a section gives it one through the re-read of that one project, before the next full build, and its answer takes the section away again", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { title: "Quiet epic" }), task("alpha-1.1", { parent: "alpha-1" })] });
	// The answer's Notice needs a Manager to take it, or factory answer waits a minute for one to start.
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	// A cache longer than this test runs in: no full build can supply or remove
	// the section here, so only the quick re-read of this one project can.
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "600" });
	assert.deepEqual((await page.data()).projects[0].epics, [], "the resting Epic has no section yet");
	ask(mac, folder, "alpha-1.1", "decision", "Now?");

	const held = await page.until("the Epic's section through the quick re-read", (data) => {
		const found = data.projects[0]?.epics?.find((each) => each.id === "alpha-1");

		return found?.asks.some((each) => each.question === "Now?") ? found : false;
	});

	assert.deepEqual([held.name, held.ask_count, held.asks.map((each) => each.question)], ["Quiet epic", 1, ["Now?"]]);
	assert.deepEqual((await page.data()).projects[0].asks, [], "its question stands in the Epic's section, not at the project's level");
	assert.deepEqual((await page.data()).counts, { projects: 1, epics: 1, runs: 0 }, "the line at the top counts the section the re-read made");
	assert.equal(mac.run("factory", ["answer", "--yes", "alpha-1.1", "Yes"], { cwd: folder }).status, 0);
	await page.until("the Epic's section gone through the quick re-read", (data) => (data.projects[0]?.epics?.length === 0 && data.counts.epics === 0 ? data : false));
	assert.deepEqual((await page.data()).counts, { projects: 0, epics: 0, runs: 0 }, "and stops counting it when the question is answered");
});

void test("Epic sections stand in the Epics page's order in the full build and in the quick re-read of one project alike", async () => {
	const mac = factoryHome();

	const folder = mac.project("alpha", { beads: [
		epic("alpha-1", { priority: 1 }), task("alpha-1.1", { parent: "alpha-1" }),
		epic("alpha-2", { priority: 2 }), task("alpha-2.1", { parent: "alpha-2" }),
	] });

	mac.runs([
		run("run-2", "alpha", { user_message: "em-alpha-alpha-2 · alpha-2.1" }),
		run("run-1", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.1" }),
	]);

	// A cache longer than this test runs in: no full build can reorder the sections here, so
	// only the quick re-read of this one project can.
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "600" });
	assert.deepEqual((await page.data()).projects[0].epics.map((each) => each.id), ["alpha-1", "alpha-2"], "the full build reads the order from Beads: P1 before P2");
	// The Human's word, through the one command agents may place an Epic by: alpha-2 to the start
	// of P1, ahead of alpha-1 in the same level — a move the old by-priority-then-name order
	// could not show, since "Epic alpha-1" sorts before "Epic alpha-2".
	assert.equal(mac.run("factory", ["place", "alpha-2", "P1", "--first"], { cwd: folder }).status, 0);

	const held = await page.until("the re-read sections in the new order", (data) => {
		const ids = data.projects[0]?.epics?.map((each) => each.id) ?? [];

		return ids.join() === "alpha-2,alpha-1" ? data : false;
	});

	assert.deepEqual(held.projects[0].epics.map((each) => each.id), ["alpha-2", "alpha-1"], "the quick re-read of the one changed project gives the sections the same order the full build would");
});

void test("an Epic section a Manager alone holds stands through a quick re-read, whether the record can be read or not", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2"), task("alpha-2.1", { parent: "alpha-2" })] });
	const owner = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder, state: "idle" });
	const at = new Date().toISOString();
	assert.equal(mac.run("record", ["session", "a-session", "manager", "eo-alpha-alpha-1", folder, "eo", "alpha-1", "", "", "", "", "owner-login", "owner-model", "high", String(owner.pid), "x", at, at, at, ""]).status, 0);
	// A cache longer than this test runs in, as in the re-read test above: only
	// the quick re-read of this one project can change the sections here.
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "600" });
	assert.deepEqual((await page.data()).projects[0].epics.map((each) => [each.id, each.manager?.pane]), [["alpha-1", "eo-alpha-alpha-1"]], "the Owner's section stands alone at first");
	ask(mac, folder, "alpha-2.1", "decision", "Now?");

	const held = await page.until("both Epics through the quick re-read", (data) => {
		const epics = data.projects[0]?.epics ?? [];

		return epics.some((each) => each.id === "alpha-1") && epics.some((each) => each.id === "alpha-2" && each.asks.some((one) => one.question === "Now?")) ? data : false;
	});

	assert.deepEqual(held.projects[0].epics.map((each) => each.id), ["alpha-1", "alpha-2"], "the section a Manager alone holds stands through the re-read");
	const store = join(mac.factory, "record.db");
	chmodSync(store, 0o000);

	try {
		assert.equal(mac.run("factory", ["ask", "alpha-2.1", "decision", "--replace", "And now?"], { cwd: folder }).status, 0);

		const kept = await page.until("the Owner's section through a re-read that cannot read the record", (data) => {
			const epics = data.projects[0]?.epics ?? [];

			return epics.some((each) => each.id === "alpha-1") && epics.some((each) => each.id === "alpha-2" && each.asks.some((one) => one.question === "And now?")) ? data : false;
		});

		assert.deepEqual(kept.projects[0].epics.map((each) => each.id), ["alpha-1", "alpha-2"], "an unreadable record is not read as no Manager running");
		assert.equal(kept.projects[0].epics.find((each) => each.id === "alpha-1")?.manager?.pane, "eo-alpha-alpha-1", "and its row stands as the build left it");
	} finally {
		chmodSync(store, 0o644);
	}
});

void test("an Epic section whose Owner has ended shows no Manager row after the quick re-read", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	const owner = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder, state: "idle" });
	const at = new Date().toISOString();
	assert.equal(mac.run("record", ["session", "a-session", "manager", "eo-alpha-alpha-1", folder, "eo", "alpha-1", "", "", "", "", "owner-login", "owner-model", "high", String(owner.pid), "x", at, at, at, ""]).status, 0);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "600" });
	assert.equal((await page.data()).projects[0].epics[0]?.manager?.pane, "eo-alpha-alpha-1");
	owner.kill();
	ask(mac, folder, "alpha-1.1", "decision", "Now?");

	const held = await page.until("the section through the quick re-read", (data) => {
		const found = data.projects[0]?.epics?.find((each) => each.id === "alpha-1");

		return found?.asks.some((each) => each.question === "Now?") ? found : false;
	});

	assert.equal(held.manager ?? null, null, "no Owner runs, so the section shows nothing where its row stood");
});

void test("the GM, the Project Manager and the Epic Owner each carry only the model and thinking level they run on", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const at = new Date().toISOString();

	const session = (id: string, label: string, folder: string, role: string, epicId: string, login: string, model: string, thinking: string, pid?: number) => {
		assert.equal(mac.run("record", ["manager-state", String(pid), "idle", id, ""]).status, 0);
		assert.equal(mac.run("record", ["session", id, "manager", label, folder, role, epicId, "", "", "", "", login, model, thinking, String(pid), "x", at, at, at, ""]).status, 0);
	};

	const gm = mac.manager("gm", { role: "gm", folder: mac.home, state: "idle" });
	const pm = mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle" });
	const eo = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder: alpha, state: "idle" });
	session("gm-session", "gm", mac.home, "gm", "", "gm-login", "gm-model", "high", gm.pid);
	session("pm-session", "pm-alpha", alpha, "pm", "", "pm-login", "pm-model", "medium", pm.pid);
	session("eo-session", "eo-alpha-alpha-1", alpha, "eo", "alpha-1", "eo-login", "eo-model", "low", eo.pid);
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual([data.gm?.pane, data.gm?.on], ["gm", "gm-model/high"], "the GM at the top carries its model and thinking level");
	const alphaEntry = data.projects.find((each) => each.project === "alpha");
	assert.deepEqual([alphaEntry?.manager?.pane, alphaEntry?.manager?.on], ["pm-alpha", "pm-model/medium"], "the Project Manager carries its model and thinking level");
	assert.deepEqual(alphaEntry?.epics[0]?.manager?.on, "eo-model/low", "the Epic Owner carries its model and thinking level");
	assert.deepEqual([Object.keys(data.gm ?? {}).sort(), Object.keys(alphaEntry?.manager ?? {}).sort()], [["on", "pane", "role"], ["on", "pane", "role"]], "no login, no time and no usage stands in the GM's or the Project Manager's facts");
	assert.ok(!JSON.stringify([data.gm, alphaEntry?.manager, alphaEntry?.epics[0]?.manager]).includes("-login"), "no Manager's login is in the facts the main page is given");
});

void test("each Manager's facts and each build's line give the role its session recorded, and none where the session names none or a role the Factory does not have", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" }), task("alpha-1.2", { parent: "alpha-1" })] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const at = new Date().toISOString();

	const session = (id: string, label: string, folder: string, sessionRole: string, epicId: string, model: string, pid: number) => {
		assert.equal(mac.run("record", ["manager-state", String(pid), "idle", id, ""]).status, 0);
		assert.equal(mac.run("record", ["session", id, "manager", label, folder, sessionRole, epicId, "", "", "", "", "a-login", model, "high", String(pid), "x", at, at, at, ""]).status, 0);
	};

	const gm = mac.manager("gm", { role: "gm", folder: mac.home, state: "idle" });
	const pm = mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle" });
	const eo = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder: alpha, state: "idle" });
	const pmBeta = mac.manager("pm-beta", { role: "pm", folder: beta, state: "idle" });
	session("gm-session", "gm", mac.home, "gm", "", "gm-model", gm.pid);
	session("pm-session", "pm-alpha", alpha, "pm", "", "pm-model", pm.pid);
	// The Epic Owner's session runs on a retired role's Chain seat: the session's role stands, not the Manager's own.
	session("eo-session", "eo-alpha-alpha-1", alpha, "spec-review", "alpha-1", "eo-model", eo.pid);
	session("pm-beta-session", "pm-beta", beta, "", "", "beta-model", pmBeta.pid);
	mac.runs([
		run("run-build", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["work"] }),
		run("run-old", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.2", active_nodes: ["work"] }),
	]);
	const stepSession = (id: string, beadId: string, runId: string, role: string, model: string) => assert.equal(mac.run("record", ["session", id, "run-step", "", "alpha", role, "alpha-1", beadId, runId, "factory-build", "work", "a-login", model, "high", "1", "x", at, "", "", ""]).status, 0);
	stepSession("s-build", "alpha-1.1", "run-build", "work", "build-model");
	stepSession("s-old", "alpha-1.2", "run-old", "standards-review", "old-model");
	const page = await servePage(mac);
	const data = await page.data();
	const alphaEntry = data.projects.find((each) => each.project === "alpha");
	const betaEntry = data.projects.find((each) => each.project === "beta");
	assert.deepEqual([data.gm?.role, alphaEntry?.manager?.role, alphaEntry?.epics[0]?.manager?.role ?? null, betaEntry?.manager?.role ?? null], ["gm", "pm", null, null], "the GM and the Project Manager give their sessions' roles, the Epic Owner whose session names a role the Factory does not have and the Project Manager whose session names none give none");
	assert.deepEqual(Object.keys(data.gm ?? {}).sort(), ["on", "pane", "role"], "the role stands beside the model, and no login with it");
	assert.deepEqual(alphaEntry?.epics[0]?.runs?.map((each) => [each.title, each.step, each.on, each.role ?? null]), [["Bead alpha-1.1", "work", "build-model/high", "work"], ["Bead alpha-1.2", "work", "old-model/high", null]], "each build's line gives its step, what it runs on and its session's role, and none where the session's role is one the Factory does not have");
});

void test("where the list of the Factory's roles cannot be read, the facts keep the role each session recorded instead of reading the missing list as no role", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	const at = new Date().toISOString();

	const session = (id: string, label: string, folder: string, sessionRole: string, epicId: string, model: string, pid: number) => {
		assert.equal(mac.run("record", ["manager-state", String(pid), "idle", id, ""]).status, 0);
		assert.equal(mac.run("record", ["session", id, "manager", label, folder, sessionRole, epicId, "", "", "", "", "a-login", model, "high", String(pid), "x", at, at, at, ""]).status, 0);
	};

	const gm = mac.manager("gm", { role: "gm", folder: mac.home, state: "idle" });
	const pm = mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle" });
	const eo = mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder: alpha, state: "idle" });
	session("gm-session", "gm", mac.home, "gm", "", "gm-model", gm.pid);
	session("pm-session", "pm-alpha", alpha, "", "", "pm-model", pm.pid);
	session("eo-session", "eo-alpha-alpha-1", alpha, "eo", "alpha-1", "eo-model", eo.pid);
	mac.runs([run("run-build", "alpha", { user_message: "em-alpha-alpha-1 · alpha-1.1", active_nodes: ["work"], metadata: { terminal_graph: { node_ids: ["work", "land"] } } })]);
	assert.equal(mac.run("record", ["session", "s-build", "run-step", "", "alpha", "work", "alpha-1", "alpha-1.1", "run-build", "factory-build", "work", "a-login", "build-model", "high", "1", "x", at, "", "", ""]).status, 0);
	// The page's server run from a copied bin/ whose one list of roles cannot be read, as in tests/page-chains.test.ts.
	const copied = join(dirname(mac.home), "copied-bin-roles");
	cpSync(join(root, "bin"), copied, { recursive: true, filter: (from) => !from.includes("__pycache__") });
	writeFileSync(join(copied, "archon-roles"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
	const page = await servePage(mac, {}, copied);
	const data = await page.data();
	const alphaEntry = data.projects.find((each) => each.project === "alpha");
	assert.deepEqual([data.gm?.role, alphaEntry?.manager?.role ?? null, alphaEntry?.epics[0]?.manager?.role], ["gm", null, "eo"], "a Manager whose session recorded a role keeps it unchecked where the list could not be read, and one whose session recorded none still gives none");
	assert.deepEqual(alphaEntry?.epics[0]?.runs?.map((each) => each.role ?? null), ["work"], "and a build's line keeps its step session's recorded role the same way");
	const runs = promised<RunsData>((await page.ask("/runs/data.json")).body);
	const shown = runs.projects?.[0]?.epics[0]?.runs[0];
	assert.deepEqual([shown?.role, shown?.steps.map((each) => each.role ?? null)], ["work", ["work", null]], "and the Runs page's Run and its steps keep their recorded roles while the list is unread");
});

void test("providers in use name each account a running Manager last answered on and a going Run's current step runs on, once per account, with its limits, and no login of a step that is over", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	const at = new Date().toISOString();

	const answered = (label: string, folder: string, role: string, epicId: string, login: string, model: string, thinking: string) => {
		const manager = mac.manager(label, { role, folder, epic: epicId || undefined, state: "idle" });
		assert.equal(mac.run("record", ["manager-state", String(manager.pid), "idle", `${label}-session`, ""]).status, 0);
		assert.equal(mac.run("record", ["session", `${label}-session`, "manager", label, folder, role, epicId, "", "", "", "", login, model, thinking, String(manager.pid), "x", at, at, at, ""]).status, 0);
	};

	// The GM on claude-bridge and the Project Manager on anthropic reach one Claude account between them.
	answered("gm", mac.home, "gm", "", "claude-bridge", "gm-model", "high");
	answered("pm-alpha", alpha, "pm", "", "anthropic", "pm-model", "medium");
	const bars = join(mac.home, ".local", "state", "bars");
	mkdirSync(bars, { recursive: true });
	writeFileSync(join(bars, "usage-bar.json"), JSON.stringify({
		schema: "bar-snapshot/1", title: "Usage", generatedAt: "2026-12-13T18:00:00Z", refreshSeconds: 60,
		sections: [
			{ kind: "meters", id: "claude", title: "Claude", subtitle: "Max plan", items: [{ id: "five_hour", name: "5 Hour", fraction: 0.12, value: { text: "12% used", value: 12, unit: "%", color: "green" }, resetsAt: "2099-01-01T00:00:00Z" }] },
			{ kind: "meters", id: "opencode-go", title: "OpenCode Go", items: [{ id: "rolling", name: "5 Hour", fraction: 0.5, value: { text: "50% used", value: 50, unit: "%", color: "orange" }, resetsAt: "2099-01-01T00:00:00Z" }] },
		],
	}));
	mac.runs([{
		id: "run-1", status: "running", workflow_name: "factory-build", codebase_name: "x/alpha", working_path: alpha,
		user_message: "pm-alpha \u00b7 alpha-1.1", active_nodes: ["work"], started_at: "2026-12-25T10:00:00Z",
		metadata: { terminal_graph: { node_ids: ["review", "work"] } },
	}]);

	const stepSession = (node: string, login: string, started: string) => {
		assert.equal(mac.run("record", ["session", `s-${node}`, "run-step", "", "alpha", "work", "", "alpha-1.1", "run-1", "factory-build", node, login, "step-model", "high", "1", "x", started, "", "", ""]).status, 0);
	};

	stepSession("review", "previous-login", "2026-12-25T09:00:00Z");
	stepSession("work", "opencode-go", "2026-12-25T10:00:00Z");
	const page = await servePage(mac);
	const data = await page.data();
	assert.equal(data.providers?.runs_not_known, false, "Archon answered which Runs are going");
	assert.equal(data.providers?.usage_taken_at, "2026-12-13T18:00:00Z", "the time the usage was taken comes with it");
	assert.deepEqual(data.providers?.in_use.map((each) => [each.name, each.section?.items?.map((item) => item.name)]), [["Claude", ["5 Hour"]], ["OpenCode Go", ["5 Hour"]]], "the two accounts stand once each, with their limits");
	assert.deepEqual(data.providers?.in_use[0]?.section?.items?.[0]?.value, { text: "12% used", value: 12, unit: "%", color: "green" }, "Claude stands with the limits the snapshot gives it");
	assert.ok(!JSON.stringify(data.providers).includes("previous-login"), "a login of a step that is over is not among them");
	assert.ok(!JSON.stringify(data.providers).includes("claude-bridge") && !JSON.stringify(data.providers).includes("anthropic"), "the raw logins of a known account are not the name shown for it");
});

void test("a login the snapshot does not know, on a Mac with no snapshot, stands with its name and no section, two logins of one known account stand once, and the Runs' providers are not known while Archon cannot be read", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const at = new Date().toISOString();

	const answered = (label: string, folder: string, role: string, epicId: string, login: string, model: string) => {
		const manager = mac.manager(label, { role, folder, epic: epicId || undefined, state: "idle" });
		assert.equal(mac.run("record", ["manager-state", String(manager.pid), "idle", `${label}-session`, ""]).status, 0);
		assert.equal(mac.run("record", ["session", `${label}-session`, "manager", label, folder, role, epicId, "", "", "", "", login, model, "high", String(manager.pid), "x", at, at, at, ""]).status, 0);
	};

	answered("gm", mac.home, "gm", "", "claude-bridge", "gm-model");
	answered("pm-alpha", alpha, "pm", "", "mystery-provider", "pm-model");
	answered("em-alpha-alpha-1", alpha, "em", "alpha-1", "anthropic", "em-model");
	mac.stand("archon-broken", "");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(data.providers, { in_use: [{ name: "claude-bridge", section: null }, { name: "mystery-provider", section: null }], runs_not_known: true, usage_taken_at: null }, "each unknown login stands with its name and no usage, the GM's and the Epic Manager's one account once, and the Runs' are said to be not known");
});

void test("a login a snapshot that stands does not name stands beside the known account with its name and no section", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const at = new Date().toISOString();

	const answered = (label: string, folder: string, role: string, login: string, model: string) => {
		const manager = mac.manager(label, { role, folder, state: "idle" });
		assert.equal(mac.run("record", ["manager-state", String(manager.pid), "idle", `${label}-session`, ""]).status, 0);
		assert.equal(mac.run("record", ["session", `${label}-session`, "manager", label, folder, role, "", "", "", "", "", login, model, "high", String(manager.pid), "x", at, at, at, ""]).status, 0);
	};

	answered("gm", mac.home, "gm", "claude-bridge", "gm-model");
	answered("pm-alpha", alpha, "pm", "mystery-provider", "pm-model");
	const bars = join(mac.home, ".local", "state", "bars");
	mkdirSync(bars, { recursive: true });
	writeFileSync(join(bars, "usage-bar.json"), JSON.stringify({
		schema: "bar-snapshot/1", title: "Usage", generatedAt: "2026-12-13T18:00:00Z", refreshSeconds: 60,
		sections: [{ kind: "meters", id: "claude", title: "Claude", items: [{ id: "five_hour", name: "5 Hour", fraction: 0.12, value: { text: "12% used", value: 12, unit: "%", color: "green" }, resetsAt: "2099-01-01T00:00:00Z" }] }],
	}));
	const page = await servePage(mac);
	const data = await page.data();
	assert.equal(data.providers?.runs_not_known, false, "Archon answered which Runs are going");
	assert.deepEqual(data.providers?.in_use.map((each) => [each.name, each.section?.title ?? null]), [["Claude", "Claude"], ["mystery-provider", null]], "the known account stands with its section and the login no section names stands with its name and no section, though a snapshot stands");
});

void test("a Manager that has not answered yet and a GM that does not run show no line", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const at = new Date().toISOString();
	const pm = mac.manager("pm-alpha", { role: "pm", folder: alpha, state: "idle" });
	// The record already names what this Manager runs on, but it has answered nothing yet.
	assert.equal(mac.run("record", ["manager-state", String(pm.pid), "idle", "pm-session", ""]).status, 0);
	assert.equal(mac.run("record", ["session", "pm-session", "manager", "pm-alpha", alpha, "pm", "", "", "", "", "", "pm-login", "pm-model", "high", String(pm.pid), "x", at, at, "", ""]).status, 0);
	const page = await servePage(mac);
	const data = await page.data();
	assert.equal(data.gm ?? null, null, "no GM runs, so the top section carries none");
	assert.equal(data.projects.find((each) => each.project === "alpha")?.manager ?? null, null, "a Manager that has not answered yet shows no line, though the record names its login, model and thinking level");
});

void test("a project's open Epics are not known until a Beads read of it has finished, and are said to be not known rather than none", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	mac.manager("eo-alpha-alpha-1", { role: "eo", epic: "alpha-1", folder, state: "idle" });
	slow(folder, { list: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.deepEqual([data.projects[0]?.open_epics, data.projects[0]?.epics?.map((each) => each.id)], [null, ["alpha-1"]], "bd answered nothing in time, so the count is unknown while its Owner's section stands");
	slow(folder, {});
	const read = await page.until("the project's Beads read finished", (each) => (each.projects[0]?.open_epics === 2 ? each : false));
	assert.equal(read.projects[0].open_epics, 2, "and the count the finished read answers");
});

void test("while Archon cannot be read the page still shows the Managers and the questions, and the Runs page says so", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	mac.stand("archon-broken", "");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual([data.counts, asksOf(data, "alpha").length], [{ projects: 1, epics: 1, runs: null }, 1], "Runs Archon cannot name are not known, never counted as none");
	assert.equal(data.projects[0].run_count, null, "and the project's own Run count says the same");
	assert.deepEqual([data.runs_building, data.projects_going], [null, null], "what goes now is not known while Archon cannot be read, not stated as a number");
	assert.match((await page.ask("/runs/data.json")).body, /Archon could not be read/);
});

void test("a project shown for its Runs alone stays while Archon cannot be read, with its Runs not known", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [task("alpha-1")] });
	mac.runs([run("run-live", "alpha", { user_message: "pm-alpha · alpha-1" })]);
	const page = await servePage(mac);
	assert.deepEqual([(await page.data()).projects.map((each) => each.project), (await page.data()).projects[0].run_count], [["alpha"], 1]);
	mac.stand("archon-broken", "");
	const kept = await page.until("the picture made without Archon", (each) => (each.counts.runs === null ? each : false));
	assert.deepEqual([kept.projects.map((each) => each.project), kept.projects[0].run_count, kept.counts], [["alpha"], null, { projects: 1, epics: 0, runs: null }], "the project does not leave for a read that could not say, and no 0 stands for its Runs");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	const again = await page.until("Archon answering again", (each) => (each.counts.runs === 1 ? each : false));
	assert.equal(again.projects[0].run_count, 1, "and the count the answering Archon gives stands again");
});

void test("the project's priority is its root Bead's, never that of another Bead carrying the label", async () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 3, beads: [task("alpha-1", { labels: ["project-root"], priority: 0, parent: "alpha-2" }), epic("alpha-2")] });
	const page = await servePage(mac);
	assert.equal((await page.data()).projects[0].priority, 3);
	const changed = await page.act("/priority", { project: "alpha", priority: 1 });
	assert.deepEqual([changed.status, bead(mac, "alpha", "alpha-root").priority, bead(mac, "alpha", "alpha-1").priority], [200, 1, 0]);
	assert.equal((await page.data()).projects[0].priority, 1, "the next poll shows it");
});

void test("a spec-review question brings its Spec and a landing question its closed Beads and branch", async () => {
	const mac = factoryHome();

	const folder = mac.project("alpha", { beads: [
		epic("alpha-1", { description: "# The page\n\nWhat it does." }),
		epic("alpha-2", { labels: ["epic-branch:alpha-2-the-list"] }),
		task("alpha-2.2", { parent: "alpha-2", status: "closed", title: "Second" }), task("alpha-2.1", { parent: "alpha-2", status: "closed", title: "First" }),
		task("alpha-2.3", { parent: "alpha-2" }), task("alpha-2.1.1", { parent: "alpha-2.1", status: "closed" }),
	] });

	ask(mac, folder, "alpha-1", "spec-review", "Approve this Spec?");
	ask(mac, folder, "alpha-2", "landing", "Land it?");
	ask(mac, folder, "alpha-root", "landing", "Move develop onto main?");
	const data = await (await servePage(mac)).data();
	assert.equal(askOn(data, "alpha", "alpha-1")?.spec, "# The page\n\nWhat it does.");
	const landing = askOn(data, "alpha", "alpha-2");
	assert.deepEqual([landing?.closed_beads?.map((each) => each.title).sort(), landing?.change_branch], [["First", "Second"], "alpha-2-the-list"]);
	assert.equal(askOn(data, "alpha", "alpha-root")?.change_branch, "develop");
});

void test("the server reads nothing until the page asks, and builds at most once in its cache's length", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([]);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "60" });
	const reads = () => mac.log("archon").split("\n").filter((line) => line.includes("--status")).length;
	assert.equal(reads(), 0);
	await page.data();
	const once = reads();
	await Promise.all([page.data(), page.data(), page.data()]);
	assert.ok(once > 0);
	assert.equal(reads(), once);
});

void test("when nobody asked the page for longer than a minute, the first answer holds a Manager started meanwhile", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac, { HUB_STALE_AFTER_SECONDS: "1" });
	assert.deepEqual((await page.data()).projects[0].epics, [], "no section stands while no Manager of the Epic runs");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	await pause(1.3);
	const first = await page.data();
	assert.deepEqual(first.projects[0].epics.map((each) => each.id), ["alpha-1"], "the first answer after the quiet minute waited for the new build, and holds the Manager");
});

void test("when that fresh read takes longer than its limit, the last state is served with the time it was taken until a newer one comes", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac, { HUB_STALE_AFTER_SECONDS: "1", HUB_FRESH_WAIT_SECONDS: "1", HUB_ARCHON_TIMEOUT_SECONDS: "10" });
	const first = await page.data();
	assert.deepEqual([first.projects[0].epics.map((each) => each.id), first.stale ?? false, first.built_at !== undefined], [["alpha-1"], false, true]);
	mac.manager("em-alpha-alpha-2", { role: "em", epic: "alpha-2", folder, state: "idle" });
	mac.stand("archon-runs-slow", "4");
	await pause(1.3);
	const began = Date.now();
	const served = await page.data();
	assert.ok(Date.now() - began < 3500, "the wait for the new build is bounded");
	assert.deepEqual([served.projects[0].epics.map((each) => each.id), served.stale, served.built_at], [["alpha-1"], true, first.built_at], "the last state stands, said to be as of when it was taken");
	const fresh = await page.until("the newer state", (each) => (!each.stale && each.projects[0]?.epics.some((one) => one.id === "alpha-2") ? each : false));
	assert.deepEqual([fresh.stale, fresh.built_at === first.built_at], [false, false], "until a poll brings the new one, whose time stands in its place");
});

void test("a build that ends in failure lets the next one start", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	assert.deepEqual((await page.data()).projects[0].epics, []);
	const store = join(mac.factory, "record.db");
	chmodSync(store, 0o000);

	try {
		await pause(0.6);
		await page.data();
		await pause(0.5);
	} finally {
		chmodSync(store, 0o644);
	}

	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const held = await page.until("the section from the build after the failed one", (each) => (each.projects[0]?.epics.some((one) => one.id === "alpha-1") ? each : false));
	assert.deepEqual(held.projects[0].epics.map((each) => each.id), ["alpha-1"], "the failed build cleared its claim, so this build ran");
});

void test("a synchronous build that fails before it starts lets the next poll build", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const projectsFile = join(mac.home, ".config", "factory", "projects");

	chmodSync(projectsFile, 0o000);

	try {
		await assert.rejects(page.ask("/data.json"));
	} finally {
		chmodSync(projectsFile, 0o644);
	}

	const data = await page.data();

	assert.deepEqual(data.projects.map((each) => each.project), ["alpha"], "the failed first build left no claim standing for the next poll to wait behind for ever");
});

void test("a quick re-read keeps the gates' own unfinished flag from the entry it patches, though a newer build has read the gates whole and not landed yet", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });

	mac.runs([run("run-gate", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1.1", working_path: alpha, question: "Right?" })]);
	mac.stand("archon-broken", "");
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "8" });
	const first = await page.data();

	assert.deepEqual([first.projects.find((each) => each.project === "alpha")?.open_ask_count, first.projects.find((each) => each.project === "alpha")?.asks_incomplete], [0, true], "the server starts while Archon refuses, so alpha's gate is not known whole");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	slow(beta, { list: 20 });
	await pause(0.6);

	const attentions = () => mac.log("archon").split("\n").filter((line) => line.includes("attention")).length;
	const beforeBuild = attentions();

	void page.data();

	for (let tries = 0; attentions() <= beforeBuild && tries < 100; tries++) {await pause(0.1);}

	assert.ok(attentions() > beforeBuild, "the newer build is reading alpha's gate");
	await pause(1);
	ask(mac, alpha, "alpha-1.1", "decision", "Now?");

	const patched = await page.until("the quick re-read", (each) => (asksOf(each, "alpha").some((one) => one.question === "Now?") && asksOf(each, "alpha").length === 1 ? each : false));
	const alphaEntry = patched.projects.find((each) => each.project === "alpha");

	assert.deepEqual([alphaEntry?.open_ask_count, alphaEntry?.asks_incomplete, alphaEntry?.epics[0]?.asks_incomplete], [1, true, true], "the patched entry's gates were not read whole, and the newer build that read them whole has not landed yet");

	const landed = await page.until("the newer build landed", (each) => (asksOf(each, "alpha").length === 2 && !each.projects.find((one) => one.project === "alpha")?.asks_incomplete ? each : false));

	assert.deepEqual(asksOf(landed, "alpha").map((each) => each.question).sort(), ["Now?", "Right?"], "once the build lands, the gate and the Bead question stand together and the words go");
});

void test("a gate that arrives after a whole read and cannot be described is not counted as none", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [task("alpha-1")] });
	const page = await servePage(mac);

	assert.deepEqual((await page.data()).projects, [], "no gate, and nothing open, so no project stands");

	const folder = join(mac.home, "projects", "alpha");

	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	mac.stand("archon-broken-args", "get gate-1");

	const refused = await page.until("the arriving gate refused", (each) => (each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([refused.projects[0].project, refused.projects[0].open_ask_count, asksOf(refused, "alpha")], ["alpha", 0, []], "Archon listed the gate but could not describe it and nothing was kept for it: not whole, beside a number of none read");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	const read = await page.until("the gate described", (each) => (asksOf(each, "alpha").length === 1 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([read.projects[0].open_ask_count, read.projects[0].asks_incomplete], [1, false]);
});

void test("a project that was not on the page is not put there by a comments read that could not finish, by the quick re-read or by the build after it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "2" });

	assert.deepEqual((await page.data()).projects, [], "nothing stands in alpha, so no project is on the page");

	ask(mac, folder, "alpha-1", "decision", "Now?");
	slow(folder, { comments: 5 });

	const patched = await page.data();

	assert.deepEqual(patched.projects, [], "the quick re-read could not read the question's comments, and alpha was not there before, so it is not put there");

	await pause(3);

	assert.deepEqual((await page.data()).projects, [], "and the build that read the Beads the same way does not put it there either");

	slow(folder, {});

	const read = await page.until("the question read", (each) => (asksOf(each, "alpha").length === 1 ? each : false));

	assert.deepEqual([read.projects[0]?.open_ask_count, read.projects[0]?.asks_incomplete], [1, false], "once the comments can be read the question stands, and alpha with it");
});

void test("a project whose only standing reason is a question that cannot be read keeps its place when the Beads themselves cannot be read next", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2")] });

	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	ask(mac, folder, "alpha-1", "decision", "One?");
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "2", HUB_ARCHON_TIMEOUT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "alpha stands for its first question, read whole");
	assert.equal((await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Done." })).status, 200);

	ask(mac, folder, "alpha-2", "decision", "Two?");
	slow(folder, { comments: 5 });

	const unread = await page.until("the second question unread", (each) => (each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([unread.projects.map((each) => each.project), unread.projects[0]?.open_ask_count, asksOf(unread, "alpha")], [["alpha"], 0, []], "the first question is answered and the second could not be read: alpha, already there, keeps its place with nothing read");

	writeFileSync(join(folder, ".beads", "broken"), "");
	// A changed manifest, so the cached Beads read is not served again and the build really does fall back.
	writeFileSync(join(folder, ".beads", "dolt", ".dolt", "noms", "manifest"), "a different store state");

	// The first build to land may have begun before the Beads broke; the next began after it landed, so after the break.
	const landed = await page.until("a build landed", (each) => (each.built_at !== unread.built_at ? each : false));
	const still = await page.until("the next build landed under the broken Beads", (each) => (each.built_at !== landed.built_at ? each : false));

	assert.deepEqual([still.projects.map((each) => each.project), still.projects[0]?.open_ask_count, still.projects[0]?.asks_incomplete], [["alpha"], 0, true], "the Beads themselves cannot be read now, through the fallback read: alpha still keeps its place, said not known");

	rmSync(join(folder, ".beads", "broken"));
	slow(folder, {});

	const read = await page.until("both reads whole again", (each) => (asksOf(each, "alpha").map((one) => one.question).includes("Two?") && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([read.projects[0]?.open_ask_count, asksOf(read, "alpha").map((each) => each.question)], [1, ["Two?"]], "once the reads finish the second question stands and the words go");
});

void test("a resting project is not put on the page by a gates read that could not finish, while a project already there keeps its place and the words", async () => {
	const mac = factoryHome();

	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.project("beta", { beads: [epic("beta-1", { status: "closed" }), task("beta-1.1", { parent: "beta-1", status: "closed" })] });
	const page = await servePage(mac);

	assert.deepEqual((await page.data()).projects.map((each) => each.project), ["alpha"], "beta rests: nothing open in it, so it stands nowhere");

	mac.stand("archon-broken", "");

	const unread = await page.until("the failed gates read", (each) => (each.counts.runs === null ? each : false));

	assert.deepEqual(unread.projects.map((each) => each.project), ["alpha"], "no paused Run could be read for any project, so no question is known to wait in beta, and beta is not put there by the failed read");
	assert.equal(unread.projects[0]?.asks_incomplete, true, "alpha, already on the page, keeps its place and says its questions are not known beside its number");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));

	const read = await page.until("Archon answering again", (each) => (each.counts.runs === 0 ? each : false));

	assert.deepEqual([read.projects.map((each) => each.project), read.projects[0]?.asks_incomplete], [["alpha"], false], "once the read finishes the words go, and beta still rests off the page");
});

void test("a cut-off comments read followed by a refusing Archon keeps the Bead question's number with the gates said beside it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });

	ask(mac, folder, "alpha-1.1", "decision", "Now?");
	slow(folder, { comments: 5 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "2" });
	const first = await page.data();

	assert.deepEqual([first.projects[0].open_ask_count, first.projects[0].asks_incomplete], [0, true], "the comments could not be read and nothing was kept");

	slow(folder, {});
	mac.stand("archon-broken", "");

	const refused = await page.until("the Bead question read while Archon refuses", (each) => (asksOf(each, "alpha").length === 1 && each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([refused.projects[0].open_ask_count, refused.projects[0].epics[0]?.asks_incomplete, asksOf(refused, "alpha").map((each) => each.question)], [1, true, ["Now?"]], "the Bead question counts again, and the gates' failed read is said beside it");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));

	const read = await page.until("Archon answering again", (each) => (asksOf(each, "alpha").length === 1 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.equal(read.projects[0].asks_incomplete, false);
});

void test("a cut-off comments read followed by a quick re-read keeps the shown question and says more may wait", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2")] });

	ask(mac, folder, "alpha-1", "decision", "One?");
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "2", HUB_CACHE_SECONDS: "600" });

	assert.deepEqual([(await page.data()).projects[0].open_ask_count, (await page.data()).projects[0].asks_incomplete], [1, false]);

	slow(folder, { comments: 6 });
	ask(mac, folder, "alpha-2", "decision", "Two?");

	const patched = await page.until("the quick re-read with cut-off comments", (each) => (asksOf(each, "alpha").length === 1 && each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([patched.projects[0].open_ask_count, asksOf(patched, "alpha").map((each) => each.question)], [1, ["One?"]], "the shown question is kept whole, and the unread Bead's question is said beside its number");

	slow(folder, {});
	assert.equal(mac.run("factory", ["ask", "alpha-2", "decision", "--replace", "Two again?"], { cwd: folder }).status, 0);

	const read = await page.until("both questions read", (each) => (asksOf(each, "alpha").length === 2 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual(read.projects[0].open_ask_count, 2);
});

void test("after an answer, the next poll waits at most the fresh wait for its build and serves the last state without the answered question", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");
	assert.equal((await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." })).status, 200);

	const began = Date.now();
	const served = await page.data();

	assert.ok(Date.now() - began < 4000, "the poll after the answer did not wait out the hanging listing's six seconds");
	assert.deepEqual([askOn(served, "alpha", "alpha-1"), served.built_at, served.stale], [undefined, first.built_at, true], "the last state stands without the answered question, said to be as of the time it was taken whatever its age");

	const landed = await page.until("the build the hanging listing held up", (each) => (each.counts.runs === null ? each : false));

	assert.equal(askOn(landed, "alpha", "alpha-1"), undefined, "and the build that lands still does not put the answered question back");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const current = await page.until("Archon answering again", (each) => (each.counts.runs === 0 ? each : false));

	assert.equal(current.counts.runs, 0);
});

void test("after an answer, when builds fail the page serves the last state without the answered question instead of an error", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");
	assert.equal((await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." })).status, 200);

	const store = join(mac.factory, "record.db");

	chmodSync(store, 0o000);

	try {
		const served = await page.data();

		assert.deepEqual([askOn(served, "alpha", "alpha-1"), served.built_at], [undefined, first.built_at], "the last state, without the answered question, instead of a dropped connection");
	} finally {
		chmodSync(store, 0o644);
	}

	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });

	const held = await page.until("a build after the failures", (each) => (each.projects[0]?.epics.some((one) => one.id === "alpha-1") ? each : false));

	assert.deepEqual(held.projects[0].epics.map((each) => each.id), ["alpha-1"], "and the next build runs once the record can be read again");
});

void test("an answer that is refused keeps its still-open question in the last state the page falls back on", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });

	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the gate stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");
	mac.stand("archon-broken-args", "reject");

	const refused = await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, decision: "no", answer: "Send it back." });

	assert.deepEqual([refused.status, /could not reject/.test(refused.message)], [409, true], refused.message);

	const began = Date.now();
	const served = await page.data();

	assert.ok(Date.now() - began < 4000, "the poll after the refusal is bounded like one after a recorded answer");
	assert.deepEqual([asksOf(served, "alpha").map((each) => each.question), served.projects[0].open_ask_count, served.stale], [["Right?"], 1, true], "nothing was recorded, so the question stays, and the state is said to be as of its taken time");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	const landed = await page.until("the build after the refusal", (each) => (each.counts.runs === 1 && !each.stale ? each : false));

	assert.deepEqual([asksOf(landed, "alpha").map((each) => each.question), landed.projects[0].asks_incomplete], [["Right?"], false]);
});

void test("an answer recorded on a Bead whose Notice could not be left leaves the last state, and is still refused to the page as it was", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2", FACTORY_TELL_TIMEOUT_SECONDS: "0.05" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");

	const refused = await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." });

	assert.deepEqual([refused.status, /could not tell pm-alpha/.test(refused.message)], [409, true], refused.message);
	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["answered"], "the answer was recorded on the Bead before its Notice failed");

	const began = Date.now();
	const served = await page.data();

	assert.ok(Date.now() - began < 4000, "the poll after the recorded answer is bounded");
	assert.deepEqual([asksOf(served, "alpha"), served.projects[0].open_ask_count, served.stale], [[], 0, true], "a recorded answer's question is not put back because its Notice failed: factory answer ends 3 there, and the page takes the question out on 3 as on 0");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const landed = await page.until("the build after the recorded answer", (each) => (each.counts.runs === 0 ? each : false));

	assert.equal(askOn(landed, "alpha", "alpha-1"), undefined, "and the build that lands still does not put it back");
});

void test("a gate Archon took whose Bead comment Beads refused leaves the last state and the gates last shown, so it stays away while Archon cannot be read", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });

	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1.1", working_path: folder, question: "Right?" })]);
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1.1");

	assert.deepEqual([shown?.question, marks(first)], ["Right?", [true]], "the gate stands before it is answered, its Run marked as waiting");

	mac.stand("archon-hang-args", "workflow runs --all");
	writeFileSync(join(folder, ".beads", "broken"), "");

	const refused = await page.act("/answer", { project: "alpha", bead: "alpha-1.1", run: shown?.run, ask: shown?.id, answer: "Yes", decision: "yes" });

	rmSync(join(folder, ".beads", "broken"));

	assert.deepEqual([refused.status, /has no record of the answer/.test(refused.message)], [409, true], refused.message);

	const served = await page.data();

	assert.deepEqual([asksOf(served, "alpha"), served.projects[0].open_ask_count, marks(served), served.stale], [[], 0, [false], true], "Archon took the gate's answer, so its question and its Run's mark leave the kept state though Beads refused the comment: factory answer ends 3 there");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));
	mac.stand("archon-broken", "");

	const unread = await page.until("a build whose gates read Archon refused", (each) => (each.counts.runs === null ? each : false));

	assert.deepEqual([asksOf(unread, "alpha"), unread.projects[0].asks_incomplete], [[], true], "the answered gate does not come back from the gates last shown while Archon cannot be read");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));

	const landed = await page.until("Archon answering again", (each) => (each.counts.runs === 1 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual(asksOf(landed, "alpha"), [], "and the gate stays gone once Archon answers again");
});

void test("an answer whose last label Beads refused leaves the kept state, the comment standing recorded and the waiting label gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2", BD_FAIL_LABEL: "answered" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");

	const refused = await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." });

	assert.deepEqual([refused.status, /bd label add failed/.test(refused.message)], [409, true], refused.message);
	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, [], "the comment was written and waiting-on-human taken off; only the answered label was refused, so the answer is in state and factory answer ends 3");
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);

	const served = await page.data();

	assert.deepEqual([asksOf(served, "alpha"), served.stale], [[], true], "the question leaves the kept state on 3, though the reply to the page is still 409");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const landed = await page.until("the build after the recorded answer", (each) => (each.counts.runs === 0 ? each : false));

	assert.equal(askOn(landed, "alpha", "alpha-1"), undefined, "and the landed build does not put it back");
});

void test("an answer recorded before its Manager could not be looked up leaves the kept state, with no traceback for the page to show", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");
	const store = join(mac.factory, "record.db");

	chmodSync(store, 0o000);

	let refused: Awaited<ReturnType<typeof page.act>>;

	try {
		refused = await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." });
	} finally {
		chmodSync(store, 0o644);
	}

	assert.deepEqual([refused.status, /recorded the Human's answer on alpha-1, but/.test(refused.message), /Traceback/.test(refused.message)], [409, true, false], refused.message);
	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["answered"], "the answer was recorded before the Manager lookup failed");

	const served = await page.data();

	assert.deepEqual([asksOf(served, "alpha"), served.stale], [[], true], "only what followed the recorded answer failed, so factory answer ends 3 and the question leaves the kept state");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const landed = await page.until("the build after the recorded answer", (each) => (each.counts.runs === 0 ? each : false));

	assert.equal(askOn(landed, "alpha", "alpha-1"), undefined, "and the landed build does not put it back");
});

void test("an answered gate stays away when a build that began before the answer finishes after it, into memory the next failed gates read merges from", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });

	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1.1", working_path: folder, question: "Right?" })]);
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	slow(folder, { list: 6 });
	const page = await servePage(mac, { HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1.1");

	assert.equal(shown?.question, "Right?", "the gate stands before it is answered");

	await pause(0.6);
	const lists = () => mac.log("bd").split("\n").filter((line) => line.startsWith("list")).length;
	const beforeBuild = lists();

	void page.data();

	for (let tries = 0; lists() <= beforeBuild && tries < 100; tries++) {await pause(0.1);}

	assert.ok(lists() > beforeBuild, "a background build is reading alpha's Beads, slowly");

	const answered = await page.act("/answer", { project: "alpha", bead: "alpha-1.1", run: shown?.run, ask: shown?.id, answer: "Yes", decision: "yes" });

	assert.equal(answered.status, 200, answered.message);

	mac.stand("archon-broken", "");

	const unread = await page.until("a build landed while Archon refuses", (each) => (each.counts.runs === null ? each : false));

	assert.deepEqual([asksOf(unread, "alpha"), unread.projects[0]?.asks_incomplete], [[], true], "the build that began before the answer finished after it, but the gate it read does not come back from the gates last shown");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	slow(folder, {});

	const landed = await page.until("Archon answering again", (each) => (each.counts.runs === 1 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual(asksOf(landed, "alpha"), [], "and the gate stays gone once Archon answers again");
});

void test("an answered Bead question does not come back through the fallback read when the project's Beads cannot be read just after the answer", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the question stands before it is answered");
	assert.equal((await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answer: "Ship it tonight." })).status, 200);
	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["answered"], "the answer is recorded on the Bead");

	writeFileSync(join(folder, ".beads", "broken"), "");

	const unread = await page.until("a build through the fallback read", (each) => (each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual([asksOf(unread, "alpha"), unread.projects[0]?.open_ask_count], [[], 0], "the fallback read merged what was last shown beside what it could not read, but the answered question is not among what was last shown any more");

	rmSync(join(folder, ".beads", "broken"));

	const landed = await page.until("the Beads readable again", (each) => (each.counts.runs === 0 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual(asksOf(landed, "alpha"), [], "and it stays gone once the Beads can be read again");
});

void test("a round answered by number leaves the last state whole, with nothing said to wait behind its number", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });

	askRound(mac, folder, "alpha-1");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "6", HUB_FRESH_WAIT_SECONDS: "2" });
	const first = await page.data();
	const shown = askOn(first, "alpha", "alpha-1");

	assert.ok(shown?.id, "the round stands before it is answered");

	mac.stand("archon-hang-args", "workflow runs --all");

	const posted = await page.act("/answer", { project: "alpha", bead: "alpha-1", run: shown.run, ask: shown.id, answers: [{ number: 4, yes: true }, { number: 5, yes: true }, { number: 6, yes: true }] });

	assert.equal(posted.status, 200, posted.message);
	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["answered"], "the round was answered in full");

	const began = Date.now();
	const served = await page.data();

	assert.ok(Date.now() - began < 4000, "the poll after the round answer is bounded");
	assert.deepEqual([asksOf(served, "alpha"), served.projects[0].open_ask_count, served.projects[0].asks_incomplete, served.stale], [[], 0, false, true], "the answered round is not put back, and nothing of it is said to wait: every question of the round was recorded, the unanswered ones as left open");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const landed = await page.until("the build after the round answer", (each) => (each.counts.runs === 0 && !each.projects[0]?.asks_incomplete ? each : false));

	assert.deepEqual(asksOf(landed, "alpha"), [], "and the landed build agrees: nothing stands");
});

void test("a gates read cut off at the page's limit leaves no Archon process running behind it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });

	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Alpha?" })]);
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });

	assert.equal(asksOf(await page.data(), "alpha").length, 1);

	mac.stand("archon-hang-args", "attention");
	await pause(0.6);

	const began = Date.now();

	void page.data();

	const cut = await page.until("the cut-off gates read", (each) => (each.projects[0]?.asks_incomplete ? each : false));

	assert.ok(Date.now() - began < 3500, "the build ended at the page's limit");
	assert.equal(asksOf(cut, "alpha").length, 1, "and the gate last shown stands");

	const pid = Number(readFileSync(join(mac.env.STAND_INS ?? "", "archon-hang.pid"), "utf8").trim());

	await pause(0.5);

	assert.throws(() => process.kill(pid, 0), "no hanging Archon child was orphaned behind the cut-off factory asks");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const read = await page.until("the gates read whole again", (each) => (!each.projects[0]?.asks_incomplete ? each : false));

	assert.equal(asksOf(read, "alpha").length, 1);
});

void test("a project that joins by a quick re-read shows no 0 for Runs while Runs are not known", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { status: "closed" }), task("alpha-1.1", { parent: "alpha-1" })] });

	mac.stand("archon-broken-args", "--status running");
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "600" });
	const first = await page.data();

	assert.deepEqual([first.projects, first.counts.runs], [[], null], "nothing open, and the Runs are not known");

	ask(mac, folder, "alpha-1.1", "decision", "Now?");

	const joined = await page.until("the project joined by the quick re-read", (each) => (each.projects[0] && asksOf(each, "alpha").length === 1 ? each : false));

	assert.deepEqual([joined.projects[0].run_count, joined.projects[0].epics[0]?.run_count, joined.counts.runs], [null, null, null], "no 0 stands for Runs that are not known, in the project, its Epic, or the counts");
});

void test("an answer is recorded while the build its own recording started is still running, and that build does not put it back", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "One?");
	ask(mac, folder, "alpha-2", "decision", "Two?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "10" });
	const [one, two] = [await shownOn(page, "alpha", "alpha-1"), await shownOn(page, "alpha", "alpha-2")];
	mac.stand("archon-runs-slow", "6");
	assert.equal((await page.act("/answer", { ...one, answer: "Yes one." })).status, 200);
	const listings = () => mac.log("archon").split("\n").filter((line) => line.includes('"runs"')).length;
	const beforeBuild = listings();
	const building = page.data();

	for (let tries = 0; listings() <= beforeBuild && tries < 100; tries++) {await pause(0.1);}

	assert.ok(listings() > beforeBuild, "the build the first answer started is running");

	const began = Date.now();
	assert.equal((await page.act("/answer", { ...two, answer: "Yes two." })).status, 200);
	assert.ok(Date.now() - began < 4000, "the second answer did not wait behind the build the first one started");
	const settled = await building;
	assert.deepEqual(asksOf(settled, "alpha"), [], "neither answered question is put back by the build that began before the second answer");
});

void test("a new question shows at once though a build waits on slow gates, and stays when that older build ends", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-2")] });
	const page = await servePage(mac);
	await page.data();
	mac.stand("archon-slow", "3");
	await pause(0.6);
	await page.data();
	const began = Date.now();
	ask(mac, folder, "alpha-2", "decision", "Now?");
	await page.until("the new question", (data) => askOn(data, "alpha", "alpha-2"));
	assert.ok(Date.now() - began < 3000, "it did not wait for the build");

	while (Date.now() - began < 5000) {
		assert.ok(askOn(await page.data(), "alpha", "alpha-2"), "and it stays");
		await pause(0.2);
	}
});

void test("one project's slow Beads hold up neither the page nor another project's question", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const page = await servePage(mac);
	await page.data();
	slow(alpha, { comments: 6 });
	ask(mac, alpha, "alpha-1", "decision", "Slow?");
	ask(mac, beta, "beta-1", "decision", "Quick?");
	const began = Date.now();
	const first = await page.data();
	assert.ok(Date.now() - began < 4000, "a poll waits two seconds at most");
	assert.ok(askOn(first, "beta", "beta-1") ?? await page.until("the quick project's question", (data) => askOn(data, "beta", "beta-1"), 3));
});

void test("a project whose Beads cannot be listed keeps its place, its questions and what each is judged by, and an answered one leaves", async () => {
	const mac = factoryHome();

	const folder = mac.project("alpha", { priority: 1, due: "2099-01-01", beads: [
		epic("alpha-1", { description: "The Spec." }), epic("alpha-2", { labels: ["epic-branch:the-branch"] }), task("alpha-2.1", { parent: "alpha-2", status: "closed", title: "Done" }),
	] });

	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "landing", "Land?");
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	await page.data();
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	slow(folder, { list: 4, show: 4 });
	ask(mac, folder, "alpha-2.1", "decision", "And this?");
	const data = await page.until("the question asked while the list is cut off", (each) => (askOn(each, "alpha", "alpha-2.1") ? each : false));
	assert.deepEqual([data.projects[0].priority, data.projects[0].due, data.projects[0].open_epics], [1, "2099-01-01", 2]);
	assert.equal(askOn(data, "alpha", "alpha-1")?.spec, "The Spec.");
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.closed_beads, askOn(data, "alpha", "alpha-2")?.change_branch], [[{ id: "alpha-2.1", title: "Done" }], "the-branch"]);
	assert.equal(mac.run("factory", ["answer", "--yes", "alpha-2", "Yes"], { cwd: folder }).status, 0);
	await page.until("the answered question gone", (each) => !askOn(each, "alpha", "alpha-2") && askOn(each, "alpha", "alpha-1"));
});

void test("what a question is judged by is said to be unread when no read of it ever ended", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." }), epic("alpha-2", { labels: ["epic-branch:the-branch"] })] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "landing", "Land?");
	slow(folder, { list: 4, show: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.match(askOn(data, "alpha", "alpha-1")?.spec ?? "", /could not be read/);
	assert.equal(askOn(data, "alpha", "alpha-2")?.landing_context_unread, true);
	slow(folder, {});
	const read = await page.until("the branch once it can be read", (each) => (askOn(each, "alpha", "alpha-2")?.change_branch ? each : false));
	assert.deepEqual([askOn(read, "alpha", "alpha-1")?.spec, askOn(read, "alpha", "alpha-2")?.landing_context_unread], ["The Spec.", false]);
});

void test("a question whose words cannot be read again stays as it was shown, while another's answer takes that one away", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "The slow one?");
	ask(mac, folder, "alpha-2", "decision", "The other?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	const other = await shownOn(page, "alpha", "alpha-2");
	slow(folder, { "comments alpha-1": 4 });
	assert.equal((await page.act("/answer", { ...other, answer: "Yes." })).status, 200);
	await page.until("the answered question gone", (data) => !askOn(data, "alpha", "alpha-2") && askOn(data, "alpha", "alpha-1")?.question === "The slow one?");
	const again = await page.act("/answer", { ...other, answer: "Yes." });
	assert.deepEqual([again.status, /no longer open/.test(again.message)], [409, true]);
});

void test("gates Archon cannot list stay as they were shown, for that project alone", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [task("alpha-1")] });
	const beta = mac.project("beta", { beads: [task("beta-1")] });
	const waiting = run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: alpha, question: "Alpha?" });
	mac.runs([waiting, run("gate-b", "beta", { status: "paused", user_message: "pm-beta · beta-1", working_path: beta, question: "Beta?" })]);
	const page = await servePage(mac);
	assert.equal(asksOf(await page.data(), "beta").length, 1);
	mac.stand("archon-broken", "alpha");
	mac.runs([waiting]);
	const data = await page.until("beta's answered gate gone", (each) => (asksOf(each, "beta").length === 0 ? each : false));
	assert.deepEqual(asksOf(data, "alpha").map((each) => each.question), ["Alpha?"]);
});

void test("gates stay as they were shown while the paused Runs cannot be read", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Alpha?" })]);
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "0" });
	assert.equal(asksOf(await page.data(), "alpha").length, 1);
	mac.stand("archon-broken", "");
	const kept = await page.until("a picture made without Archon", (each) => (each.counts.runs === null ? each : false));
	assert.deepEqual(asksOf(kept, "alpha").map((each) => each.question), ["Alpha?"]);
	mac.runs([]);
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	await page.until("the answered gate gone", (each) => asksOf(each, "alpha").length === 0);
});

void test("a Bead question whose comments cannot be read is not counted as none waiting, and a project not already there is put there only once it is read", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [task("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1"), task("beta-1.1", { parent: "beta-1" })] });
	ask(mac, alpha, "alpha-1", "decision", "Alpha?");
	ask(mac, beta, "beta-1.1", "decision", "Beta?");
	slow(alpha, { comments: 5 });
	slow(beta, { comments: 5 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "2" });
	const data = await page.data();
	const alphaEntry = data.projects.find((each) => each.project === "alpha");
	const betaEntry = data.projects.find((each) => each.project === "beta");
	assert.equal(alphaEntry, undefined, "nothing read of alpha's only question, and alpha was not on the page before: the failed read does not put it there (fac-as77.24.16)");
	assert.deepEqual([betaEntry?.epics[0]?.ask_count, betaEntry?.epics[0]?.asks_incomplete, betaEntry?.asks_incomplete], [0, true, true], "beta stands for its open Epic, so the Epic holding its unread Bead says its questions are not known beside a number of none read");
	slow(alpha, {});
	slow(beta, {});
	const read = await page.until("both questions read", (each) => (asksOf(each, "alpha").length === 1 && asksOf(each, "beta").length === 1 ? each : false));
	assert.deepEqual([read.projects.find((each) => each.project === "alpha")?.asks_incomplete, read.projects.find((each) => each.project === "beta")?.epics[0]?.asks_incomplete], [false, false], "once the reads finish the words go");
});

void test("a gate Archon listed but could not describe makes the gates not whole, beside the gate that was read", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2")] });

	const gates = (first: string) => [
		run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: first }),
		run("gate-2", "alpha", { status: "paused", user_message: "pm-alpha · alpha-2", working_path: folder, question: "Two?" }),
	];

	mac.runs(gates("One?"));
	mac.stand("archon-broken-args", "get gate-2");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual([asksOf(data, "alpha").map((each) => each.question), data.projects[0].open_ask_count, data.projects[0].asks_incomplete], [["One?"], 1, true], "the read gate keeps its number and the unread one is said beside it, though nothing was kept for it");

	mac.runs(gates("One again?"));
	const again = await page.until("the changed first gate on a still unfinished read", (each) => (asksOf(each, "alpha")[0]?.question === "One again?" ? each : false));
	assert.deepEqual([again.projects[0].open_ask_count, again.projects[0].asks_incomplete], [1, true], "a later unfinished read is still not whole, not read whole because a gate stands last shown");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));
	const read = await page.until("both gates described", (each) => (asksOf(each, "alpha").length === 2 ? each : false));
	assert.deepEqual([read.projects[0].open_ask_count, read.projects[0].asks_incomplete], [2, false], "once Archon describes both, the words go");
});

void test("a question read whole keeps its number when a later Archon read fails, with more may wait beside it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	ask(mac, folder, "alpha-1.1", "decision", "Now?");
	const page = await servePage(mac);
	const first = await page.data();
	assert.deepEqual([first.projects[0].open_ask_count, first.projects[0].asks_incomplete, first.projects[0].epics[0]?.asks_incomplete], [1, false, false]);
	mac.stand("archon-broken", "");
	const failed = await page.until("the failed gates read", (each) => (each.projects[0]?.asks_incomplete ? each : false));
	assert.deepEqual([failed.projects[0].open_ask_count, failed.projects[0].epics[0]?.ask_count, failed.projects[0].epics[0]?.asks_incomplete, asksOf(failed, "alpha").map((each) => each.question)], [1, 1, true, ["Now?"]], "the question just read keeps its red number, and the failed read is said beside it");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken"));
	const read = await page.until("the gates read whole again", (each) => (asksOf(each, "alpha").length === 1 && !each.projects[0]?.asks_incomplete ? each : false));
	assert.equal(read.projects[0].asks_incomplete, false);
});

void test("questions from a fallback read that did not finish are not read whole on the next poll either, and a project whose Beads were never read stays said not known", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1"), task("alpha-1.1", { parent: "alpha-1" })] });
	const beta = mac.project("beta", { beads: [task("beta-1")] });
	ask(mac, alpha, "alpha-1.1", "decision", "Alpha?");
	const gate = (question: string) => run("run-gate", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1.1", working_path: alpha, question });
	mac.runs([gate("Gate?")]);
	slow(alpha, { list: 4, export: 4 });
	slow(beta, { list: 4, export: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1", HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.deepEqual([data.projects.map((each) => each.project), data.projects.find((each) => each.project === "alpha")?.open_epics, data.projects.find((each) => each.project === "alpha")?.asks_incomplete], [["alpha", "beta"], null, true], "beta, whose Beads were never read and which holds no question, is shown as not known rather than left out");
	mac.runs([gate("Gate again?")]);
	const again = await page.until("the changed gate through another unfinished fallback", (each) => (asksOf(each, "alpha").some((one) => one.question === "Gate again?") ? each : false));
	assert.equal(again.projects.find((each) => each.project === "alpha")?.asks_incomplete, true, "nothing was ever read whole in between, so the count is still not whole");
	slow(alpha, {});
	slow(beta, {});
	const read = await page.until("both projects read whole", (each) => (each.projects.find((one) => one.project === "alpha")?.open_ask_count === 2 && !each.projects.find((one) => one.project === "alpha")?.asks_incomplete ? each : false));
	assert.deepEqual([read.projects.find((one) => one.project === "alpha")?.epics[0]?.ask_count, read.projects.some((one) => one.project === "beta")], [2, false], "the Epic holds both questions once read, and beta, now known to hold nothing open, leaves");
});

void test("a question's comments and Spec are read once while no Bead changes, and again in the next picture after one does", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." }), task("alpha-2")] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	ask(mac, folder, "alpha-2", "decision", "Which one?");
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "0" });
	const reads = () => ["comments alpha-1 ", "comments alpha-2 ", "show alpha-1 "].map((call) => mac.log("bd").split("\n").filter((line) => line.startsWith(call)).length);
	// Only the read of the Runs going asks for the pending ones with their steps, and it does once a picture.
	const pictures = () => mac.log("archon").split("\n").filter((line) => line.includes('"pending"') && line.includes('"--verbose"')).length;

	/** Polls until the server has made this many more whole pictures. */
	const more = async (count: number): Promise<PageData> => {
		const enough = pictures() + count;

		return page.until("more pictures", (data) => (pictures() >= enough ? data : false));
	};

	const before = reads();
	await page.data();
	await more(3);
	assert.deepEqual(reads(), before.map((count) => count + 1));
	assert.equal(mac.run("factory", ["ask", "alpha-2", "decision", "--replace", "And now?"], { cwd: folder }).status, 0);
	// Waited for, because a poll that has waited its two seconds for the re-read serves the last build.
	await page.until("the replaced question", (data) => askOn(data, "alpha", "alpha-2")?.question === "And now?");
	// A picture under way while the question was replaced may read once more, so the count starts after it.
	await more(3);
	const replaced = reads();
	assert.ok(replaced.every((count, index) => count > before[index] + 1), "all are read again once a Bead changed");
	const data = await more(3);
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.question, askOn(data, "alpha", "alpha-1")?.spec], ["And now?", "The Spec."]);
	assert.deepEqual(reads(), replaced, "and not again while none changes");
});

void test("a read of comments that failed is tried again in the next picture, though no Bead changed", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "The Spec." })] });
	ask(mac, folder, "alpha-1", "spec-review", "Approve?");
	slow(folder, { comments: 4, show: 4 });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1", HUB_CACHE_SECONDS: "0" });
	assert.equal(askOn(await page.data(), "alpha", "alpha-1"), undefined);
	slow(folder, { show: 4 });
	await page.until("the question, its Spec unread", (data) => /could not be read/.test(askOn(data, "alpha", "alpha-1")?.spec ?? ""));
	slow(folder, {});
	await page.until("its Spec", (data) => askOn(data, "alpha", "alpha-1")?.spec === "The Spec.");
});

void test("a change of priority bd does not finish is refused in time, and says so", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	const page = await servePage(mac, { HUB_BD_TIMEOUT_SECONDS: "1" });
	await page.data();

	for (const [call, words] of [["update", /did not answer in time/], ["list", /could not be read/]] as const) {
		// A comment moves the store on, so the server has to list the Beads again.
		mac.run("factory", ["ask", "alpha-1", "decision", "--replace", `While ${call} is slow?`], { cwd: folder });
		slow(folder, { [call]: 5 });
		const refused = await page.act("/priority", { project: "alpha", priority: 1 });
		assert.deepEqual([refused.status, words.test(refused.message)], [502, true], refused.message);
	}
});

void test("while somebody looks, a poll waits at most the two seconds for a slow project's re-read and shows the quick project's question in that same answer", async () => {
	const mac = factoryHome();
	const alpha = mac.project("alpha", { beads: [epic("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const page = await servePage(mac);
	await page.data();
	slow(alpha, { comments: 6 });
	ask(mac, alpha, "alpha-1", "decision", "Slow?");
	ask(mac, beta, "beta-1", "decision", "Quick?");
	const began = Date.now();
	const first = await page.data();
	assert.ok(Date.now() - began < 3500, "the poll waited out its two seconds, not the slow project's six");
	assert.ok(askOn(first, "beta", "beta-1"), "the quick project's patch landed inside that same wait");
});

void test("with Archon that never answers, an answer on a Bead is recorded and the page still answers, then is current again when Archon answers", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	const shown = await shownOn(page, "alpha", "alpha-1");
	mac.stand("archon-hang-args", "workflow runs --all");
	const began = Date.now();
	assert.equal((await page.act("/answer", { ...shown, answer: "Ship it tonight." })).status, 200, "the answer is recorded though Archon never answers");
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);
	const answered = await page.data();
	assert.ok(Date.now() - began < 15_000, "neither the answer nor the next poll waited for a hanging listing");
	assert.deepEqual([askOn(answered, "alpha", "alpha-1"), answered.counts.runs], [undefined, null], "the answered question is gone and the Runs are not known, not none");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));
	const current = await page.until("Archon answering again", (each) => (each.counts.runs === 0 ? each : false));
	assert.deepEqual([askOn(current, "alpha", "alpha-1"), current.counts.runs], [undefined, 0], "the next state is current once Archon answers again");
});

void test("a gates read cut off at the page's limit ends the build there and keeps the gates last shown", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Alpha?" })]);
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	assert.deepEqual([asksOf(await page.data(), "alpha").map((each) => each.question), (await page.data()).projects[0].asks_incomplete], [["Alpha?"], false]);
	mac.stand("archon-slow", "4");
	mac.runs([run("gate-a", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Alpha again?" })]);
	await pause(0.6);
	const began = Date.now();
	void page.data();
	const cut = await page.until("the cut-off gates read", (each) => (each.projects[0]?.asks_incomplete ? each : false));
	assert.ok(Date.now() - began < 3500, "the build ended at the page's limit for its gates read, not at the slow queue's answer");
	assert.deepEqual([asksOf(cut, "alpha").map((each) => each.question), cut.projects[0].open_ask_count], [["Alpha?"], 1], "the gates last shown stand beside the words that the read did not finish");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-slow"));
	await page.until("the changed gate once the read finishes", (each) => (asksOf(each, "alpha")[0]?.question === "Alpha again?" && !each.projects[0]?.asks_incomplete ? each : false));
});

void test("a build that began before a change does not put the old order back", async () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	await page.data();
	mac.stand("archon-slow", "2");
	await pause(0.6);
	await page.data();
	const began = Date.now();
	assert.equal((await page.act("/priority", { project: "alpha", priority: 0 })).status, 200);

	while (Date.now() - began < 4000) {
		assert.equal((await page.data()).projects[0].priority, 0);
		await pause(0.2);
	}
});

void test("an answer reaches the Bead word for word, with the yes or no that was tapped, and its Manager is told", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	ask(mac, folder, "alpha-2", "spec-review", "Approve?", "eo-alpha-alpha-2");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	mac.manager("eo-alpha-alpha-2", { role: "eo", epic: "alpha-2", folder, state: "idle" });
	const page = await servePage(mac);
	const words = "The second one.\n\nIt can't wait: \"now\" is fine.";
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: words })).status, 200);
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answer: "Yes", decision: "yes" })).status, 200);
	const answered = bead(mac, "alpha", "alpha-1");
	assert.ok(answered.labels?.includes("answered") && answered.comments?.at(-1)?.text.includes(words));
	assert.match(bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "", /yes/i);
	assert.match(notices(mac, "em-alpha-alpha-1"), /The second one\./);
	assert.equal(asksOf(await page.data(), "alpha").length, 0, "the next poll shows neither");
});

void test("a round and a landing's change ride through the page's facts as round and change, beside the readable question", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	askRound(mac, folder, "alpha-1");
	const landed = mac.run("factory", ["ask", "alpha-2", "landing", "--change", "https://example.test/pull/42", "Land it?"], { cwd: folder });
	assert.equal(landed.status, 0, landed.stderr);

	const data = await (await servePage(mac)).data();
	assert.deepEqual(askOn(data, "alpha", "alpha-1")?.round, {
		heading: "Round 2",
		questions: [
			{ number: 4, title: "Which feed ships first?", text: "The archive has fast set.", recommended: "Ship the archive first" },
			{ number: 5, title: "What is it called?", text: "There is room for one name.", recommended: "Keep the plain name" },
			{ number: 6, title: "When does it arrive?", text: "", recommended: "From the first day" },
		],
	}, "the round rides through as its parts");
	assert.match(askOn(data, "alpha", "alpha-1")?.question ?? "", /Which feed ships first\?/, "beside its readable question");
	assert.deepEqual([askOn(data, "alpha", "alpha-2")?.change, askOn(data, "alpha", "alpha-2")?.question], ["https://example.test/pull/42", "Land it?"], "the landing's change rides through beside its question");
});

void test("a gate's record on a Bead where a question waits leaves that question on the page", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	ask(mac, folder, "alpha-1", "gate", "Does it look right?");
	assert.equal(bead(mac, "alpha", "alpha-1").comments?.length, 2, "the record is written");
	const page = await servePage(mac);
	assert.deepEqual(asksOf(await page.data(), "alpha").map((each) => [each.kind, each.question]), [["decision", "Which one?"]]);
});

void test("a second landing Ask on the same Bead that names no change does not carry the first Ask's change", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	const first = mac.run("factory", ["ask", "alpha-1", "landing", "--change", "https://example.test/pull/42", "Land one?"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	const page = await servePage(mac);
	assert.equal(askOn(await page.data(), "alpha", "alpha-1")?.change, "https://example.test/pull/42");
	const second = mac.run("factory", ["ask", "alpha-1", "landing", "--replace", "Move develop onto main?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);

	const shown = await page.until("the second landing question", (data) => {
		const now = askOn(data, "alpha", "alpha-1");

		return now?.question === "Move develop onto main?" ? now : false;
	});

	assert.equal(shown.change, undefined, "no change was given for this Ask, so none of an earlier Ask's may ride along");
});

void test("answers posted to the page's server reach the Bead and the asking Manager by number, his words unchanged and Q5 left open", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1", "em-alpha-alpha-1");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac);

	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 4, yes: true }, { number: 6, words: "Call it Archive" }] });
	assert.equal(posted.status, 200, posted.message);
	const answered = bead(mac, "alpha", "alpha-1");
	assert.match(answered.comments?.at(-1)?.text ?? "", /Q4: yes\. Q5: left open\. Q6: Call it Archive\./, "the Bead's comment says each answer by number");
	assert.doesNotMatch(answered.comments?.at(-1)?.text ?? "", /no, Call it Archive/, "his words stand as he typed them");
	assert.match(notices(mac, "em-alpha-alpha-1"), /Q4: yes\. Q5: left open\. Q6: Call it Archive\./, "the asking Manager's Notice says the same");
	assert.equal(asksOf(await page.data(), "alpha").length, 0, "the next poll shows it answered");
});

void test("answers posted for a number the round does not hold are refused with nothing written", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1");
	const page = await servePage(mac);

	const refused = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 9, yes: true }] });

	assert.deepEqual([refused.status, /Q9/.test(refused.message)], [409, true], refused.message);
	assert.deepEqual([bead(mac, "alpha", "alpha-1").labels, bead(mac, "alpha", "alpha-1").comments?.length], [["waiting-on-human"], 1]);
});

void test("an answer posted with two pictures leaves both in its question's folder, readable by this account alone, with their full paths after his words in the Bead's comment and the asking Manager's Notice", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac);

	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "This one.", pictures: [postedPicture(JPEG_PICTURE), postedPicture(PNG_PICTURE, "actually-a-jpeg.jpg")] });
	assert.equal(posted.status, 200, posted.message);
	const comment = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	const paths = pathsIn(comment);
	assert.equal(paths.length, 2, comment);
	assert.deepEqual(paths.map((path) => path.endsWith(".jpg") || path.endsWith(".png")), [true, true], "each saved picture takes the extension of its content");
	assert.ok(paths[0].endsWith(".jpg") && paths[1].endsWith(".png"), "the second file is a PNG whatever its name said");
	assert.deepEqual([comment.split("\n")[0].endsWith(": This one."), ...comment.split("\n").slice(1)], [true, ...paths], "his words, then each full path on a line of its own");
	assert.equal(new Set(paths.map((path) => join(path, ".."))).size, 1, "both paths stand in one folder");
	assert.deepEqual(pictureFilesUnder(mac).sort(), [...paths].sort(), "both pictures stand in that question's folder and nowhere else in it");

	for (const path of paths) {
		assert.equal(statSync(path).mode & 0o777, 0o600, `${path} is readable by this account alone`);
		assert.equal(statSync(join(path, "..")).mode & 0o777, 0o700, "its folder is too");
	}

	assert.deepEqual([readFileSync(paths[0]).equals(JPEG_PICTURE), readFileSync(paths[1]).equals(PNG_PICTURE)], [true, true]);
	assert.deepEqual(notices(mac, "em-alpha-alpha-1").split(/\s+/).filter((word) => word.startsWith("/")), paths, "the Notice the Manager gets carries the same paths, in its one line");
	assert.equal(bead(mac, "alpha", "alpha-1").labels?.includes("answered"), true);
});

void test("yes with a picture is recorded as a yes with the path in its words, on a plain question and on a round's card, the path at that card's number", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	askRound(mac, folder, "alpha-2", "em-alpha-alpha-2");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	mac.manager("em-alpha-alpha-2", { role: "em", epic: "alpha-2", folder, state: "idle" });
	const page = await servePage(mac);

	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "yes", decision: "yes", pictures: [postedPicture(JPEG_PICTURE)] })).status, 200);
	const plain = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	const [plainPath] = pathsIn(plain);
	assert.match(plain, /\(yes\): yes\n/);
	assert.ok(plainPath.endsWith(".jpg") && readFileSync(plainPath).equals(JPEG_PICTURE));

	const round = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answers: [{ number: 4, yes: true, pictures: [postedPicture(PNG_PICTURE, "card.png")] }, { number: 6, words: "Call it Archive", pictures: [postedPicture(WEBP_PICTURE, "card.jpg")] }] });
	assert.equal(round.status, 200, round.message);
	const answered = bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "";
	const [cardPath, archivePath] = pathsIn(answered);
	assert.match(answered, new RegExp(`Q4: yes\\n${cardPath.replaceAll("/", String.raw`\/`)}\\nQ5: left open\\.`), answered);
	assert.match(answered, new RegExp(`Q6: Call it Archive\\n${archivePath.replaceAll("/", String.raw`\/`)}$`), answered);
	assert.deepEqual([cardPath.endsWith(".png"), archivePath.endsWith(".webp")], [true, true], "each card's picture takes its content's extension");
	assert.deepEqual([readFileSync(cardPath).equals(PNG_PICTURE), readFileSync(archivePath).equals(WEBP_PICTURE)], [true, true]);
	assert.match(notices(mac, "em-alpha-alpha-2"), /Q4: yes/);
});

void test("a picture alone, with no words, is a plain answer, recorded with its path and no words before it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "", pictures: [{ name: "alone.gif", data: `data:image/gif;base64,${GIF_PICTURE.toString("base64")}` }] });
	assert.equal(posted.status, 200, posted.message);
	const comment = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	const [path] = pictureFilesUnder(mac);
	assert.ok(path.endsWith(".gif") && readFileSync(path).equals(GIF_PICTURE));
	assert.ok(comment.endsWith(path), comment);
	assert.match(notices(mac, "pm-alpha"), new RegExp(path.replaceAll("/", String.raw`\/`)));
});

void test("a request from anyone else, a file that is no picture whatever its name says, and more than 20 MB of pictures together are each refused in one sentence with nothing saved or recorded, and a picture posted for a question that has gone is left saved, deleted by nothing", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	ask(mac, folder, "alpha-2", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const shown = await shownOn(page, "alpha", "alpha-1");

	const nothingSavedOrRecorded = (what: string): void => {
		assert.deepEqual(pictureFilesUnder(mac), [], `${what}: no picture was saved`);
		assert.deepEqual([bead(mac, "alpha", "alpha-1").labels, bead(mac, "alpha", "alpha-1").comments?.length], [["waiting-on-human"], 1], `${what}: nothing was recorded`);
	};

	const stranger = await page.act("/answer", { ...shown, answer: "This one.", pictures: [postedPicture(JPEG_PICTURE)] }, { Host: "evil.example" });
	assert.deepEqual([stranger.status, /only the person can answer/.test(stranger.message)], [403, true], stranger.message);
	nothingSavedOrRecorded("a request from anyone else");

	const notAPicture = await page.act("/answer", { ...shown, answer: "This one.", pictures: [postedPicture(Buffer.from("just words, whatever the name says"), "photo.jpg")] });
	assert.equal(notAPicture.status, 400, notAPicture.message);
	assert.equal((notAPicture.message.match(/\./g) ?? []).length, 1, `one sentence: ${notAPicture.message}`);
	nothingSavedOrRecorded("a file that is no picture");

	const tooMuch = Buffer.alloc(20 * 1024 * 1024 + 1);
	PNG_PICTURE.copy(tooMuch);
	const oversized = await page.act("/answer", { ...shown, answer: "This one.", pictures: [postedPicture(tooMuch)] });
	assert.equal(oversized.status, 400, oversized.message);
	assert.equal((oversized.message.match(/\./g) ?? []).length, 1, `one sentence: ${oversized.message}`);
	assert.match(oversized.message, /20 MB/);
	nothingSavedOrRecorded("more than 20 MB together");

	const tooLongElsewhere = await page.act("/priority", { project: "alpha", priority: 0, padding: "x".repeat(70_000) });
	assert.deepEqual([tooLongElsewhere.status, /too long/.test(tooLongElsewhere.message), bead(mac, "alpha", "alpha-root").priority], [400, true, 2], "every other request keeps the small limit an answer's pictures do not");

	const gone = await shownOn(page, "alpha", "alpha-2");
	assert.equal(mac.run("factory", ["ask", "alpha-2", "decision", "--replace", "And now?"], { cwd: folder }).status, 0);
	const refused = await page.act("/answer", { ...gone, answer: "Tonight.", pictures: [postedPicture(GIF_PICTURE, "then.gif")] });
	assert.deepEqual([refused.status, /question has changed or is no longer open/.test(refused.message)], [409, true], refused.message);
	assert.deepEqual(pictureFilesUnder(mac).map((path) => readFileSync(path).equals(GIF_PICTURE)), [true], "an answer refused because its question has gone leaves its saved picture standing, a spare file that costs nothing");
	assert.deepEqual([bead(mac, "alpha", "alpha-2").labels, bead(mac, "alpha", "alpha-2").comments?.length], [["waiting-on-human"], 2]);
});

void test("words alone, with a link in them, are recorded unchanged and no picture is saved for them", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const words = "See https://example.test/a-photo.jpg for it.";
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: words })).status, 200);
	const comment = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	assert.ok(comment.endsWith(`: ${words}`), comment);
	assert.deepEqual(pictureFilesUnder(mac), [], "no picture stands saved for words alone");
});

void test("a gate takes a tap: yes approves it, no sends it back with the words, and words alone are refused", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2")] });
	const gate = (id: string, on: string) => run(id, "alpha", { status: "paused", user_message: `em-alpha-alpha-9 · ${on}`, working_path: folder, question: "Does it look right?" });
	mac.runs([gate("gate-1", "alpha-1"), gate("gate-2", "alpha-2")]);
	mac.manager("em-alpha-alpha-9", { role: "em", epic: "alpha-9", folder, state: "idle" });
	const page = await servePage(mac);
	const [first, second] = [await shownOn(page, "alpha", "alpha-1"), await shownOn(page, "alpha", "alpha-2")];
	const words = await page.act("/answer", { ...first, answer: "Looks good, ship it" });
	assert.equal(words.status, 400);
	assert.equal(asksOf(await page.data(), "alpha").length, 2);
	assert.equal((await page.act("/answer", { ...first, answer: "Yes", decision: "yes" })).status, 200);
	assert.equal((await page.act("/answer", { ...second, answer: "Make it blue", decision: "no" })).status, 200);
	const calls = mac.log("archon");
	assert.match(calls, /"approve", "gate-1"/);
	assert.match(calls, /"reject", "gate-2", "--reason", "Make it blue"/);
	assert.match(notices(mac, "em-alpha-alpha-9"), /gate-1/);
});

void test("a demo's yes with a picture is refused and saves nothing, and the same picture sent back with Send back rejects the gate with its path", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "em-alpha-alpha-9 \u00b7 alpha-1", working_path: folder, question: "Does it look right?" })]);
	mac.manager("em-alpha-alpha-9", { role: "em", epic: "alpha-9", folder, state: "idle" });
	const page = await servePage(mac);
	const shown = await shownOn(page, "alpha", "alpha-1");

	const yes = await page.act("/answer", { ...shown, answer: "yes", decision: "yes", pictures: [postedPicture(JPEG_PICTURE)] });
	assert.deepEqual([yes.status, /Send back/.test(yes.message)], [400, true], yes.message);
	assert.deepEqual(pictureFilesUnder(mac), [], "nothing was saved for a demo's yes");
	assert.doesNotMatch(mac.log("archon"), /"approve"/);
	assert.equal(asksOf(await page.data(), "alpha").length, 1, "the gate still waits");

	const back = await page.act("/answer", { ...shown, answer: "", decision: "no", pictures: [postedPicture(JPEG_PICTURE)] });
	assert.equal(back.status, 200, back.message);
	const [path] = pictureFilesUnder(mac);
	assert.ok(path?.endsWith(".jpg") && readFileSync(path).equals(JPEG_PICTURE));
	assert.match(mac.log("archon"), /"reject", "gate-1", "--reason"/);
	assert.ok(mac.log("archon").includes(path), "Archon got the path as the reason to send it back");
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /rejected gate Run gate-1:/);
	assert.ok((bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "").endsWith(path), "the Bead's record of the gate answer ends with the picture's path");
});

void test("a round card answered with a picture alone has its path whole on its own line at its number, with no full stop and no next card on its line", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1", "em-alpha-alpha-1");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac);

	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 4, yes: true }, { number: 5, pictures: [postedPicture(PNG_PICTURE, "alone.png")] }] });
	assert.equal(posted.status, 200, posted.message);
	const answered = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	const [path] = pathsIn(answered);
	assert.match(answered, new RegExp(`Q4: yes\\.\\nQ5:\\n${path.replaceAll("/", String.raw`\/`)}\\nQ6: left open\\.$`), answered);
	assert.deepEqual(readFileSync(path).equals(PNG_PICTURE), true);
});

void test("a round answer whose typed words span lines and carry no picture keeps the one-line dotted record it had before pictures", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	askRound(mac, folder, "alpha-1", "em-alpha-alpha-1");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	const page = await servePage(mac);

	const posted = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answers: [{ number: 4, words: "one\ntwo" }] });
	assert.equal(posted.status, 200, posted.message);
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Q4: one\ntwo\. Q5: left open\. Q6: left open\./);
	assert.deepEqual(pictureFilesUnder(mac), []);
});

void test("a typed yes and a typed no keep their mark when a picture is beside them", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "landing", "Land it?");
	ask(mac, folder, "alpha-2", "decision", "Which one?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);

	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "Yes", pictures: [postedPicture(JPEG_PICTURE)] })).status, 200);
	const yes = bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "";
	const [yesPath] = pathsIn(yes);
	assert.match(yes, new RegExp(String.raw`\(yes\): Yes\n${yesPath.replaceAll("/", String.raw`\/`)}$`), yes);
	assert.equal((await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answer: "No", pictures: [postedPicture(PNG_PICTURE, "no.png")] })).status, 200);
	const no = bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "";
	const [noPath] = pathsIn(no);
	assert.match(no, new RegExp(String.raw`\(no\): No\n${noPath.replaceAll("/", String.raw`\/`)}$`), no);
});

void test("an answer with the id of a question since replaced is refused, and one with no id asks for a reload, each with nothing written", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?");
	const page = await servePage(mac);
	const { ask: earlier, ...unnamed } = await shownOn(page, "alpha", "alpha-1");
	assert.equal(mac.run("factory", ["ask", "alpha-1", "spec-review", "--replace", "May I build it?"], { cwd: folder }).status, 0);
	const replaced = await page.act("/answer", { ...unnamed, ask: earlier, answer: "yes", decision: "yes" });
	assert.deepEqual([replaced.status, /the question has changed or is no longer open/.test(replaced.message)], [409, true], replaced.message);
	const old = await page.act("/answer", { ...unnamed, answer: "yes", decision: "yes" });
	assert.deepEqual([old.status, /reload the page/i.test(old.message)], [400, true], old.message);
	assert.deepEqual([bead(mac, "alpha", "alpha-1").labels, bead(mac, "alpha", "alpha-1").comments?.length], [["waiting-on-human"], 2], "only the two questions stand on the Bead");
});

void test("a tap for an earlier gate leaves the later gate on the same Run waiting, and the page's next poll shows the later one", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	const gateAt = (paused: string, question: string) => { mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, started_at: paused, question })]); };

	gateAt("2026-12-26T10:00:00.000Z", "Is the first demo right?");
	const page = await servePage(mac, { HUB_CACHE_SECONDS: "60" });
	const earlier = await shownOn(page, "alpha", "alpha-1");
	gateAt("2026-12-26T10:20:00.000Z", "Is the second demo right?");
	assert.equal((await page.act("/answer", { ...earlier, answer: "yes", decision: "yes" })).status, 409);
	assert.doesNotMatch(mac.log("archon"), /"approve"/);
	assert.equal(askOn(await page.data(), "alpha", "alpha-1")?.question, "Is the second demo right?");
});

void test("an answer to a question on a Bead is recorded while Archon does not answer, whatever its words", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "When?");
	ask(mac, folder, "alpha-2", "decision", "Approve or reject?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const page = await servePage(mac);
	const [when, which] = [await shownOn(page, "alpha", "alpha-1"), await shownOn(page, "alpha", "alpha-2")];
	mac.stand("archon-slow", "60");
	const began = Date.now();
	assert.equal((await page.act("/answer", { ...when, answer: "Ship it tonight." })).status, 200);
	assert.equal((await page.act("/answer", { ...which, answer: "approve" })).status, 200);
	assert.ok(Date.now() - began < 50_000, "neither waited for Archon");
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);
	assert.match(bead(mac, "alpha", "alpha-2").comments?.at(-1)?.text ?? "", /: approve$/);
});

void test("a page opened before the server starts again has its answer recorded after it", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "When?");
	mac.manager("pm-alpha", { role: "pm", folder, state: "idle" });
	const before = await servePage(mac);
	const [key, shown] = [await before.key(), await shownOn(before, "alpha", "alpha-1")];
	await before.stop();
	const after = await servePage(mac);
	const answered = await after.act("/answer", { ...shown, answer: "Ship it tonight." }, { "X-Hub-Key": key });
	assert.equal(answered.status, 200, answered.message);
	assert.match(bead(mac, "alpha", "alpha-1").comments?.at(-1)?.text ?? "", /Ship it tonight\.$/);
});

void test("the page's key is kept where its owner alone can read and write it, and made anew when its file is missing or empty", async () => {
	const mac = factoryHome();
	const file = join(mac.factory, "page-key");

	/** The key a server started now puts in its page. */
	const started = async (): Promise<string> => {
		const page = await servePage(mac);
		const key = await page.key();
		await page.stop();
		assert.equal(statSync(file).mode & 0o777, 0o600);

		return key;
	};

	const first = await started();
	assert.ok(first.length >= 32, "too long to guess");
	rmSync(file);
	const second = await started();
	writeFileSync(file, "");
	chmodSync(file, 0o644);
	const third = await started();
	assert.equal(new Set([first, second, third]).size, 3, "each is a new key");
	assert.ok(third.length >= 32, "an empty file is no key");
});

void test("the server says nothing about an answer when all went well, and names the pane a started but slow Manager waits in", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2")] });
	ask(mac, folder, "alpha-1", "decision", "Which one?", "em-alpha-alpha-1");
	ask(mac, folder, "alpha-2", "decision", "When?");
	mac.manager("em-alpha-alpha-1", { role: "em", epic: "alpha-1", folder, state: "idle" });
	// The Epic Manager's pane stands in space w1, where the Project Manager opens beside it.
	mac.stand("panes.json", JSON.stringify({ result: { panes: [{ pane_id: "pane-em-alpha-alpha-1", workspace_id: "w1", tab_id: "t1" }] } }));
	const page = await servePage(mac, { FACTORY_TELL_PM_START_SECONDS: "0.5" });
	assert.deepEqual(await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "The second." }), { status: 200, message: "" });
	const kept = await page.act("/answer", { ...await shownOn(page, "alpha", "alpha-2"), answer: "Tonight." });
	assert.equal(kept.status, 200);
	assert.match(kept.message, /^factory: the answer waits for pm-alpha.*was started in pane .*look at that pane/, "a Manager that was started is named in its pane, never said to not run");
	assert.doesNotMatch(kept.message, /no Manager runs yet|did not start|Start it by hand/);
	assert.ok(bead(mac, "alpha", "alpha-2").labels?.includes("answered"));
});

void test("only the person acts: the page's key, at this Mac's own address or over Tailscale as the login install recorded", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { priority: 2, beads: [epic("alpha-1")] });
	mac.profile("HUB_TAILSCALE_LOGIN=person@example.com\nHUB_TAILSCALE_NAME=mac.tailnet.ts.net\n");
	ask(mac, folder, "alpha-1", "decision", "Which?");
	const page = await servePage(mac);
	const serve = { Host: "mac.tailnet.ts.net", "X-Forwarded-For": "100.64.0.1", "Tailscale-User-Login": "person@example.com" };
	const change = { project: "alpha", priority: 0 };
	const acts = [["/priority", change], ["/floor", { floor: 0 }], ["/runs-limit", { runs: 9 }], ["/project-limit", { projects: 9 }], ["/go", { project: "alpha" }], ["/go-all", {}], ["/answer", { ...await shownOn(page, "alpha", "alpha-1"), answer: "Yes" }]] as const;

	for (const [who, headers] of Object.entries<Record<string, string>>({
		"another name for the loopback address": { Host: "evil.example" },
		"the loopback name at another port": { Host: "127.0.0.1:1" },
		"another person on the tailnet": { ...serve, "Tailscale-User-Login": "other@example.com" },
		"a tagged device, which has no login": { ...serve, "Tailscale-User-Login": "", Host: `127.0.0.1:${page.port}` },
		"the login under another name": { ...serve, Host: "evil.example" },
	})) {
		for (const [path, payload] of acts) {
			const refused = await page.act(path, payload, headers);
			assert.deepEqual([refused.status, /^only the person can /.test(refused.message)], [403, true], `${path} from ${who}: ${refused.message}`);
		}
	}

	for (const [what, key] of [["no key", ""], ["another key", "a-key-of-an-older-page"]]) {
		for (const [path, payload] of acts) {
			const refused = await page.act(path, payload, { "X-Hub-Key": key });
			assert.deepEqual([refused.status, /reload the page/i.test(refused.message)], [403, true], `${path} with ${what}: ${refused.message}`);
		}
	}

	assert.deepEqual(bead(mac, "alpha", "alpha-1").labels, ["waiting-on-human"], "none of them answered it");

	assert.equal(bead(mac, "alpha", "alpha-root").priority, 2);
	const limits = await page.data();
	assert.deepEqual([limits.run_limit, limits.project_limit], [4, 4], "neither limit moved for anyone but the person");
	assert.equal((await page.act("/priority", change, serve)).status, 200, "the person's own phone");
	assert.equal((await page.ask("/data.json", { method: "POST" })).status, 405);
});

void test("a request that names nothing real is refused in words", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	for (const [path, payload, status] of [
		["/priority", { project: "alpha", priority: 5 }, 400], ["/priority", { project: "alpha", priority: true }, 400], ["/priority", { project: "nobody", priority: 1 }, 404],
		["/floor", { floor: "P1" }, 400], ["/floor", {}, 400], ["/go", {}, 400], ["/go", { project: "nobody" }, 404],
		["/answer", { project: "alpha", bead: "alpha-1", run: null, ask: "none", answer: "Yes" }, 409], ["/answer", { project: "alpha", bead: "alpha-1", run: null, ask: "none", answer: "  " }, 400],
		["/answer", { project: "nobody", bead: "alpha-1", run: null, ask: "none", answer: "Yes" }, 404],
	] as const) {
		const refused = await page.act(path, payload);
		assert.equal(refused.status, status, `${path} ${JSON.stringify(payload)}: ${refused.message}`);
	}
});

void test("go sets the named project going, the go for all fills the free places in order, and neither goes below the floor", async () => {
	const mac = factoryHome();
	const folders = ["first", "second", "third", "low"].map((name, place) => mac.project(name, { priority: place, beads: [epic(`${name}-1`), task(`${name}-2`)] }));
	mac.profile("PRIORITY_FLOOR=P2\nMAX_PROJECTS=2\n");
	mac.runs([]);

	for (const [place, name] of ["first", "second", "third", "low"].entries()) {mac.manager(`pm-${name}`, { role: "pm", folder: folders[place], state: "idle" });}

	const page = await servePage(mac);
	assert.equal((await page.data()).priority_floor, 2);
	const low = await page.act("/go", { project: "low" });
	assert.deepEqual([low.status, /below the priority floor P2/.test(low.message), notices(mac, "pm-low")], [409, true, ""]);
	writeFileSync(join(folders[3], ".beads", "broken"), "");
	const unread = await page.act("/go", { project: "low" });
	assert.deepEqual([unread.status, /could not be read/.test(unread.message), notices(mac, "pm-low")], [502, true, ""], "nor does one whose place cannot be read");
	rmSync(join(folders[3], ".beads", "broken"));
	const all = await page.act("/go-all", {});
	assert.equal(all.status, 200, all.message);
	assert.deepEqual(["first", "second", "third"].map((name) => /Get to work/.test(notices(mac, `pm-${name}`))), [true, true, false]);
	assert.equal((await page.act("/go", { project: "third" })).status, 200, "a project named goes whatever the limit");
	assert.match(notices(mac, "pm-third"), /Get to work/);
	assert.equal((await page.act("/floor", { floor: null })).status, 200);
	assert.equal((await page.data()).priority_floor, null);
});

void test("go and go-all judge the floor by the project's own level though it has an open P0 Epic", async () => {
	const mac = factoryHome();
	const low = mac.project("low", { priority: 4, beads: [epic("low-1", { priority: 0 }), task("low-2")] });
	const ordinary = mac.project("ordinary", { priority: 1, beads: [epic("ordinary-1"), task("ordinary-2")] });
	mac.profile("PRIORITY_FLOOR=P2\n");
	mac.runs([]);
	mac.manager("pm-low", { role: "pm", folder: low, state: "idle" });
	mac.manager("pm-ordinary", { role: "pm", folder: ordinary, state: "idle" });

	const page = await servePage(mac);
	const gone = await page.act("/go", { project: "low" });
	assert.deepEqual([gone.status, /below the priority floor P2/.test(gone.message), notices(mac, "pm-low")], [409, true, ""], "go is refused for the floor");
	const all = await page.act("/go-all", {});
	assert.equal(all.status, 200, all.message);
	assert.deepEqual([/Get to work/.test(notices(mac, "pm-ordinary")), notices(mac, "pm-low")], [true, ""], "go-all sets going the project at or above the floor, and not the one below it");
});

void test("both limits stand in the facts with what goes now, and posting each change writes the Profile", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const beta = mac.project("beta", { beads: [epic("beta-1")] });
	const gamma = mac.project("gamma", { beads: [epic("gamma-1")] });
	mac.manager("pm-gamma", { role: "pm", folder: gamma, state: "working" });
	mac.runs([
		run("run-a", "alpha"),
		run("run-b", "beta", { status: "paused", user_message: "pm-beta · beta-1", working_path: beta, question: "Right?" }),
		run("run-else", "elsewhere"),
	]);
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");
	const data = await page.data();
	// Building now counts every Run building on this Mac, a paused Run building nothing:
	// alpha's and the unlisted project's, not beta's paused one. Going now holds a
	// place as `factory motion` counts them: alpha and beta by their Runs, gamma by
	// its working Project Manager.
	assert.deepEqual([data.run_limit, data.runs_building, data.project_limit, data.projects_going], [2, 2, 3, 3]);
	assert.equal((await page.act("/runs-limit", { runs: 6 })).status, 200);
	assert.match(profile(), /^MAX_RUNS=6$/m);
	assert.equal((await page.data()).run_limit, 6, "the next poll shows the new Run limit");
	assert.equal((await page.act("/project-limit", { projects: null })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=none$/m);
	assert.equal((await page.data()).project_limit, null, "and no project limit once none is sent");
	assert.equal((await page.act("/project-limit", { projects: 5 })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=5$/m);
	assert.equal((await page.data()).project_limit, 5);
});

void test("building now leaves out a dead Run the limit itself does not count", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const twentyMinutesAgo = new Date(Date.now() - 20 * 60_000).toISOString();
	mac.runs([
		run("run-live", "alpha"),
		run("run-dead", "alpha", { owner: "unreachable", last_activity_at: twentyMinutesAgo }),
		run("run-paused", "alpha", { status: "paused" }),
	]);
	const data = await (await servePage(mac)).data();
	assert.equal(data.runs_building, 1, "only the live Run builds: a paused Run builds nothing, and a dead one holds no slot either (bin/run-slots, through runs.building())");
});

void test("a paused Run waits for the Human only while a question of it is open, and stands first then", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), ...["alpha-1.1", "alpha-1.2", "alpha-1.3"].map((id) => task(id, { parent: "alpha-1" }))] });
	const on = (id: string, bead: string, more = {}) => run(id, "alpha", { user_message: `eo-alpha-alpha-1 · ${bead}`, working_path: folder, ...more });
	mac.runs([on("run-used-up", "alpha-1.1", { status: "paused" }), on("run-live", "alpha-1.2"), on("run-gate", "alpha-1.3", { status: "paused", question: "Right?" })]);
	const [shown] = (await (await servePage(mac)).data()).projects[0].epics;
	assert.deepEqual([shown.ask_count, shown.runs?.map((each) => [each.title, each.waiting])], [1, [["Bead alpha-1.3", true], ["Bead alpha-1.1", false], ["Bead alpha-1.2", false]]], "a Run paused with nothing to answer is not marked as waiting for him");
});

void test("when Archon's listing for how many build now does not answer in time, the count is blank and the page still appears", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([run("run-live", "alpha")]);
	// Only the listing building() makes hangs: pending without --verbose. The Runs going are listed with --verbose, so they answer.
	mac.stand("archon-hang-args", "--all --status pending");
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1" });
	const data = await page.data();
	assert.deepEqual([data.runs_building, data.projects_going, data.counts.runs], [null, 1, 1], "the count Archon could not answer in time is blank, beside the going count it did answer");
});

void test("when Archon hangs on every listing, the main page's data answers within the limit, with the projects shown and both counts from Archon blank", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	mac.runs([run("run-live", "alpha")]);
	// Every Runs listing hangs, the going ones with --verbose and the building ones without; the gates read lists the paused Runs the same way inside `factory asks`, whose own per-read limit is shortened to a second here as the asks tests shorten it, so that read answers in time too.
	mac.stand("archon-hang-args", "workflow runs --all");
	const page = await servePage(mac, { HUB_ARCHON_TIMEOUT_SECONDS: "1", FACTORY_ASKS_READ_TIMEOUT_SECONDS: "1" });
	const began = Date.now();
	const data = await page.data();
	assert.ok(Date.now() - began < 5000, "the data answered within a few seconds of the one-second limit, not after a hanging listing");
	assert.deepEqual(data.projects.map((each) => each.project), ["alpha"], "the projects are shown though Archon did not answer");
	assert.deepEqual([data.runs_building, data.projects_going], [null, null], "both counts that come from Archon are blank, never stated as numbers");
});

void test("a limit change the hand-written Profile refuses names the setting, never its key", async () => {
	const mac = factoryHome();
	mac.profile("if true; then CLAUDE=yes; fi\nMAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");
	const refused = await page.act("/runs-limit", { runs: 3 });
	assert.deepEqual([refused.status, /change Runs building at once in the file by hand/.test(refused.message), refused.message.includes("MAX_RUNS")], [409, true, false], refused.message);
	assert.equal(profile(), "if true; then CLAUDE=yes; fi\nMAX_RUNS=2\nMAX_PROJECTS=3\n", "nothing was written");
});

void test("a limit that is not allowed changes nothing, and the refusal says what is allowed", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	for (const [path, payload, status, allowed] of [
		["/runs-limit", { runs: -1 }, 409, /'-1' is not allowed for Runs building at once: it takes a whole number of at least 0/],
		["/runs-limit", { runs: "many" }, 409, /it takes a whole number of at least 0/],
		["/runs-limit", { runs: null }, 409, /it takes a whole number of at least 0/],
		["/project-limit", { projects: -1 }, 409, /'-1' is not allowed for Projects going at once: it takes a whole number of at least 0, or none/],
		["/project-limit", { projects: "many" }, 409, /it takes a whole number of at least 0, or none/],
		["/project-limit", { projects: "5-" }, 409, /'5-' is not allowed for Projects going at once: it takes a whole number of at least 0, or none/],
		["/runs-limit", { runs: "5-" }, 409, /'5-' is not allowed for Runs building at once: it takes a whole number of at least 0/],
		["/runs-limit", { runs: true }, 409, /it takes a whole number of at least 0/],
		["/project-limit", { projects: 1.5 }, 409, /'1.5' is not allowed/],
		["/project-limit", { projects: [5] }, 409, /it takes a whole number of at least 0, or none/],
		["/runs-limit", {}, 400, /must name/],
		["/project-limit", {}, 400, /must name/],
	] as const) {
		const refused = await page.act(path, payload);
		assert.deepEqual([refused.status, allowed.test(refused.message)], [status, true], `${path} ${JSON.stringify(payload)}: ${refused.message}`);
	}

	assert.equal(profile(), "MAX_RUNS=2\nMAX_PROJECTS=3\n", "nothing was written");
	const data = await page.data();
	assert.deepEqual([data.run_limit, data.project_limit], [2, 3], "the standing limits are unchanged");
});

void test("posting 0 to either limit saves 0, shows as 0, and an emptied project limit still means no limit", async () => {
	const mac = factoryHome();
	mac.profile("MAX_RUNS=2\nMAX_PROJECTS=3\n");
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	const runs = await page.act("/runs-limit", { runs: 0 });
	assert.equal(runs.status, 200, runs.message);
	assert.match(profile(), /^MAX_RUNS=0$/m);
	assert.equal((await page.data()).run_limit, 0, "0 Runs building at once shows as 0, not as a missing limit");
	const projects = await page.act("/project-limit", { projects: 0 });
	assert.equal(projects.status, 200, projects.message);
	assert.match(profile(), /^MAX_PROJECTS=0$/m);
	assert.equal((await page.data()).project_limit, 0, "0 projects going at once shows as 0, not as no limit");
	assert.equal((await page.act("/project-limit", { projects: null })).status, 200);
	assert.match(profile(), /^MAX_PROJECTS=none$/m, "an emptied project box still saves as no limit");
	assert.equal((await page.data()).project_limit, null);
	assert.equal((await page.act("/runs-limit", { runs: 1 })).status, 200, "raising it again from 0 works as any other number does");
	assert.equal((await page.data()).run_limit, 1);
});

void test("a limit written with thousands of digits, or a one followed by eighteen zeros, stands at the cap the slot holders enforce, not at nothing", async () => {
	const mac = factoryHome();
	mac.profile(`MAX_RUNS=${"9".repeat(5000)}\nMAX_PROJECTS=1000000000000000000\n`);
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const data = await (await servePage(mac)).data();
	assert.deepEqual([data.run_limit, data.project_limit], [1_000_000_000, 1_000_000_000]);
});

void test("a demo video plays from the demos folder, with the part a player asks for, and nothing outside it is served", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), epic("alpha-3"), epic("alpha-4")] });
	const demos = join(mac.factory, "demos");
	mkdirSync(join(demos, "sub"), { recursive: true });
	writeFileSync(join(demos, "gate-1.mp4"), "0123456789");
	writeFileSync(join(demos, "sub", "land.mp4"), "video");
	writeFileSync(join(mac.factory, "secret.mp4"), "secret");
	mac.runs(["1", "2"].map((n) => run(`gate-${n}`, "alpha", { status: "paused", user_message: `pm-alpha · alpha-${n}`, working_path: folder, question: "Right?" })));
	ask(mac, folder, "alpha-3", "landing", `Land it? See ${join(demos, "sub", "land.mp4")}`);
	ask(mac, folder, "alpha-4", "landing", `Land it? See ${join(demos, "never-made.mp4")}`);
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3", "alpha-4"].map((id) => [askOn(data, "alpha", id)?.video, askOn(data, "alpha", id)?.video_gone]), [
		["demos/gate-1.mp4", false], [null, true], ["demos/sub/land.mp4", false], [null, true],
	]);
	assert.equal((await page.ask("/demos/sub/land.mp4")).body, "video");
	const part = await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=2-5" } });
	assert.deepEqual([part.status, part.body, part.headers["content-range"]], [206, "2345", "bytes 2-5/10"]);
	assert.equal((await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=-4" } })).body, "6789");
	assert.equal((await page.ask("/demos/gate-1.mp4", { headers: { Range: "bytes=20-" } })).status, 416);

	for (const path of ["/demos/../secret.mp4", "/demos/%2e%2e/secret.mp4", "/demos/", "/demos/none.mp4"]) {assert.equal((await page.ask(path)).status, 404, path);}
});

void test("a demo slideshow is addressed from the demos folder beside the video, and a missing demo is gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), epic("alpha-3"), epic("alpha-4")] });
	const demos = join(mac.factory, "demos");
	mkdirSync(join(demos, "sub"), { recursive: true });
	writeFileSync(join(demos, "gate-1.html"), "<html>slides</html>");
	writeFileSync(join(demos, "sub", "show.html"), "<html>shown</html>");
	mac.runs(["1", "2"].map((n) => run(`gate-${n}`, "alpha", { status: "paused", user_message: `pm-alpha · alpha-${n}`, working_path: folder, question: "Right?" })));
	ask(mac, folder, "alpha-3", "landing", `Land it? See ${join(demos, "sub", "show.html")}`);
	ask(mac, folder, "alpha-4", "landing", `Land it? See ${join(demos, "never-made.html")}`);
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3", "alpha-4"].map((id) => [askOn(data, "alpha", id)?.slideshow, askOn(data, "alpha", id)?.slideshow_gone, askOn(data, "alpha", id)?.video, askOn(data, "alpha", id)?.video_gone]), [
		["demos/gate-1.html", false, null, false], [null, true, null, true], ["demos/sub/show.html", false, null, false], [null, true, null, false],
	]);
	const shown = await page.ask("/demos/gate-1.html");
	assert.deepEqual([shown.status, shown.body], [200, "<html>slides</html>"], "the slideshow file is served whole");
	assert.match(shown.headers["content-type"] ?? "", /^text\/html/);
	assert.equal(shown.headers["content-security-policy"], "sandbox allow-scripts", "a slideshow is held apart even opened alone, on this server's own origin");
});

void test("a demo that could not be read is said to be unread, never gone", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	mac.profile(`${PROFILE_ENDING_DEMOS_LINK}\n`);
	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	const page = await servePage(mac);
	const shown = askOn(await page.data(), "alpha", "alpha-1");
	assert.deepEqual([shown?.demo_unread, shown?.slideshow_gone, shown?.video_gone], [true, false, false]);
});

void test("a slideshow named by its published link is gone when its file is gone, and an unrelated address is no slideshow", async () => {
	const mac = factoryHome();
	mac.profile("DEMOS_URL=https://mac.example-tailnet.ts.net/demos\n");
	const folder = mac.project("alpha", { beads: [epic("alpha-1"), epic("alpha-2"), epic("alpha-3")] });
	mkdirSync(join(mac.factory, "demos"), { recursive: true });
	writeFileSync(join(mac.factory, "demos", "present.html"), "<html>slides</html>");
	ask(mac, folder, "alpha-1", "landing", "Land it? See https://mac.example-tailnet.ts.net/demos/present.html");
	ask(mac, folder, "alpha-2", "landing", "Land it? See https://mac.example-tailnet.ts.net/demos/deleted.html");
	ask(mac, folder, "alpha-3", "landing", "Land it? The report is at https://example.com/docs/index.html");
	const page = await servePage(mac);
	const data = await page.data();
	assert.deepEqual(["alpha-1", "alpha-2", "alpha-3"].map((id) => [askOn(data, "alpha", id)?.slideshow, askOn(data, "alpha", id)?.slideshow_gone]), [
		["https://mac.example-tailnet.ts.net/demos/present.html", false], [null, true], [null, false],
	], "a published link stands only while its file stands, and a web page named in passing is no demo");
});

void test("a server whose files an install has changed starts again on them, once they stand still", async () => {
	const place = scratchDir("factory-page-files-");
	const folder = join(place, "in-use");
	const ran = join(place, "ran");
	const server = join(place, "hub-serve");
	mkdirSync(join(place, "1.0"));
	writeFileSync(join(place, "1.0", "screen.py"), "one\n");
	symlinkSync("1.0", folder);
	writeFileSync(server, `#!/usr/bin/env python3
import sys
sys.path.insert(0, ${JSON.stringify(join(root, "bin"))})
from factory_core.restart import start_again_when_replaced
print("up", file=open(${JSON.stringify(ran)}, "a"))
start_again_when_replaced(${JSON.stringify(folder)}, 0.2)
`, { mode: 0o755 });
	const up = spawn(server, ["8000"], { stdio: "ignore" });
	after(() => { up.kill("SIGKILL"); });
	const times = (): number => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0);

	const reaches = async (wanted: number): Promise<void> => {
		for (let tries = 0; times() < wanted; tries++) {
			assert.ok(tries < 100, `it started ${times()} times, not ${wanted}`);
			await pause(0.1);
		}
	};

	await reaches(1);
	await pause(0.8);
	assert.equal(times(), 1, "nothing changed, so it stays");
	writeFileSync(join(folder, "screen.py"), "another\n");
	await reaches(2);

	// A version whose page is the same is still another folder, and the first will be deleted one day.
	cpSync(join(place, "1.0"), join(place, "1.1"), { recursive: true, preserveTimestamps: true });
	symlinkSync("1.1", join(place, "new"));
	renameSync(join(place, "new"), folder);
	await reaches(3);
	assert.equal(up.exitCode, null, "in the same process, which its login job goes on watching");
});

void test("a linked checkout listed beside its main checkout shows the main checkout's gate", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	const linked = join(mac.home, "projects", "alpha-linked");
	mac.git(folder, "worktree", "add", "-q", "--detach", linked);
	mac.listed([folder, linked]);
	mac.runs([run("gate-1", "alpha", { status: "paused", user_message: "pm-alpha · alpha-1", working_path: folder, question: "Right?" })]);
	const data = await (await servePage(mac)).data();
	assert.deepEqual(data.projects.flatMap((each) => asksOf(data, each.project).map((one) => one.question)).slice(0, 1), ["Right?"]);
});

void test("the page is served on this Mac alone, each screen with the one stylesheet, and names no other host", async () => {
	const mac = factoryHome();
	mac.profile('PARTS="memory-page usage-page"\n');
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);

	for (const path of ["/", "/runs/", "/memory/", "/usage/"]) {
		const shown = await page.ask(path);
		assert.equal(shown.status, 200, path);
		const sheet = /<link rel="stylesheet" href="([^"]+)"/.exec(shown.body)?.[1];
		assert.ok(sheet, `${path} links a stylesheet`);
		assert.equal((await page.ask(new URL(sheet, `http://x${path}`).pathname)).status, 200, `${path} finds it at ${sheet}`);
		assert.doesNotMatch(shown.body, /<style|(?:src|href)="https?:/, `${path} asks nothing of another host`);
		assert.doesNotMatch(shown.body, /__[A-Z_]+__/, `${path} has every place filled in`);
	}

	const bare = await page.ask("/runs?project=alpha");
	assert.deepEqual([bare.status, bare.headers.location], [301, "runs/"], "a relative address, so it also holds under Tailscale's /hub/, and the query it carried is dropped: no page reads one from its address");
	const other = Object.values(networkInterfaces()).flat().find((each) => each !== undefined && each.family === "IPv4" && !each.internal);

	if (other !== undefined) {
		const reached = await new Promise<boolean>((resolve) => {
			const socket = connect({ host: other.address, port: page.port, timeout: 1000 }, () => { resolve(true); socket.destroy(); });
			socket.on("error", () => { resolve(false); });
			socket.on("timeout", () => { resolve(false); socket.destroy(); });
		});

		assert.equal(reached, false);
	}

	rmSync(join(mac.home, ".config", "factory", "projects"));
	assert.equal((await page.ask("/")).status, 200);
});

void test("the control that opens the Epics page looks like something to tap, drawn at the compact control height", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const home = await page.ask("/");
	const sheetPath = /<link rel="stylesheet" href="([^"]+)"/.exec(home.body)?.[1] ?? "";
	const css = (await page.ask(new URL(sheetPath, "http://x/").pathname)).body;
	const rule = /\.epics-info-icon[^{}]*\{([^}]*)\}/.exec(css)?.[1] ?? "";
	assert.ok(rule.includes("border:"), "it has a border");
	assert.ok(rule.includes("box-shadow: var(--shadow-2)"), "and the page's drop shadow");
	assert.ok(rule.includes("width: var(--control-height)") && rule.includes("height: var(--control-height)"), "drawn at the shared compact control height (fac-as77.144.3), no larger than the icon needs");
});

void test("on the main page red means something waits: the number and a waiting Run's line are red, and the Usage page keeps its colours", async () => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [epic("alpha-1")] });
	const page = await servePage(mac);
	const home = await page.ask("/");
	const sheetPath = /<link rel="stylesheet" href="([^"]+)"/.exec(home.body)?.[1] ?? "";
	const css = (await page.ask(new URL(sheetPath, "http://x/").pathname)).body;
	const ruleOf = (pattern: RegExp): string => pattern.exec(css)?.[1] ?? "";
	assert.ok(ruleOf(/\.waiting-count[^{}]*\{([^}]*)\}/).includes("background: var(--failed)"), "the number in a heading stands in red, on the token the dark scheme redefines with it");
	assert.ok(ruleOf(/\.waiting-count[^{}]*\{([^}]*)\}/).includes("color: var(--on-failed)"), "its text is the colour set for that red in each scheme, white in light and near-black in dark");
	assert.ok(ruleOf(/\.run-line-waiting \.run-line-title[^{}]*\{([^}]*)\}/).includes("color: var(--failed)"), "a Run's line that waits for him is red, as on the Runs page");
	assert.ok(ruleOf(/\.snapshot-meter-fill\.snapshot-color-red[^{}]*\{([^}]*)\}/).includes("background-color: var(--failed)"), "the Usage page's own red meter is unchanged");
	assert.ok(ruleOf(/\.snapshot-meter-fill\.snapshot-color-yellow[^{}]*\{([^}]*)\}/).includes("background-color: var(--caution)"), "and so is its yellow meter, on the line this change also touched");
	assert.ok(ruleOf(/\.snapshot-meter-fill\.snapshot-color-orange[^{}]*\{([^}]*)\}/).includes("background-color: var(--orange)"), "and so is its orange meter");
});

/** A rewriter stand-in that prefixes each part and drops a demo's `.html` path from what it hands back, as a rewording that lost the link would. */
const demoDroppingRewriter = [
	"#!/usr/bin/env -S python3 -E -S",
	"import json, re, sys",
	"request = json.load(sys.stdin)",
	String.raw`parts = {name: ('Plain words: ' + re.sub(r"/[^\s\"']+\.html", 'the demo', text) if text else text) for name, text in (request.get('parts') or {}).items()}`,
	"print(json.dumps({'parts': parts, 'reason': '', 'tokens': {'input': 17, 'output': 9}, 'model': 'the stand-in model'}))",
].join("\n") + "\n";

/** The stand-in rewriter standing on this Mac's PATH, under the real name. */
const installStandInRewriter = (mac: Home): void => {
	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
};

void test("on on, the page's server gives his version with the original beside it, and a demo named only in the original still stands", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), task("alpha-3"), task("alpha-4")] });
	const demos = join(mac.factory, "demos");
	mkdirSync(demos, { recursive: true });
	writeFileSync(join(demos, "land.html"), "<html>slides</html>");
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), demoDroppingRewriter);
	mac.profile("PLAIN_WORDS=on\n");
	ask(mac, folder, "alpha-1", "decision", "Which folder should stand?");
	askRound(mac, folder, "alpha-2");
	ask(mac, folder, "alpha-3", "landing", `Land it? See ${join(demos, "land.html")}`);
	ask(mac, folder, "alpha-4", "gate", "Does the demo look right?");
	mac.runs([run("gate-plain", "alpha", { status: "paused", user_message: "pm-alpha · alpha-4", working_path: folder, question: "Does the demo look right?" })]);

	const page = await servePage(mac);
	const data = await page.data();

	const plain = askOn(data, "alpha", "alpha-1");
	assert.deepEqual([plain?.question, plain?.original, plain?.original_round, plain?.not_reworded], ["Plain words: Which folder should stand?", "Which folder should stand?", undefined, undefined], "the plain question stands in his version with the original beside it");

	const round = askOn(data, "alpha", "alpha-2");
	assert.deepEqual(round?.original_round, { heading: pageRound.heading, questions: pageRound.questions.map((one) => ({ text: "", ...one })) }, "the round's original parts stand beside his version");
	assert.deepEqual(round?.round?.questions.map((one) => one.title), pageRound.questions.map((one) => `Plain words: ${one.title}`), "each card stands in his version, keeping its place");
	assert.match(round?.question ?? "", /^Plain words: Round 2/, "the round's readable question is his version");

	const landing = askOn(data, "alpha", "alpha-3");
	assert.doesNotMatch(landing?.question ?? "", /land\.html/, "his version no longer carries the demo's path");
	assert.deepEqual([landing?.slideshow, landing?.slideshow_gone], ["demos/land.html", false], "the demo is found from the original, where the question named it");

	const gate = askOn(data, "alpha", "alpha-4");
	assert.deepEqual([gate?.kind, gate?.question, gate?.original], ["gate", "Plain words: Does the demo look right?", "Does the demo look right?"], "a Human gate's question stands in his version with the original beside it");
});

void test("on record the reworded plan is kept, and the page shows the plan question as it does on off", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [epic("alpha-1", { description: "## Problem Statement\n\nPlans are hard to read." })] });
	installStandInRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	ask(mac, folder, "alpha-1", "spec-review", "May I build it?");
	const page = await servePage(mac);

	for (let waited = 0; mac.run("factory", ["plain", "--plan", "alpha-1"], { cwd: folder }).status !== 0; waited += 100) {
		assert.ok(waited < 20_000, "no reworded plan was kept within 20 seconds");
		await pause(0.1);
	}

	const recorded = askOn(await page.data(), "alpha", "alpha-1");
	mac.profile("PLAIN_WORDS=off\n");
	await pause(1);
	const off = askOn(await page.data(), "alpha", "alpha-1");

	assert.equal(recorded?.spec, "## Problem Statement\n\nPlans are hard to read.");
	assert.deepEqual(recorded, off);
});

void test("a question still waiting when PLAIN_WORDS is turned on gets his version on the page with no restart of its server", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });
	ask(mac, folder, "alpha-1", "decision", "Waiting before the switch?");

	const page = await servePage(mac);
	const before = askOn(await page.data(), "alpha", "alpha-1");
	assert.deepEqual([before?.question, before?.original], ["Waiting before the switch?", undefined], "off shows the question as written, with no original field");

	installStandInRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	const shown = await page.until("his version of the waiting question, with no server restart", (data) => {
		const found = askOn(data, "alpha", "alpha-1");

		return found?.question.startsWith("Plain words:") ? found : false;
	});

	assert.deepEqual([shown.question, shown.original, shown.not_reworded], ["Plain words: Waiting before the switch?", "Waiting before the switch?", undefined], "the same server now shows his version, with the original beside it");
});

/** How often the stand-in rewriter was started on this Mac, judged by what it recorded. */
const rewriterCalls = (mac: Home): number => {
	const file = join(dirname(mac.home), "stand-ins", "plain-received.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).length : 0;
};

void test("the plain words switch stands once the setting is turned on, writes on and off through the page's server, and the next question follows it with no restart", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1"), task("alpha-2"), task("alpha-3"), task("alpha-4")] });
	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	installStandInRewriter(mac);
	ask(mac, folder, "alpha-1", "decision", "Asked while it was off?");
	assert.equal(rewriterCalls(mac), 0, "off starts no call to the rewriter");

	const turnedOn = mac.run("factory", ["settings", "PLAIN_WORDS", "on"]);
	assert.equal(turnedOn.status, 0, turnedOn.stderr);

	const page = await servePage(mac);
	assert.equal((await page.data()).plain_words, "on", "the switch stands, on, once the layer has been turned on");

	ask(mac, folder, "alpha-2", "decision", "Asked while it was on?");
	const onShown = askOn(await page.data(), "alpha", "alpha-2");
	assert.deepEqual([onShown?.question, onShown?.original], ["Plain words: Asked while it was on?", "Asked while it was on?"], "the next question is his version, with no restart of the server");

	// The question asked while off is still waiting: it gets its version in the background, so no rewrite is still running when the switch goes off.
	await page.until("the waiting question reworded in the background", (data) => askOn(data, "alpha", "alpha-1")?.question.startsWith("Plain words:") ? true : false);

	const turnedOff = await page.act("/plain-words", { on: false });
	assert.deepEqual(turnedOff, { status: 200, message: "Plain words are now off" }, "one tap on the switch writes off, as factory settings does");
	assert.doesNotMatch(profile(), /PLAIN_WORDS=on/, "off is written in the Profile, where its default line goes");

	const offData = await page.until("the switch standing off", (data) => data.plain_words === "off" ? data : false);
	assert.equal(offData.plain_words, "off", "the switch stays standing while off, so it can be turned on again there");

	const callsBefore = rewriterCalls(mac);
	ask(mac, folder, "alpha-3", "decision", "Asked while it was off again?");
	const offShown = askOn(await page.data(), "alpha", "alpha-3");
	assert.deepEqual([offShown?.question, offShown?.original], ["Asked while it was off again?", undefined], "off shows the next question as written, with no wait for a version");
	assert.equal(rewriterCalls(mac), callsBefore, "off stops every call to the rewriter");

	const turnedOnAgain = await page.act("/plain-words", { on: true });
	assert.deepEqual(turnedOnAgain, { status: 200, message: "Plain words are now on" }, "one tap on the standing switch writes on again");
	assert.match(profile(), /PLAIN_WORDS=on/, "on is written in the Profile");

	ask(mac, folder, "alpha-4", "decision", "Asked after turning it back on?");

	const backOn = await page.until("the next question in his version after turning it back on", (data) => {
		const found = askOn(data, "alpha", "alpha-4");

		return found?.question.startsWith("Plain words:") ? found : false;
	});

	assert.deepEqual([backOn.question, backOn.original], ["Plain words: Asked after turning it back on?", "Asked after turning it back on?"], "the question after turning it back on is his version, with no restart");
	assert.ok(rewriterCalls(mac) > callsBefore, "on sends to the rewriter again");
});

void test("while plain words has never been on, the page is the same on off and on record", async () => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [task("alpha-1")] });

	installStandInRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	ask(mac, folder, "alpha-1", "decision", "Recorded unseen?");

	// The background rewrite really runs on record: a version is kept, under record.
	const plainFolder = join(mac.factory, "plain");
	let recordedKept = false;

	for (let waited = 0; waited < 15_000 && !recordedKept; waited += 100) {
		recordedKept = existsSync(plainFolder) && readdirSync(plainFolder).some((name) => {
			if (!name.endsWith(".json")) {return false;}

			try {
				return promised<{ mode?: string }>(readFileSync(join(plainFolder, name), "utf8")).mode === "record";
			} catch {
				return false;
			}
		});
		await pause(0.1);
	}

	assert.ok(recordedKept, "on record a version was kept in the background");

	const page = await servePage(mac);
	const onRecord = await page.data();
	const recordAsk = askOn(onRecord, "alpha", "alpha-1");
	assert.deepEqual([recordAsk?.question, recordAsk?.original, recordAsk?.not_reworded], ["Recorded unseen?", undefined, undefined], "on record the page shows the question as written, with no mark and no original beside it");
	assert.equal(onRecord.plain_words ?? null, null, "on record, before the layer has ever been on, no switch stands");

	mac.profile("PLAIN_WORDS=off\n");
	await pause(1.1);

	// Past the served build's cache seconds, so the build compared below was taken on `off`, not the record build served again.
	const onOff = await page.until("a build taken on off", (data) => data.built_at && data.built_at !== onRecord.built_at ? data : false);
	assert.deepEqual(askOn(onOff, "alpha", "alpha-1"), recordAsk, "the question stands the same on off as on record");
	assert.equal(onOff.plain_words ?? null, null, "on off, before the layer has ever been on, no switch stands");
});
