/** The one reader of Archon's Runs (factory_core/runs.py), as `factory runs` gives it to every screen. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, loopStep, promised } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';

type Listed = {
	runs: Array<{ id: string; status: string; project: string; step: string; round: number; steps: Array<string>; bead: string; pane: string }>;
	waiting: Array<{ bead: string; pane: string; workflow: string; what: string; why: string }>;
};

const listed = (mac: Home): Listed => promised<Listed>(mac.run("factory", ["runs", "--json"]).stdout);

void test("each Run going is named with its project, step, Bead and the Manager that started it", () => {
	const mac = factoryHome();
	const app = mac.project("app");
	mac.runs([
		{ id: "r1", status: "running", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.2", codebase_name: "person/app", active_nodes: ["work"] },
		{ id: "r2", status: "paused", workflow_name: "factory-build", user_message: "em-app-app-1 · app-1.3", working_path: join(app, "somewhere") },
		{ id: "r3", status: "pending", workflow_name: "factory-research", user_message: "pm-app · which of the two is faster?", codebase_name: "person/app" },
		{ id: "r4", status: "running", workflow_name: "other", user_message: "started by hand", codebase_name: "person/elsewhere" },
		{ id: "r5", status: "completed", workflow_name: "factory-build", codebase_name: "person/app" },
	]);

	const { runs } = listed(mac);

	assert.deepEqual(runs.map((run) => [run.id, run.status, run.project, run.step, run.bead, run.pane]), [
		["r1", "running", "app", "work", "app-1.2", "em-app-app-1"],
		["r4", "running", "elsewhere", "", "", ""],
		["r2", "paused", "app", "", "app-1.3", "em-app-app-1"],
		["r3", "pending", "app", "", "", "pm-app"],
	]);
});

void test("a Run that Archon starts between two questions is still in the answer, once", () => {
	const mac = factoryHome();
	mac.project("app");
	mac.runs([{ id: "r1", status: "pending", codebase_name: "person/app" }, { id: "r2", status: "running", codebase_name: "person/app" }]);
	mac.stand("starts-after-a-question", "");
	const { runs } = listed(mac);
	assert.deepEqual(runs.map((run) => `${run.id} ${run.status}`).sort(), ["r1 running", "r2 running"]);
});

void test("a paused Run that goes on after the paused question is still in the answer, once, as running", () => {
	const mac = factoryHome();
	mac.project("app");
	mac.runs([{ id: "r1", status: "paused", codebase_name: "person/app" }]);
	mac.stand("resumes-after-a-question", "");
	const { runs } = listed(mac);
	assert.deepEqual(runs.map((run) => `${run.id} ${run.status}`), ["r1 running"]);
});

/** A build Run as Archon lists it while on the work step inside its loop. */
const onWorkInLoop = (id: string, bead: string, root: string, nodes: Array<ReturnType<typeof loopStep>>) => ({
	id, status: "running", workflow_name: "factory-build", user_message: `em-app-app-1 · ${bead}`, codebase_name: "person/app", active_nodes: ["rounds", "rounds.work"], nodes,
	metadata: { terminal_graph: { node_ids: ["bead", "prompts", "rounds", "standards", "land"] }, workflow_source: { root }, dispatch: { source: "global", pack: "factory", pack_workflow: "factory-build" } },
});

void test("a Run inside a loop names the step inside it, not the loop, and says the round when it is past the first", () => {
	const mac = factoryHome();
	mac.project("app");
	const root = mac.capturedWorkflow();
	mac.runs([
		onWorkInLoop("loop1", "app-1.2", root, [loopStep("work", 1, "running")]),
		onWorkInLoop("loop2", "app-1.3", root, [loopStep("work", 2, "running"), loopStep("spec", 1)]),
	]);

	const { runs } = listed(mac);

	const every = ["bead", "prompts", "work", "git-config", "checks", "work-finished", "spec", "verdict", "standards", "land"];
	assert.deepEqual(runs.map((run) => [run.id, run.step, run.round, run.steps]), [["loop1", "work", 1, every], ["loop2", "work", 2, every]]);
	assert.match(mac.run("factory", ["runs"]).stdout, /factory-build {2}work, round 2 {2}app-1\.3/);
	assert.doesNotMatch(mac.run("factory", ["runs"]).stdout, /round 1/);
});

void test("a loop Run whose captured Workflow cannot be read lists the steps inside it that have started", () => {
	const mac = factoryHome();
	mac.project("app");
	mac.runs([onWorkInLoop("loop1", "app-1.2", join(mac.home, "no-captured-source"), [loopStep("work", 1, "running")])]);

	assert.deepEqual(listed(mac).runs.map((run) => run.steps), [["bead", "prompts", "work", "standards", "land"]]);
});

void test("starts that wait are listed best first, and one whose holder has gone is not", () => {
	const mac = factoryHome();
	const queue = join(mac.factory, "run-queue");
	mkdirSync(queue, { recursive: true });

	const entry = (order: number, bead: string, priority: number, pid: number, state = "waiting"): void =>
		writeFileSync(join(queue, `0000000${order}-${bead}`), JSON.stringify({ pid, state, bead, bead_priority: priority, epic_priority: 2, order, pane: "em-app-app-1", workflow: "factory-build", description: bead }));

	entry(1, "later", 2, process.pid);
	entry(2, "first", 1, process.pid);
	entry(3, "gone", 0, 2 ** 30);
	entry(4, "started", 0, process.pid, "started");

	// These entries are in the old program's form, with no project level: they keep the old order,
	// ahead of every start queued since, and their why says that is because they were queued before
	// the update — the old program never asks for a project, so no answer about it is waited for.
	// They name no folder, so no project is known (fac-as77.168.1).
	assert.deepEqual(listed(mac).waiting, [
		{ project: "", asked: "", bead: "first", pane: "em-app-app-1", workflow: "factory-build", what: "first", why: "It was queued before the update, so it goes ahead of every start queued since. Its Epic is P2 and the piece is P1." },
		{ project: "", asked: "", bead: "later", pane: "em-app-app-1", workflow: "factory-build", what: "later", why: "It was queued before the update, so it goes ahead of every start queued since. Its Epic is P2 and the piece is P2." },
	]);
	assert.equal(mac.run("factory", ["runs"]).stdout, "waiting 1  first: It was queued before the update, so it goes ahead of every start queued since. Its Epic is P2 and the piece is P1.\nwaiting 2  later: It was queued before the update, so it goes ahead of every start queued since. Its Epic is P2 and the piece is P2.\n");
});

void test("an Archon that does not answer is not a Mac where nothing builds", () => {
	const mac = factoryHome();
	mac.project("app");
	assert.equal(mac.run("factory", ["runs"]).stdout, "nothing is building and nothing waits\n");
	mac.stand("archon-broken", "");
	const refused = mac.run("factory", ["runs", "--json"]);
	assert.equal(refused.status, 1);
	assert.equal(refused.stdout, "");
	assert.match(refused.stderr, /Archon could not be read/);
});
