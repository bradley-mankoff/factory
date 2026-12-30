/**
 * The roadmap subcommand (fac-3s1x.2): `factory roadmap` reads every project on the
 * Mac's project list from its root Bead and prints the active ones in priority order
 * and then by due date, with overdue ones marked, and the paused and retired ones set
 * apart. The seam is the command, run in a home whose projects' Beads a stand-in bd
 * holds, so the test reads what a person would see. Nothing here looks inside bin/factory.
 * Due dates are fixed literals far in the past or future, so the real clock decides
 * overdue without a stand-in for time.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Bead, Home, Json } from "./fixtures/factory-home.ts";

/** Puts these folders on the Mac's project list, in this order and no other. */
const list = (mac: Home, folders: Array<string>): void => {
	writeFileSync(join(mac.home, ".config", "factory", "projects"), folders.map((folder) => `${folder}\n`).join(""));
};

/** The output rows naming projects, in the order the command printed them. */
const projectRows = (stdout: string): Array<string> =>
	stdout.split("\n").filter((line) => /^[a-z0-9][a-z0-9._-]* {2}P[0-4]/.test(line));

void test("roadmap changes nothing in any project's Beads", () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 1, due: "2020-01-15T06:00:00Z" });
	mac.project("beta", { priority: 3, state: "paused" });
	const before = [mac.beads("alpha"), mac.beads("beta")];

	assert.equal(mac.run("factory", ["roadmap"]).status, 0);
	assert.equal(mac.run("factory", ["roadmap", "--json"]).status, 0);

	assert.deepEqual(
		[mac.beads("alpha"), mac.beads("beta")],
		before,
		"reading the roadmap leaves every Bead as it was",
	);
});

void test("roadmap --json prints the same entries as data in the same order", () => {
	const mac = factoryHome();
	mac.project("bravo", { priority: 2 });
	mac.project("paused", { priority: 1, state: "paused" });
	mac.project("alpha", { priority: 0, due: "2020-03-04T06:00:00Z" });

	const text = mac.run("factory", ["roadmap"]);
	assert.equal(text.status, 0, text.stderr || text.stdout);
	const data = mac.run("factory", ["roadmap", "--json"]);
	assert.equal(data.status, 0, data.stderr || data.stdout);

	const parsed = promised<Array<Record<string, Json>>>(data.stdout);
	assert.deepEqual(
		parsed.map((entry) => entry["project"]),
		projectRows(text.stdout).map((row) => row.split("  ")[0]),
		"the data names the same projects in the same order as the text",
	);
	assert.deepEqual(
		parsed.map((entry) => [entry["project"], entry["state"], entry["overdue"]]),
		[
			["alpha", "active", true],
			["bravo", "active", false],
			["paused", "paused", false],
		],
	);
	const alphaEntry = parsed.find((entry) => entry["project"] === "alpha") ?? {};
	assert.equal(alphaEntry["priority"], 0, "the data carries the root Bead's priority");
	assert.match(String(alphaEntry["due"]), /^2020-03-04/, "the data carries the root Bead's due date");
});

void test("roadmap says nothing about an open P0 Epic, in its rows or its JSON", () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 4, beads: [{ id: "alpha-1", title: "P0 epic", issue_type: "epic", priority: 0, parent: "alpha-root" }] });
	mac.project("bravo", { priority: 1 });

	const text = mac.run("factory", ["roadmap"]);
	assert.equal(text.status, 0, text.stderr || text.stdout);
	assert.equal(text.stdout, "Active:\nbravo  P1\nalpha  P4\n", "the row carries the project's own priority and nothing about its Epics");
	assert.doesNotMatch(text.stdout, /P0 Epic/);

	const data = mac.run("factory", ["roadmap", "--json"]);
	assert.equal(data.status, 0, data.stderr || data.stdout);
	const parsed = promised<Array<Record<string, Json>>>(data.stdout);
	const alphaEntry = parsed.find((entry) => entry["project"] === "alpha") ?? {};
	assert.equal("has_open_p0_epic" in alphaEntry, false, "the JSON carries no has_open_p0_epic key");
});

void test("roadmap names a project with no root, a missing folder and an unreadable one without stopping", () => {
	const mac = factoryHome();
	const good = mac.project("good", { priority: 1 });
	const noroot = mac.project("noroot", { rootless: true, beads: [{ id: "noroot-1", title: "loose work" }] });
	const broken = join(mac.home, "projects", "broken");
	mkdirSync(broken);
	list(mac, [join(mac.home, "projects", "missing"), noroot, broken, good]);

	const result = mac.run("factory", ["roadmap"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.match(result.stdout, /^good {2}P1/m, "the project with a root still lists");
	assert.match(result.stdout, /^noroot: has no root Bead/m, "the project with no root is named");
	assert.match(result.stdout, /^missing: listed folder is missing/m, "the missing folder is named");
	assert.match(
		result.stdout,
		/^broken: is not a Factory project yet \(it has no Beads\)/m,
		"the folder with no Beads is named in one plain sentence instead of bd's error (fac-as77.78)",
	);
	assert.doesNotMatch(result.stderr, /no beads database/i, "bd's error is not printed for the folder with no Beads");
});

void test("roadmap sets the paused and retired projects apart from the active ones", () => {
	const mac = factoryHome();
	mac.project("retired", { priority: 0, state: "retired" });
	mac.project("paused", { priority: 0, state: "paused" });
	mac.project("active", { priority: 1 });

	const result = mac.run("factory", ["roadmap"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	const rows = projectRows(result.stdout);
	assert.deepEqual(
		rows.map((row) => row.split("  ")[0]),
		["active", "paused", "retired"],
	);
	assert.match(result.stdout, /Paused:\npaused {2}P0 {2}paused/, "the paused project sits apart, marked paused");
	assert.match(result.stdout, /Retired:\nretired {2}P0 {2}retired/, "the retired project sits apart, marked retired");
	const activeRow = rows.find((row) => row.startsWith("active")) ?? "";
	assert.doesNotMatch(activeRow, /paused|retired/, "the active project carries neither mark");
});

void test("roadmap lists a project once from its root Bead when a child Epic inherited the root Bead's label", () => {
	const mac = factoryHome();

	// The stray is the earliest labelled Epic in the project, as one made first and nested
	// under the root afterwards is. A child made under the root by hand would always be
	// newer and could never be mistaken for the root by a reader that takes the earliest
	// labelled Epic; this order can (fac-mre8.31). Its priority differs from the root's, so
	// taking it for the root would show P0.
	const stray: Bead = {
		id: "alpha-1", title: "Child Epic", issue_type: "epic", labels: ["project-root"], priority: 0, parent: "alpha-root", created_at: "2026-12-01T00:00:00Z",
	};

	mac.project("alpha", { priority: 2, beads: [stray] });

	const result = mac.run("factory", ["roadmap"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(
		projectRows(result.stdout).map((row) => row.split("  ")[0]),
		["alpha"],
		"the project is listed once",
	);
	assert.match(result.stdout, /^alpha {2}P2/m, "the row carries the root Bead's priority, not the child's");

	const data = mac.run("factory", ["roadmap", "--json"]);
	assert.equal(data.status, 0, data.stderr || data.stdout);
	const parsed = promised<Array<Record<string, Json>>>(data.stdout);
	assert.deepEqual(
		parsed.map((entry) => entry["bead"]),
		["alpha-root"],
		"the data names the root Bead, once",
	);
});

void test("roadmap lists a project once when its main checkout and a linked worktree are both listed", () => {
	// A linked worktree shares its main checkout's Beads database, so reading both
	// listed checkouts would list the same root Bead twice, once under each folder
	// name (fac-uf8d.1). The roadmap reads each database once.
	const mac = factoryHome();
	const alpha = mac.project("alpha", { priority: 1 });
	const linked = join(mac.home, "projects", "alpha-build");
	mac.git(alpha, "worktree", "add", "-q", "--detach", linked);
	list(mac, [alpha, linked]);

	const result = mac.run("factory", ["roadmap"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(
		projectRows(result.stdout).map((row) => row.split("  ")[0]),
		["alpha"],
		"the project is listed once, under its main checkout's name",
	);

	const data = mac.run("factory", ["roadmap", "--json"]);
	assert.equal(data.status, 0, data.stderr || data.stdout);
	const parsed = promised<Array<Record<string, Json>>>(data.stdout);
	assert.deepEqual(parsed.map((entry) => entry["bead"]), ["alpha-root"], "the data names the root Bead once");
});

void test("roadmap lists active projects by priority then due date and marks the overdue one", () => {
	const mac = factoryHome();
	mac.project("alpha", { priority: 2, due: "2099-06-30T06:00:00Z" });
	mac.project("delta", { priority: 0, due: "2099-01-01T06:00:00Z" });
	mac.project("charlie", { priority: 1, due: "2020-01-15T06:00:00Z" });
	mac.project("bravo", { priority: 1 });

	const result = mac.run("factory", ["roadmap"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	const rows = projectRows(result.stdout);
	assert.deepEqual(
		rows.map((row) => row.split("  ")[0]),
		["delta", "charlie", "bravo", "alpha"],
	);
	const charlieRow = rows.find((row) => row.startsWith("charlie")) ?? "";
	assert.match(charlieRow, /OVERDUE/, "the past-due project is marked overdue");

	for (const row of rows.filter((row) => !row.startsWith("charlie"))) {
		assert.doesNotMatch(row, /OVERDUE/, `${row.split("  ")[0]} is not overdue`);
	}
});
