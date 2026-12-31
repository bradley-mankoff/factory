/**
 * bin/worktrees is the read-only report of a repo's worktrees (fac-2jm, fac-cnb): one row
 * each, naming whether the Run's work is still live and the exact command that would remove
 * it. The seam is the command: a scratch Mac with a real repo, a bare remote as origin and
 * real linked worktrees, plus a stand-in for the Archon CLI on PATH that answers
 * `workflow runs` from a fixture, so the Run's recorded base and status come from the test,
 * and a stand-in for gh on PATH that answers `pr list` from a fixture, so no test reaches
 * GitHub. Nothing here looks inside bin/worktrees. The gate prose the Project Manager reads
 * (step 6 of project-manager/instructions.md, project-manager/status-check.md and the
 * report's own help) is checked here too, the way tests/landed-cleanup.test.ts checks step 10.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { copyOf } from "./fixtures/copy-template.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const worktreesCommand = join(root, "bin", "worktrees");

/** A guard that checks the report parsed as JSON before the test reads its rows. */
function isRowList(value: unknown): value is Array<Row> {
	return Array.isArray(value);
}

/** One Run as `archon workflow runs --all --json` reports it, cut to the fields the report reads. */
type Run = { id: string; status: string; path: string; base?: string; adoptedFrom?: string };

/** One pull request as the stand-in gh answers it, cut to the fields the report reads. */
type Pr = { number: number; state: string; base: string; url?: string };

/** One Epic as the stand-in bd answers a list of Epics, cut to the fields the report reads. */
type Epic = { id: string; status?: string; labels?: Array<string> };

/** One row of the report, as `--json` prints it. */
type Row = {
	path: string;
	branch: string | null;
	verdict: "KEEP" | "REVIEW" | "LANE" | "DEAD";
	destinations: Array<string>;
	run: { id: string; status: string } | null;
	dirty: number | null;
	ignored: number | null;
	ignored_files: Array<string>;
	unpushed: number | null;
	content: "landed" | "unlanded" | "unknown";
	command: string;
	pull_requests: Array<{ number: number; state: string; base: string; url: string }>;
	reason: string;
	fetch: "ok" | "failed";
	changed_at: number | null;
	unreadable: Array<string>;
};

type Mac = {
	dir: string;
	home: string;
	main: string;
	git: (args: Array<string>, cwd?: string) => string;
	/** Adds a linked worktree on a new branch cut from main, and returns its folder. */
	worktree: (branch: string) => string;
	/** The Runs the stand-in Archon reports. */
	runs: (runs: Array<Run>) => void;
	/** The pull requests the stand-in gh reports, by head branch. */
	prs: (prs: Record<string, Array<Pr>>) => void;
	/** The open Epics the stand-in bd reports. */
	epics: (epics: Array<Epic>) => void;
	/** Makes the stand-in Archon's Runs answer unreadable. */
	breakRuns: () => void;
	/** Makes the stand-in bd's Epic list unreadable. */
	breakEpics: () => void;
	/** Makes the stand-in gh's pull-request list unreadable. */
	breakPrs: () => void;
	/** Makes gh answer as it does where no remote points to a known GitHub host. */
	noGitHubRemote: () => void;
	/** Records a running Manager working in a folder, under this test's own process. */
	managerIn: (folder: string) => void;
	/** Runs bin/worktrees in a folder of the Mac, as a person or Project Manager would. */
	report: (options?: { cwd?: string; json?: boolean; all?: boolean }) => { status: number; stdout: string; stderr: string };
	/** The rows of a --json --all report, run in the main checkout unless a folder is named. */
	rows: (cwd?: string, all?: boolean) => Array<Row>;
	/** The one row for a worktree in the main checkout's --all report. */
	row: (folder: string) => Row;
};

/** The folder of a scratch Mac, copied by `makeMac` for each test: a repo with main pushed to a bare remote, and stand-ins for Archon and gh. */
const buildMac = (): string => {
	const dir = scratchDir("factory-worktrees-");
	const bin = join(dir, "bin");
	const remote = join(dir, "remote.git");
	const main = join(dir, "repo");
	mkdirSync(join(dir, "home"));
	mkdirSync(bin);

	const git = (...args: Array<string>) => execFileSync("git", args, { cwd: main });

	execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
	execFileSync("git", ["init", "-q", "-b", "main", main]);
	git("config", "user.email", "test@example.com");
	git("config", "user.name", "Test");
	// Every commit makes git start `git maintenance run --auto --detach`, which holds
	// objects/maintenance.lock while it runs. The content test lists .git before and after
	// the report, so a listing taken during that run failed at random under load (fac-6zp).
	// The fixture turns automatic maintenance off, so no background process writes into it.
	// Narrowing the listing to what bin/worktrees could write was passed over: it would miss
	// a real write into .git, which is what this test exists to catch.
	git("config", "maintenance.auto", "false");
	writeFileSync(join(main, "file.txt"), "one\n");
	git("add", "file.txt");
	git("commit", "-qm", "first");
	git("remote", "add", "origin", remote);
	git("push", "-qu", "origin", "main");
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

	// Archon at the edge: it prints the Runs the test made up.
	writeFileSync(join(bin, "archon"), '#!/bin/sh\ncat "$ARCHON_FIXTURE"\n', { mode: 0o755 });
	// gh at the edge: it answers `pr list --head <branch> --state all` from a fixture mapping
	// head branch to its pull requests, so no test reaches GitHub. The report resolves gh the
	// way bin/land does (PATH first), so the stand-in on PATH is the one it reads.
	writeFileSync(join(bin, "gh"), `#!/usr/bin/env -S python3 -E -S
import json, os, sys

head = sys.argv[sys.argv.index("--head") + 1] if "--head" in sys.argv else ""
prs = json.load(open(os.environ["GH_FIXTURE"])).get(head, [])
print(json.dumps([{"number": pr["number"], "state": pr["state"], "baseRefName": pr["base"], "url": pr.get("url", "")} for pr in prs]))
`, { mode: 0o755 });
	// bd at the edge: it answers a list of Epics from a fixture, so the report can tell a
	// worktree belonging to an open Epic from one belonging to none. Every other call
	// answers the same fixture, which only an Epic list is ever asked for here.
	writeFileSync(join(bin, "bd"), `#!/usr/bin/env -S python3 -E -S
import os, sys
sys.stdout.write(open(os.environ["EPICS_FIXTURE"]).read())
`, { mode: 0o755 });

	return dir;
};

/** One scratch Mac. */
function makeMac(): Mac {
	const { dir } = copyOf("mac", buildMac);
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const main = join(dir, "repo");
	const fixture = join(dir, "runs.json");
	const prFixture = join(dir, "prs.json");
	const epicsFixture = join(dir, "epics.json");

	const git = (args: Array<string>, cwd = main) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

	const prs = (map: Record<string, Array<Pr>>) => {
		writeFileSync(prFixture, JSON.stringify(map));
	};

	prs({});

	const epics = (list: Array<Epic>) => {
		writeFileSync(epicsFixture, JSON.stringify(list.map((epic) => ({ id: epic.id, issue_type: "epic", status: epic.status ?? "open", labels: epic.labels ?? [] }))));
	};

	epics([]);

	const breakRuns = () => writeFileSync(fixture, "not json\n");
	const breakEpics = () => writeFileSync(epicsFixture, "not json\n");
	const breakPrs = () => writeFileSync(prFixture, "not json\n");
	const noGitHubRemote = () => {rmSync(join(bin, "gh"), { force: true }); writeFileSync(join(bin, "gh"), "#!/bin/sh\necho 'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`' >&2\nexit 1\n", { mode: 0o755 });};

	const managerIn = (folder: string) => {
		const recorded = spawnSync(join(root, "bin", "record"), ["manager-started", "em-test-app-1", "em", "app-1", "", folder, String(process.pid)], {
			encoding: "utf8",
			env: { ...process.env, HOME: home, HERDR_PANE_ID: "p1" },
		});

		assert.equal(recorded.status, 0, recorded.stderr);
	};

	const runs = (list: Array<Run>) => {
		writeFileSync(
			fixture,
			JSON.stringify({
				runs: list.map((run) => ({
					id: run.id,
					status: run.status,
					working_path: run.path,
					adopted_from_run_id: run.adoptedFrom ?? null,
					metadata: { dispatch: { base_branch: run.base ?? "" } },
				})),
			}),
		);
	};

	runs([]);

	const worktree = (branch: string) => {
		const folder = join(dir, branch);
		git(["worktree", "add", "-q", "-b", branch, folder]);

		return folder;
	};

	const report = (options: { cwd?: string; json?: boolean; all?: boolean } = {}) =>
		spawnSync(worktreesCommand, [...(options.json ? ["--json"] : []), ...(options.all ? ["--all"] : [])], {
			cwd: options.cwd ?? main,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: home,
				PATH: `${bin}:${process.env.PATH ?? ""}`,
				ARCHON_FIXTURE: fixture,
				GH_FIXTURE: prFixture,
				EPICS_FIXTURE: epicsFixture,
			},
		});

	const rows = (cwd?: string, all = true) => {
		const result = report({ cwd, json: true, all });
		assert.equal(result.status, 0, result.stderr);

		const parsed: unknown = JSON.parse(result.stdout);

		if (!isRowList(parsed)) {
			throw new Error("the report did not print a row list");
		}

		return parsed;
	};

	const row = (folder: string) => {
		const found = rows().find((each) => each.path === realpathSync(folder));
		assert.ok(found, `the report has a row for ${folder}`);

		return found;
	};

	return { dir, home, main, git, worktree, runs, prs, epics, breakRuns, breakEpics, breakPrs, noGitHubRemote, managerIn, report, rows, row };
}

/** Squashes a worktree branch into `target` in the main checkout, then pushes it, the way
 * bin/land's squash landing does. */
function squashInto(mac: Mac, target: string, branch: string): void {
	mac.git(["checkout", "-q", target]);
	mac.git(["merge", "-q", "--squash", branch]);
	mac.git(["commit", "-qm", `squash ${branch} into ${target}`]);
	mac.git(["push", "-q", "origin", target]);
	mac.git(["checkout", "-q", "main"]);
}

void test("a worktree whose branch was squash-landed into its recorded base reads DEAD with the removal command", () => {
	const mac = makeMac();
	// The Run's base is a lane branch, not the repo's default: a report that guessed main
	// would call this unlanded.
	mac.git(["branch", "lane", "main"]);
	mac.git(["push", "-q", "-u", "origin", "lane"]);
	const wt = mac.worktree("factory-build-1795000000001");
	writeFileSync(join(wt, "file.txt"), "one\ntwo\n");
	writeFileSync(join(wt, "second.txt"), "new\n");
	mac.git(["add", "-A"], wt);
	mac.git(["commit", "-qm", "run change one"], wt);
	writeFileSync(join(wt, "second.txt"), "new\nand more\n");
	mac.git(["commit", "-qam", "run change two"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000001"], wt);
	squashInto(mac, "lane", "factory-build-1795000000001");
	mac.runs([{ id: "run-1", status: "completed", path: wt, base: "lane" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.deepEqual(row.destinations, ["lane"], "the destination is the Run's recorded base");
	assert.equal(row.content, "landed");
	assert.equal(row.command, "archon complete --force factory-build-1795000000001");
	assert.equal(row.unpushed, 0, "the branch is pushed, and the removal still carries --force");
});

void test("a clean branch whose content is in no destination reads REVIEW and offers no removal", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000002");
	writeFileSync(join(wt, "file.txt"), "one\nunlanded\n");
	mac.git(["commit", "-qam", "unlanded change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000002"], wt);
	mac.runs([{ id: "run-2", status: "completed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "the work is in no destination, so only a person can remove it");
	assert.equal(row.content, "unlanded");
	assert.equal(row.command, "", "the report never offers a removal for live content");
});

void test("a clean branch with uncommitted work reads REVIEW and is never offered a removal", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000003");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000003"], wt);
	squashInto(mac, "main", "factory-build-1795000000003");
	// Work a person made after the Run, still only in the checkout.
	writeFileSync(join(wt, "notes.txt"), "handle this\n");
	mac.runs([{ id: "run-3", status: "completed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "uncommitted work is live whatever the branch holds");
	assert.equal(row.dirty, 1);
	assert.equal(row.command, "", "a dirty worktree is never passed a complete or a forcing command");
});

void test("ignored files are printed under their row and never counted as work", () => {
	const mac = makeMac();
	writeFileSync(join(mac.main, ".gitignore"), ".env\n");
	mac.git(["add", ".gitignore"]);
	mac.git(["commit", "-qm", "ignore the local environment"]);
	mac.git(["push", "-q", "origin", "main"]);
	const wt = mac.worktree("factory-build-1795000000004");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000004"], wt);
	squashInto(mac, "main", "factory-build-1795000000004");
	writeFileSync(join(wt, ".env"), "TOKEN=local\n");
	mac.runs([{ id: "run-4", status: "completed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.dirty, 0, "an ignored file is not uncommitted work");
	assert.equal(row.ignored, 1);
	assert.deepEqual(row.ignored_files, [".env"]);
	assert.equal(row.verdict, "DEAD", "an ignored file does not make a landed worktree live");

	const text = mac.report({ all: true }).stdout;
	assert.match(text, /ignored: \.env/, "the report prints the ignored path for a person to judge");
});

void test("the main checkout reads LANE", () => {
	const mac = makeMac();

	const row = mac.row(mac.main);
	assert.equal(row.verdict, "LANE");
	assert.equal(row.command, "");
});

void test("a locked worktree reads LANE", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000005");
	mac.git(["worktree", "lock", wt]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "LANE");
});

void test("a detached worktree reads LANE", () => {
	const mac = makeMac();
	const wt = join(mac.dir, "detached");
	mac.git(["worktree", "add", "-q", "--detach", wt, "main"]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "LANE");
	assert.equal(row.branch, null);
});

void test("a prunable worktree, whose folder is gone, reads LANE", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000006");
	rmSync(wt, { recursive: true, force: true });

	// The folder is gone, so its path is named from the Mac's own root rather than resolved.
	const row = mac.rows().find((each) => each.path === join(realpathSync(mac.dir), "factory-build-1795000000006"));

	assert.ok(row);
	assert.equal(row.verdict, "LANE");
});

void test("a bare repo reads as one LANE row", () => {
	const mac = makeMac();
	const bare = join(mac.dir, "bare.git");
	execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);

	const rows = mac.rows(bare);

	assert.equal(rows.length, 1);
	assert.equal(rows[0].verdict, "LANE");
});

void test("a branch that another Run recorded as its base reads LANE, so a Project Manager's branch is never offered", () => {
	const mac = makeMac();
	const lane = mac.worktree("lane");
	const runWorktree = mac.worktree("factory-build-1795000000007");
	mac.runs([{ id: "run-7", status: "completed", path: runWorktree, base: "lane" }]);

	const row = mac.row(lane);
	assert.equal(row.verdict, "LANE", "its branch is where other Runs land, so it is a lane");
});

void test("a running Run keeps its worktree KEEP and the row says to wait for it", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000008");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000008"], wt);
	squashInto(mac, "main", "factory-build-1795000000008");
	mac.runs([{ id: "run-8", status: "running", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "KEEP", "a live Run vetoes the content test");
	assert.equal(row.command, "wait: Run run-8 is running");
	assert.equal(row.run?.status, "running");
});

void test("a paused Run keeps its worktree KEEP and the row says to wait for the Human's answer", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000009");
	mac.runs([{ id: "run-9", status: "paused", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "KEEP");
	assert.equal(
		row.command,
		"wait: Run run-9 is paused at a Human gate or attention wait; the Human answers it",
		"a paused Run waits on the Human's answer, so the row never names a resume",
	);
});

void test("a pending Run keeps its worktree KEEP and the row says to wait for it to start", () => {
	// A pending Run is about to start on this worktree, so the report never
	// offers its worktree for removal, as it never does a running Run's.
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000011");
	mac.runs([{ id: "run-11", status: "pending", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "KEEP", "a pending Run vetoes removal, beside running and paused");
	assert.equal(row.command, "wait: Run run-11 is pending, about to start");
	assert.equal(row.run?.status, "pending");
});

void test("a failed Run's dead worktree names the abandon before the complete", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000010");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000010"], wt);
	squashInto(mac, "main", "factory-build-1795000000010");
	mac.runs([{ id: "run-10", status: "failed", path: wt, base: "main" }]);
	// A failed Run never records a landing, so pull-request proof carries it: the merged
	// pull request into main proves the branch finished.
	mac.prs({ "factory-build-1795000000010": [{ number: 10, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD", "the work landed, so the environment is dead once the Run is released");
	assert.equal(row.command, "archon workflow abandon run-10 && archon complete --force factory-build-1795000000010");
});

void test("a failed Run whose work is in no destination names the abandon and offers no removal", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000011");
	writeFileSync(join(wt, "file.txt"), "one\nunlanded\n");
	mac.git(["commit", "-qam", "unlanded change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000011"], wt);
	mac.runs([{ id: "run-11", status: "failed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW");
	assert.equal(row.content, "unlanded");
	assert.equal(row.command, "archon workflow abandon run-11", "the Run is released, the work is left for a person");
});

void test("a squash the destination moved past still reads landed through the patch-id fallback", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000012");
	writeFileSync(join(wt, "file.txt"), "one\nrun\n");
	mac.git(["commit", "-qam", "run change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000012"], wt);
	squashInto(mac, "main", "factory-build-1795000000012");
	// The destination edits the same line after the squash, so a three-way merge conflicts.
	writeFileSync(join(mac.main, "file.txt"), "one\nlater\n");
	mac.git(["commit", "-qam", "destination moves on"]);
	mac.git(["push", "-q", "origin", "main"]);
	mac.runs([{ id: "run-12", status: "completed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.content, "landed", "the patch-id proves the squash the tree merge could not");
	assert.equal(row.verdict, "DEAD");
});

void test("unpushed commits add the force the content proof has earned", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000013");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	squashInto(mac, "main", "factory-build-1795000000013");
	mac.runs([{ id: "run-13", status: "completed", path: wt, base: "main" }]);

	const row = mac.row(wt);
	assert.equal(row.unpushed, 1);
	assert.equal(row.content, "landed");
	assert.equal(row.command, "archon complete --force factory-build-1795000000013");
});

void test("a worktree named by Runs with two bases is dead when its work is in either one", () => {
	const mac = makeMac();
	mac.git(["branch", "lane", "main"]);
	mac.git(["push", "-q", "-u", "origin", "lane"]);
	const wt = mac.worktree("factory-build-1795000000014");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000014"], wt);
	squashInto(mac, "lane", "factory-build-1795000000014");
	mac.runs([
		{ id: "run-14a", status: "completed", path: wt, base: "main" },
		{ id: "run-14b", status: "completed", path: wt, base: "lane" },
	]);

	const row = mac.row(wt);
	assert.deepEqual(row.destinations, ["main", "lane"], "every recorded base is named");
	assert.equal(row.content, "landed");
	assert.equal(row.verdict, "DEAD");
});

void test("the text report prints one row per worktree", () => {
	const mac = makeMac();
	mac.worktree("factory-build-1795000000015");

	const text = mac.report({ all: true });

	assert.equal(text.status, 0, text.stderr);
	const lines = text.stdout.split("\n").filter((line) => line && !line.startsWith(" "));
	assert.equal(lines.length, 2, "the main checkout and the Run's worktree, one row each");
});

void test("a dead worktree's text row reads DEAD and ends with the command that removes it", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000015");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000015"], wt);
	squashInto(mac, "main", "factory-build-1795000000015");
	mac.runs([{ id: "run-15", status: "completed", path: wt, base: "main" }]);

	const lines = mac.report({ all: true }).stdout.split("\n").filter((line) => line && !line.startsWith(" "));
	const dead = lines.find((line) => line.includes("factory-build-1795000000015"));

	assert.ok(dead, `the report has a row for the worktree: ${lines.join("\n")}`);
	assert.match(dead, /^DEAD /, "the row starts with its verdict");
	assert.ok(
		dead.endsWith("archon complete --force factory-build-1795000000015"),
		`the row ends with the exact command: ${dead}`,
	);
});

void test("a folder that is not a git repo exits 0 and says so", () => {
	const mac = makeMac();
	const empty = join(mac.dir, "not-a-repo");
	mkdirSync(empty);

	const result = mac.report({ cwd: empty });

	assert.equal(result.status, 0, "the report exits 0 whatever it finds");
	assert.match(result.stderr, /not a git repo/);
});

void test("the report writes nothing into the repo's objects", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000016");
	writeFileSync(join(wt, "file.txt"), "one\nunlanded\n");
	mac.git(["commit", "-qam", "unlanded change"], wt);
	mac.runs([{ id: "run-16", status: "completed", path: wt, base: "main" }]);

	// The report fetches before judging, so FETCH_HEAD changes: the content test itself must
	// still leave every object and index file as it was. Filtering FETCH_HEAD out keeps the
	// test on what the content test could write, not on what the fetch owns.
	const files = () =>
		execFileSync("find", [join(mac.main, ".git"), "-type", "f"], { encoding: "utf8" })
			.split("\n")
			.filter(Boolean)
			.filter((file) => !file.endsWith("/FETCH_HEAD"))
			.sort();

	const before = files();
	mac.rows();
	assert.deepEqual(files(), before, "the content test leaves every object and index file as it was");
});

void test("a worktree with no Run is tested against origin's HEAD, never against its own branch", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000017");
	writeFileSync(join(wt, "file.txt"), "one\nunlanded\n");
	mac.git(["commit", "-qam", "unlanded change"], wt);
	// Pushed under its own name, so its upstream is itself: a destination only if the report
	// fools itself.
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000017"], wt);
	mac.runs([]);

	const row = mac.row(wt);
	assert.deepEqual(row.destinations, ["main"], "the repo's default branch is the fallback");
	assert.equal(row.content, "unlanded");
	assert.equal(row.verdict, "REVIEW", "a pushed branch is not landed just because it has an upstream");
});

void test("a fresh worktree with no commits and no pull request reads REVIEW with its reason", () => {
	const mac = makeMac();
	// A worktree made and not yet started: no commits, no Run, no pull request. Its tree adds
	// nothing, so the content test reads landed, but without proof it must never read DEAD.
	const wt = mac.worktree("factory-build-1795000000020");
	mac.runs([]);

	const row = mac.row(wt);
	assert.equal(row.content, "landed", "an empty branch adds nothing to its destination");
	assert.equal(row.verdict, "REVIEW", "a fresh worktree is never finished without proof");
	assert.match(row.reason, /no pull request/, "the row names why it is not finished");
	assert.equal(row.command, "", "a fresh worktree offers no removal");
	assert.deepEqual(row.pull_requests, [], "no pull request was read");
	assert.equal(row.fetch, "ok");
});

void test("the same branch with a merged pull request and its work squashed into the base reads DEAD", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000021");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000021"], wt);
	squashInto(mac, "main", "factory-build-1795000000021");
	mac.runs([]);
	mac.prs({ "factory-build-1795000000021": [{ number: 21, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.deepEqual(row.destinations, ["main"], "the newest pull request names the destination");
	assert.equal(row.content, "landed");
	assert.equal(row.verdict, "DEAD");
	assert.match(row.reason, /pull request #21/, "the reason names the proof");
	assert.equal(row.command, `git worktree remove --force ${row.path}`, "no Archon Run made this worktree, so git removes it");
});

void test("a pull request whose base is develop is judged against develop", () => {
	const mac = makeMac();
	mac.git(["branch", "develop", "main"]);
	mac.git(["push", "-q", "-u", "origin", "develop"]);
	const wt = mac.worktree("factory-build-1795000000022");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000022"], wt);
	squashInto(mac, "develop", "factory-build-1795000000022");
	mac.runs([]);
	mac.prs({ "factory-build-1795000000022": [{ number: 22, state: "MERGED", base: "develop" }] });

	const row = mac.row(wt);
	assert.deepEqual(row.destinations, ["develop"], "the pull request's own base is the destination");
	assert.equal(row.content, "landed");
	assert.equal(row.verdict, "DEAD");
});

void test("a worktree no Run made is judged like any other: proof decides, not the Run", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000023");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000023"], wt);
	squashInto(mac, "main", "factory-build-1795000000023");
	mac.runs([]);
	// Without a pull request and without a Factory Run, even landed content stays REVIEW.
	let row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW");
	assert.match(row.reason, /no pull request/);

	// The same hand-made worktree with a merged pull request reads DEAD.
	mac.prs({ "factory-build-1795000000023": [{ number: 23, state: "MERGED", base: "main" }] });
	row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
});

void test("the newest pull request names the destination when a branch has several", () => {
	const mac = makeMac();
	mac.git(["branch", "develop", "main"]);
	mac.git(["push", "-q", "-u", "origin", "develop"]);
	const wt = mac.worktree("factory-build-1795000000024");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000024"], wt);
	squashInto(mac, "develop", "factory-build-1795000000024");
	mac.runs([]);
	mac.prs({
		"factory-build-1795000000024": [
			{ number: 24, state: "CLOSED", base: "main" },
			{ number: 25, state: "MERGED", base: "develop" },
		],
	});

	const row = mac.row(wt);
	assert.deepEqual(row.destinations, ["develop"], "the newest pull request wins");
	assert.equal(row.verdict, "DEAD");
});

void test("the report fetches before judging, so a landing pushed elsewhere reads landed", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000025");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000025"], wt);
	// Land the branch on the remote without the main checkout seeing it: a second clone
	// squashes the branch into main and pushes, so the main checkout's origin/main is stale
	// until the report fetches.
	const other = join(mac.dir, "other");
	execFileSync("git", ["clone", "-q", mac.dir + "/remote.git", other]);
	execFileSync("git", ["-C", other, "config", "user.email", "test@example.com"]);
	execFileSync("git", ["-C", other, "config", "user.name", "Test"]);
	execFileSync("git", ["-C", other, "fetch", "-q", "origin", "factory-build-1795000000025:factory-build-1795000000025"]);
	execFileSync("git", ["-C", other, "checkout", "-q", "main"]);
	execFileSync("git", ["-C", other, "merge", "-q", "--squash", "factory-build-1795000000025"]);
	execFileSync("git", ["-C", other, "commit", "-qm", "squash factory-build-1795000000025 into main"]);
	execFileSync("git", ["-C", other, "push", "-q", "origin", "main"]);
	mac.runs([]);
	mac.prs({ "factory-build-1795000000025": [{ number: 26, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.content, "landed", "the fetch brought the remote's landing before judging");
	assert.equal(row.verdict, "DEAD");
});

void test("a failed fetch is reported and the report still exits 0 on the last fetch", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000026");
	mac.git(["remote", "set-url", "origin", join(mac.dir, "missing.git")], mac.main);
	mac.runs([]);

	const result = mac.report({ json: true, all: true });
	assert.equal(result.status, 0, "the report exits 0 whatever the fetch does");
	assert.match(result.stderr, /fetch failed/, "the failure is reported");
	assert.match(result.stderr, /last fetch/, "the verdicts say they rest on the last fetch");
	const parsed: unknown = JSON.parse(result.stdout);

	if (!isRowList(parsed)) {
		throw new Error("the report did not print a row list");
	}

	const rows = parsed;
	const row = rows.find((each) => each.path === realpathSync(wt));
	assert.ok(row);
	assert.equal(row.fetch, "failed");
	assert.match(row.reason, /fetch failed/, "the row says its verdict rests on the last fetch");
});

void test("by default the report names only the worktree it runs in", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000028");
	mac.runs([]);
	mac.prs({});

	const alone = mac.rows(wt, false);
	assert.equal(alone.length, 1, "the default report names one worktree");
	assert.equal(alone[0]?.path, realpathSync(wt), "the one row is the worktree the report runs in");
});

void test("with --all the report names every worktree", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000028");
	mac.runs([]);
	mac.prs({});

	const all = mac.rows(wt, true);
	assert.ok(all.length >= 2, `--all names every worktree, saw ${all.length}`);
	assert.ok(all.some((each) => each.path === realpathSync(wt)), "--all names the worktree it runs in");
	assert.ok(all.some((each) => each.path === realpathSync(mac.main)), "--all names the main checkout too");
});

void test("the --json report carries the pull request state and the reason, and the text names them", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000027");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000027"], wt);
	squashInto(mac, "main", "factory-build-1795000000027");
	mac.runs([]);
	mac.prs({ "factory-build-1795000000027": [{ number: 27, state: "MERGED", base: "main", url: "https://example.test/27" }] });

	const row = mac.row(wt);
	assert.deepEqual(
		row.pull_requests,
		[{ number: 27, state: "MERGED", base: "main", url: "https://example.test/27" }],
		"the JSON row carries the pull request state",
	);
	assert.ok(row.reason.length > 0, "the JSON row carries the reason");

	const text = mac.report({ all: true }).stdout;
	const line = text.split("\n").find((each) => each.includes("factory-build-1795000000027"));
	assert.ok(line);
	assert.match(line, /#27\/MERGED/, "the text row names the pull request");
	assert.match(line, /reason=/, "the text row names the reason");
});

void test("a clean landed Epic Manager worktree no Archon Run made reads DEAD with the git removal command, and running it removes the worktree", () => {
	const mac = makeMac();
	// An Epic Manager's worktree, made by em with git under the Factory's epics folder
	// rather than by Archon: Archon holds no isolation environment for it, so
	// `archon complete` answers "no active isolation environment" and removes nothing.
	const wt = join(mac.home, ".local", "share", "factory", "epics", "repo", "fac-9");
	mkdirSync(join(wt, ".."), { recursive: true });
	mac.git(["worktree", "add", "-q", "-b", "fac-9-epic-work", wt]);
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "epic work"], wt);
	mac.git(["push", "-q", "-u", "origin", "fac-9-epic-work"], wt);
	squashInto(mac, "main", "fac-9-epic-work");
	mac.runs([]);
	mac.prs({ "fac-9-epic-work": [{ number: 41, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.equal(row.content, "landed");
	assert.equal(row.command, `git worktree remove --force ${row.path}`, "the DEAD row gives the git removal command");
	assert.match(row.reason, /no Archon environment/, "the reason names why git removes it");
	assert.doesNotMatch(row.command, /archon complete/, "no Archon command is offered for a worktree Archon never made");

	// The offered command is the proof: running it removes the worktree.
	execFileSync("/bin/sh", ["-c", row.command], { cwd: mac.main });
	const left = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: mac.main, encoding: "utf8" });
	assert.doesNotMatch(left, /fac-9-epic-work/);
});

void test("an adopted Run's dead worktree removes the path with git before archon complete closes its record", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000029");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000029"], wt);
	squashInto(mac, "main", "factory-build-1795000000029");
	// The second Run adopted the first Run's worktree, whose environment may carry no
	// creation proof, so `archon complete` alone may refuse it even with --force
	// (fac-cnb.4): git removes the path first, which Archon counts as removed, then
	// `archon complete` closes its record, so the command works whether or not the
	// proof is missing and Archon's record never stays open for a path that is gone.
	mac.runs([
		{ id: "run-29a", status: "completed", path: wt, base: "main" },
		{ id: "run-29b", status: "completed", path: wt, base: "main", adoptedFrom: "run-29a" },
	]);
	mac.prs({ "factory-build-1795000000029": [{ number: 29, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.equal(row.content, "landed");
	assert.equal(row.command, `git worktree remove --force ${row.path} && archon complete --force factory-build-1795000000029`);
	assert.match(row.reason, /adopted/, "the reason names why git removes the path first");

	// The git half of the offered command is the proof: it removes the worktree.
	execFileSync("git", ["worktree", "remove", "--force", row.path], { cwd: mac.main });
	const left = execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: mac.main, encoding: "utf8" });
	assert.doesNotMatch(left, /factory-build-1795000000029/);
});

void test("a DEAD archon/ worktree carries --force so the status check removes it without asking", () => {
	const mac = makeMac();
	const wt = mac.worktree("archon/task-factory-build-1795000000030");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "archon/task-factory-build-1795000000030"], wt);
	squashInto(mac, "main", "archon/task-factory-build-1795000000030");
	mac.runs([{ id: "run-30", status: "completed", path: wt, base: "main" }]);
	mac.prs({ "archon/task-factory-build-1795000000030": [{ number: 30, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.match(row.reason, /the status check removes it without asking when no Epic Manager for its Epic is running/, "the DEAD archon/ row says it goes without asking only when no Epic Manager for its Epic is running");
	assert.equal(
		row.command,
		"archon complete --force archon/task-factory-build-1795000000030",
		"the pushed archon/ row carries --force, so the exact command never meets Archon's bare-complete refusal",
	);
});

void test("a DEAD worktree not cut by Archon carries the git removal and the daily tidying removes it", () => {
	const mac = makeMac();
	const wt = mac.worktree("hand-made-branch");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "hand-made-branch"], wt);
	squashInto(mac, "main", "hand-made-branch");
	mac.runs([]);
	mac.prs({ "hand-made-branch": [{ number: 31, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.match(row.reason, /daily tidying removes it/, "the DEAD non-Archon row says the daily tidying removes it");
	assert.doesNotMatch(row.reason, /waits for the Human/, "no DEAD row calls the worktree the person's to decide");
	assert.equal(row.command, `git worktree remove --force ${row.path}`, "the non-Archon row is removed by git, with --force like every DEAD row");
});

void test("an adopted archon/ worktree keeps the git removal before its forced complete", () => {
	const mac = makeMac();
	const wt = mac.worktree("archon/task-factory-build-1795000000032");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "archon/task-factory-build-1795000000032"], wt);
	squashInto(mac, "main", "archon/task-factory-build-1795000000032");
	mac.runs([
		{ id: "run-32a", status: "completed", path: wt, base: "main" },
		{ id: "run-32b", status: "completed", path: wt, base: "main", adoptedFrom: "run-32a" },
	]);
	mac.prs({ "archon/task-factory-build-1795000000032": [{ number: 32, state: "MERGED", base: "main" }] });

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.match(row.reason, /adopted/, "the reason names why git removes the path first");
	assert.match(row.reason, /without asking/, "the adopted archon/ row still goes without asking");
	assert.equal(
		row.command,
		`git worktree remove --force ${row.path} && archon complete --force archon/task-factory-build-1795000000032`,
		"the adopted form keeps the git half and the forced complete",
	);
});

/** Ages a linked worktree by `milliseconds` ago, at the moment git made it: its `.git` file. */
const ageWorktree = (folder: string, milliseconds: number): void => {
	const at = new Date(Date.now() - milliseconds);
	utimesSync(join(folder, ".git"), at, at);
};

void test("a worktree belonging to an open Epic is kept, though its work landed and no Run has started for it", () => {
	const mac = makeMac();
	const wt = mac.worktree("epic-work-1795000000040");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "epic-work-1795000000040"], wt);
	squashInto(mac, "main", "epic-work-1795000000040");
	// A completed Run would make this DEAD on its own, so only the open Epic keeps it: no Run
	// need have started for the Epic's branch to be in use from the moment it was cut.
	mac.runs([{ id: "run-40", status: "completed", path: wt, base: "main" }]);
	mac.epics([{ id: "app-1", labels: ["epic-branch:epic-work-1795000000040"] }]);

	const row = mac.row(wt);
	assert.equal(row.verdict, "KEEP", "a worktree of an open Epic is in use");
	assert.match(row.reason, /Epic app-1 is open/);
	assert.match(row.command, /wait: Epic app-1 is open/);
});

void test("a worktree a running Manager works in is kept, though its work landed", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000041");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000041"], wt);
	squashInto(mac, "main", "factory-build-1795000000041");
	mac.runs([{ id: "run-41", status: "completed", path: wt, base: "main" }]);
	mac.managerIn(wt);

	const row = mac.row(wt);
	assert.equal(row.verdict, "KEEP", "a running Manager working in the worktree keeps it");
	assert.match(row.reason, /em-test-app-1 is working in it/);
	assert.match(row.command, /wait: em-test-app-1 is working in it/);
});

void test("a clean worktree older than a day, not in use, whose branch holds nothing its destination lacks is DEAD with no pull request and no Run, and its branch stays", () => {
	const mac = makeMac();
	const wt = mac.worktree("hand-made-old-1795000000042");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "hand-made-old-1795000000042"], wt);
	squashInto(mac, "main", "hand-made-old-1795000000042");
	mac.runs([]);
	mac.prs({});
	ageWorktree(wt, 2 * 24 * 3_600_000);

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD", "an old clean worktree holding nothing its destination lacks is finished without proof");
	assert.equal(row.content, "landed");
	assert.deepEqual(row.pull_requests, []);
	assert.equal(row.command, `git worktree remove --force ${row.path}`);

	execFileSync("/bin/sh", ["-c", row.command], { cwd: mac.main });
	assert.equal(existsSync(wt), false, "the row's command removes the worktree");
	assert.match(mac.git(["branch", "--list", "hand-made-old-1795000000042"]), /hand-made-old-1795000000042/, "its branch still exists, because no build made it");
});

void test("an empty worktree less than a day old stays REVIEW, though it holds nothing its destination lacks", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000043");
	mac.runs([]);
	mac.prs({});
	ageWorktree(wt, 3_600_000);

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "a young empty worktree is not finished");
	assert.equal(row.content, "landed", "an empty branch adds nothing to its destination");
	assert.equal(row.command, "");
});

void test("when the Runs could not be read nothing is called finished", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000044");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000044"], wt);
	squashInto(mac, "main", "factory-build-1795000000044");
	mac.runs([{ id: "run-44", status: "completed", path: wt, base: "main" }]);
	mac.breakRuns();

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "an unreadable list of Runs is never taken for no Runs");
	assert.match(row.reason, /Runs could not be read/);
	assert.deepEqual(row.unreadable, ["Runs could not be read"], "and the row says what could not be read, so nobody is told of it");
	assert.equal(row.command, "");
});

void test("when the open Epics could not be read nothing is called finished", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000045");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000045"], wt);
	squashInto(mac, "main", "factory-build-1795000000045");
	mac.runs([{ id: "run-45", status: "completed", path: wt, base: "main" }]);
	mac.breakEpics();

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "an unreadable list of Epics is never taken for no open Epic");
	assert.match(row.reason, /Epics could not be read/);
	assert.deepEqual(row.unreadable, ["Epics could not be read"], "and the row says what could not be read, so nobody is told of it");
	assert.equal(row.command, "");
});

void test("a pull-request list that could not be read is never taken for no pull requests: the destination stays unknown and nothing is called finished", () => {
	const mac = makeMac();
	mac.git(["branch", "release", "main"]);
	mac.git(["push", "-q", "-u", "origin", "release"]);
	const wt = mac.worktree("task-zz1");
	writeFileSync(join(wt, "file.txt"), "one\nlanded in main only\n");
	mac.git(["commit", "-qam", "change"], wt);
	mac.git(["push", "-q", "-u", "origin", "task-zz1"], wt);
	squashInto(mac, "main", "task-zz1");
	mac.runs([]);
	// An open pull request into release: the destination the newest pull request names.
	mac.prs({ "task-zz1": [{ number: 99, state: "OPEN", base: "release" }] });
	ageWorktree(wt, 2 * 24 * 3_600_000);

	let row = mac.row(wt);
	assert.deepEqual(row.destinations, ["release"], "with gh answering, the pull request names the destination");
	assert.equal(row.content, "unlanded", "the work is not in release, whatever main holds");
	assert.equal(row.verdict, "REVIEW");
	assert.match(row.reason, /content not in release/);

	mac.breakPrs();
	row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "an unreadable pull-request list is never taken for no pull requests");
	assert.match(row.reason, /pull requests could not be read/);
	assert.deepEqual(row.unreadable, ["pull requests could not be read"], "and the row says what could not be read, so nobody is told of it");
	assert.equal(row.command, "", "nothing is offered for removal on a destination nobody read");
});

void test("where gh answers that no remote points to a known GitHub host, the report reads no pull requests and a landed old worktree is finished", () => {
	const mac = makeMac();
	const wt = mac.worktree("hand-made-old-1795000000060");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "hand-made-old-1795000000060"], wt);
	squashInto(mac, "main", "hand-made-old-1795000000060");
	mac.runs([]);
	mac.noGitHubRemote();
	ageWorktree(wt, 2 * 24 * 3_600_000);

	const row = mac.row(wt);
	assert.deepEqual(row.pull_requests, [], "no GitHub remote is an answer of no pull requests, not a failed read");
	assert.deepEqual(row.unreadable, [], "and nothing else could not be read");
	assert.equal(row.content, "landed");
	assert.equal(row.verdict, "DEAD", "a landed worktree there is called finished");
});

void test("a finished worktree whose path holds a space is removed by its row's command, run as a shell line", () => {
	const mac = makeMac();
	const wt = join(mac.dir, "my work");
	mac.git(["worktree", "add", "-q", "-b", "space-branch-1", wt]);
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "space-branch-1"], wt);
	squashInto(mac, "main", "space-branch-1");
	mac.runs([]);
	mac.prs({});
	ageWorktree(wt, 2 * 24 * 3_600_000);

	const row = mac.row(wt);
	assert.equal(row.verdict, "DEAD");
	assert.equal(row.command, `git worktree remove --force '${row.path}'`, "the path is quoted for the shell, spaces and all");

	execFileSync("/bin/sh", ["-c", row.command], { cwd: mac.main });
	assert.equal(existsSync(wt), false, "the quoted command really removes it");
	assert.match(mac.git(["branch", "--list", "space-branch-1"]), /space-branch-1/, "its branch still exists");
});

void test("when the Managers could not be read nothing is called finished", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000050");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000050"], wt);
	squashInto(mac, "main", "factory-build-1795000000050");
	mac.runs([{ id: "run-50", status: "completed", path: wt, base: "main" }]);
	mkdirSync(join(mac.home, ".local", "share", "factory"), { recursive: true });
	writeFileSync(join(mac.home, ".local", "share", "factory", "record.db"), "not a database\n");

	const row = mac.row(wt);
	assert.equal(row.verdict, "REVIEW", "an unreadable record is never taken for no Manager working in it");
	assert.match(row.reason, /Managers could not be read/);
	assert.deepEqual(row.unreadable, ["Managers could not be read"], "and the row says what could not be read, so nobody is told of it");
	assert.equal(row.command, "");
});

void test("a copy of the report standing away from factory_core still answers, with nothing called finished", () => {
	const mac = makeMac();
	const wt = mac.worktree("factory-build-1795000000051");
	writeFileSync(join(wt, "file.txt"), "one\nlanded\n");
	mac.git(["commit", "-qam", "landed change"], wt);
	mac.git(["push", "-q", "-u", "origin", "factory-build-1795000000051"], wt);
	squashInto(mac, "main", "factory-build-1795000000051");
	mac.runs([{ id: "run-51", status: "completed", path: wt, base: "main" }]);

	const alone = join(mac.dir, "alone");
	mkdirSync(alone);
	const copy = join(alone, "worktrees");
	copyFileSync(worktreesCommand, copy);
	chmodSync(copy, 0o755);
	// The report's own edge stand-ins, and a PYTHONPATH standing in the empty copy folder,
	// so factory_core cannot be found beside the copy -- as a lone copy would find none.

	const result = spawnSync(copy, ["--all", "--json"], {
		cwd: mac.main,
		encoding: "utf8",
		env: {
			...process.env,
			HOME: mac.home,
			PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
			PYTHONPATH: alone,
			ARCHON_FIXTURE: join(mac.dir, "runs.json"),
			GH_FIXTURE: join(mac.dir, "prs.json"),
			EPICS_FIXTURE: join(mac.dir, "epics.json"),
		},
	});

	assert.equal(result.status, 0, result.stderr);

	const parsed: unknown = JSON.parse(result.stdout);

	if (!isRowList(parsed)) {
		throw new Error("the lone report did not print a row list");
	}

	const row = parsed.find((each) => each.path === realpathSync(wt));
	assert.ok(row);
	assert.equal(row.verdict, "REVIEW", "with neither list readable, nothing is called finished");
	assert.match(row.reason, /Epics could not be read/);
	assert.match(row.reason, /Managers could not be read/);
	assert.equal(row.command, "");
});
