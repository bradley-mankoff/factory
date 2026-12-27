/** Which projects `factory asks --gates` asks Archon about (factory_core/asks.py): starting Archon costs a third of a second, and a Mac lists dozens of projects. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { ArchonRun, Home } from "./fixtures/factory-home.ts";

/** Ten projects, app-0 to app-9, each with one Bead, and their folders. */
const tenProjects = (mac: Home): Array<string> => Array.from({ length: 10 }, (_, place) => mac.project(`app-${place}`, { beads: [{ id: `app-${place}-1` }] }));
const paused = (id: string, more: Partial<ArchonRun>): ArchonRun => ({ id, status: "paused", question: "Right?", started_at: "2026-12-25T10:00:00Z", ...more });
const started = (mac: Home, command: string): number => mac.log("archon").split("\n").filter((line) => line.includes(`"${command}"`)).length;

const gates = (mac: Home, ...more: Array<string>) => {
	const answer = mac.run("factory", ["asks", "--gates", "--open", "--json", ...more]);

	return { ...answer, found: promised<Array<{ run: string; project: string; bead: string }>>(answer.stdout).map((each) => [each.run, each.project, each.bead]) };
};

void test("with no Run paused, one start of Archon answers for every project", () => {
	const mac = factoryHome();
	tenProjects(mac);
	mac.runs([{ id: "building", status: "running", codebase_name: "person/app-1" }]);
	const { status, found } = gates(mac);
	assert.deepEqual([status, found, mac.log("archon").trim().split("\n").length], [0, [], 1]);
});

void test("with one Run paused, its project alone is asked, by the Mac-wide list and by its own", () => {
	const mac = factoryHome();
	const folders = tenProjects(mac);
	mac.runs([paused("waits", { codebase_name: "person/app-3", working_path: folders[3], user_message: "pm-app-3 · app-3-1" })]);
	const { status, found } = gates(mac);
	assert.deepEqual([status, found, started(mac, "attention")], [0, [["waits", "app-3", "app-3-1"]], 1]);
	assert.deepEqual(gates(mac, "--project", folders[3]).found, [["waits", "app-3", "app-3-1"]]);
	const before = started(mac, "attention");
	assert.deepEqual(gates(mac, "--project", folders[4]).found, []);
	assert.equal(started(mac, "attention"), before, "a project with no paused Run is not asked");
});

void test("a Run paused in a linked checkout is found through its main checkout", () => {
	const mac = factoryHome();
	const folders = tenProjects(mac);
	const folder = folders[0];
	const linked = join(mac.home, "projects", "app-0-linked");
	mac.git(folder, "worktree", "add", "-q", "--detach", linked);
	mac.listed([...folders, linked]);
	mac.runs([paused("waits", { codebase_name: "person/app-0-linked", working_path: folder, user_message: "pm-app-0 · app-0-1" })]);
	assert.deepEqual(gates(mac).found, [["waits", "app-0", "app-0-1"]]);
	assert.deepEqual(gates(mac, "--project", folder).found, [["waits", "app-0", "app-0-1"]]);
	assert.equal(started(mac, "attention"), 2);
});

void test("a paused Run whose project cannot be told has every project asked", () => {
	const mac = factoryHome();
	const folders = tenProjects(mac);
	mac.runs([
		paused("waits", { codebase_name: "person/app-3", working_path: folders[3], user_message: "pm-app-3 · app-3-1" }),
		paused("whose", { codebase_name: "person/a-name-no-folder-here-has", working_path: "/gone" }),
	]);
	const { status, found } = gates(mac);
	assert.deepEqual([status, found, started(mac, "attention")], [0, [["waits", "app-3", "app-3-1"]], 10]);
});

void test("paused Runs that cannot be read leave every project's gates unread, and no project is asked", () => {
	const mac = factoryHome();
	const folders = tenProjects(mac);
	mac.stand("archon-broken", "");
	const { status, stderr, found } = gates(mac);
	assert.deepEqual([status, found, started(mac, "attention")], [1, [], 0]);
	assert.ok(stderr.includes(`factory: unfinished gates: ${JSON.stringify(folders).replaceAll(",", ", ")}`), stderr);
	assert.equal(gates(mac, "--project", folders[0]).status, 1);
});
