/**
 * The roadmap subcommand (fac-3s1x.2): `factory roadmap` reads every project on the
 * Mac's project list from its root Bead and prints the active ones in priority order
 * and then by due date, with overdue ones marked, and the paused and retired ones set
 * apart. The seam is the command: it runs in a temporary HOME whose projects file
 * names scratch git repos with real Beads databases, made with the real bd and git,
 * so the test reads what a person would see. Nothing here looks inside bin/factory.
 * Due dates are fixed literals far in the past or future, so the real clock decides
 * overdue without a stand-in for time.
 */
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

type Harness = {
	dir: string;
	home: string;
	repos: Array<string>;
	scratch: (name: string) => string;
	linkedWorktree: (repo: string, name: string) => string;
	rootBead: (repo: string, options?: { priority?: number; due?: string; status?: string }) => string;
	setProjects: (repos: Array<string>) => void;
	run: (args: Array<string>) => { status: number | null; stdout: string; stderr: string };
	beadSnapshot: (repo: string) => string;
};

/** Run a command in a folder, failing the test with the command's own words when it refuses. */
const runOrFail = (repo: string, args: Array<string>): string => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** One project's root Bead in a scratch repo, at the priority and state the options name. */
const rootBead = (repo: string, options: { priority?: number; due?: string; status?: string } = {}): string => {
	const args = [
		"create",
		"--silent",
		"--type=epic",
		`--title=${basename(repo)}`,
		"--labels=project-root",
		`-p=${options.priority ?? 2}`,
	];

	if (options.due) {
		args.push(`--due=${options.due}`);
	}

	const id = runOrFail(repo, args);
	assert.match(id, /^[a-z]+-[a-z0-9]+$/, "bd hands back the new root Bead's id");

	if (options.status === "deferred") {
		runOrFail(repo, ["update", id, "-s", "deferred"]);
	} else if (options.status === "closed") {
		runOrFail(repo, ["close", id]);
	}

	return id;
};

/** One temporary Mac: a HOME holding the projects file, and scratch git repos with real Beads. */
const makeHarness = (): Harness => {
	const dir = scratchDir("factory-roadmap-");
	const home = join(dir, "home");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), "");
	const repos: Array<string> = [];

	const scratch = (name: string): string => {
		const repo = join(dir, name);
		mkdirSync(repo, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", repo]);
		execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.com"]);
		execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: repo });
		repos.push(repo);

		return repo;
	};

	const linkedWorktree = (repo: string, name: string): string => {
		const worktree = join(dir, name);
		execFileSync("git", [
			"-C", repo, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.com",
			"commit", "--quiet", "--allow-empty", "-m", "first commit",
		]);
		execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", worktree]);

		return worktree;
	};

	return {
		dir,
		home,
		repos,
		scratch,
		linkedWorktree,
		rootBead,
		setProjects: (listed: Array<string>) => {
			writeFileSync(join(home, ".config", "factory", "projects"), listed.map((repo) => `${repo}\n`).join(""));
		},
		run: (args: Array<string>) => {
			const result = spawnSync(factoryCommand, args, {
				encoding: "utf8",
				env: { ...process.env, HOME: home },
			});

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		beadSnapshot: (repo: string) => {
			const result = spawnSync("bd", ["list", "--all", "--json", "-n", "0"], {
				cwd: repo,
				encoding: "utf8",
			});

			assert.equal(result.status, 0, `bd list: ${result.stderr || result.stdout}`);

			return result.stdout;
		},
	};
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (harness: Harness) => void): void => {
	const harness = makeHarness();

	try {
		body(harness);
	} finally {
		rmSync(harness.dir, { recursive: true, force: true });
	}
};

/** The JSON values a parsed body can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks parsed JSON before the test reads it as a list of records. */
function isRecordList(value: unknown): value is Array<Record<string, JsonValue>> {
	return Array.isArray(value) && value.every(isRecord);
}

/** The output rows naming projects, in the order the command printed them. */
const projectRows = (stdout: string): Array<string> =>
	stdout.split("\n").filter((line) => /^[a-z0-9][a-z0-9._-]* {2}P[0-4]/.test(line));

void test("roadmap changes nothing in any project's Beads", () => {
	onMac((harness) => {
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 1, due: "2020-01-15" });
		const beta = harness.scratch("beta");
		harness.rootBead(beta, { priority: 3, status: "deferred" });
		harness.setProjects([alpha, beta]);
		const before = [harness.beadSnapshot(alpha), harness.beadSnapshot(beta)];

		assert.equal(harness.run(["roadmap"]).status, 0);
		assert.equal(harness.run(["roadmap", "--json"]).status, 0);

		assert.deepEqual(
			[harness.beadSnapshot(alpha), harness.beadSnapshot(beta)],
			before,
			"reading the roadmap leaves every Bead as it was",
		);
	});
});

void test("roadmap --json prints the same entries as data in the same order", () => {
	onMac((harness) => {
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 2 });
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 0, due: "2020-03-04" });
		const paused = harness.scratch("paused");
		harness.rootBead(paused, { priority: 1, status: "deferred" });
		harness.setProjects([bravo, paused, alpha]);

		const text = harness.run(["roadmap"]);
		assert.equal(text.status, 0, text.stderr || text.stdout);
		const data = harness.run(["roadmap", "--json"]);
		assert.equal(data.status, 0, data.stderr || data.stdout);

		const parsed: unknown = JSON.parse(data.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");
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
});

void test("roadmap names a project with no root, a missing folder and an unreadable one without stopping", () => {
	onMac((harness) => {
		const good = harness.scratch("good");
		harness.rootBead(good, { priority: 1 });
		const noroot = harness.scratch("noroot");
		runOrFail(noroot, ["create", "--silent", "--type=task", "--title=loose work"]);
		const broken = join(harness.dir, "broken");
		mkdirSync(broken, { recursive: true });
		const missing = join(harness.dir, "missing");
		harness.setProjects([missing, noroot, broken, good]);

		const result = harness.run(["roadmap"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(result.stdout, /^good {2}P1/m, "the project with a root still lists");
		assert.match(result.stdout, /^noroot: has no root Bead/m, "the project with no root is named");
		assert.match(result.stdout, /^missing: listed folder is missing/m, "the missing folder is named");
		assert.match(
			result.stdout,
			/^broken: is not a Factory project yet \(it has no Beads\)/m,
			"the folder with no Beads is named in one plain sentence instead of bd's error (fac-as77.78)",
		);
		assert.doesNotMatch(result.stderr, /no Beads database/, "bd's error is not printed for the folder with no Beads");
	});
});

void test("roadmap sets the paused and retired projects apart from the active ones", () => {
	onMac((harness) => {
		const active = harness.scratch("active");
		harness.rootBead(active, { priority: 1 });
		const paused = harness.scratch("paused");
		harness.rootBead(paused, { priority: 0, status: "deferred" });
		const retired = harness.scratch("retired");
		harness.rootBead(retired, { priority: 0, status: "closed" });
		harness.setProjects([retired, paused, active]);

		const result = harness.run(["roadmap"]);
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
});

void test("roadmap lists a project once from its root Bead when a child Epic inherited the root Bead's label", () => {
	onMac((harness) => {
		const alpha = harness.scratch("alpha");

		// The stray is made first and nested under the root afterwards, so it is the
		// earliest labelled Epic in the project. A child made under the root by hand
		// would always be newer and could never be mistaken for the root by a reader
		// that takes the earliest labelled Epic; this order can (fac-mre8.31). Its
		// priority differs from the root's, so taking it for the root would show P0.
		const stray = runOrFail(alpha, [
			"create",
			"--silent",
			"--type=epic",
			"--title=Child Epic",
			"--labels=project-root",
			"-p=0",
		]);

		const root = harness.rootBead(alpha, { priority: 2 });
		runOrFail(alpha, ["update", stray, "--parent", root]);
		harness.setProjects([alpha]);

		const result = harness.run(["roadmap"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			projectRows(result.stdout).map((row) => row.split("  ")[0]),
			["alpha"],
			"the project is listed once",
		);
		assert.match(result.stdout, /^alpha {2}P2/m, "the row carries the root Bead's priority, not the child's");

		const data = harness.run(["roadmap", "--json"]);
		assert.equal(data.status, 0, data.stderr || data.stdout);
		const parsed: unknown = JSON.parse(data.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");
		assert.deepEqual(
			parsed.map((entry) => entry["bead"]),
			[root],
			"the data names the root Bead, once",
		);
	});
});

void test("roadmap lists a project once when its main checkout and a linked worktree are both listed", () => {
	// A linked worktree shares its main checkout's Beads database, so reading both
	// listed checkouts would list the same root Bead twice, once under each folder
	// name (fac-uf8d.1). The roadmap reads each database once.
	onMac((harness) => {
		const alpha = harness.scratch("alpha");
		const root = harness.rootBead(alpha, { priority: 1 });
		const linked = harness.linkedWorktree(alpha, "alpha-build");
		harness.setProjects([alpha, linked]);

		const result = harness.run(["roadmap"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(
			projectRows(result.stdout).map((row) => row.split("  ")[0]),
			["alpha"],
			"the project is listed once, under its main checkout's name",
		);

		const data = harness.run(["roadmap", "--json"]);
		assert.equal(data.status, 0, data.stderr || data.stdout);
		const parsed: unknown = JSON.parse(data.stdout);
		assert.ok(isRecordList(parsed), "roadmap --json prints a list of entries");
		assert.deepEqual(parsed.map((entry) => entry["bead"]), [root], "the data names the root Bead once");
	});
});

void test("roadmap lists active projects by priority then due date and marks the overdue one", () => {
	onMac((harness) => {
		const alpha = harness.scratch("alpha");
		harness.rootBead(alpha, { priority: 2, due: "2099-06-30" });
		const delta = harness.scratch("delta");
		harness.rootBead(delta, { priority: 0, due: "2099-01-01" });
		const charlie = harness.scratch("charlie");
		harness.rootBead(charlie, { priority: 1, due: "2020-01-15" });
		const bravo = harness.scratch("bravo");
		harness.rootBead(bravo, { priority: 1 });
		harness.setProjects([alpha, delta, charlie, bravo]);

		const result = harness.run(["roadmap"]);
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
});
