/**
 * Landed Archon worktrees go without asking (fac-cnb.3): the status check removes a DEAD
 * worktree whose branch opens with archon/ directly and reports what it removed, while
 * REVIEW, LANE, dirty and non-Archon worktrees still wait for the Human. The seam is the
 * text the Project Manager reads: project-manager/status-check.md, step 6 of
 * project-manager/instructions.md, and bin/worktrees --help plus its DEAD row reasons.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const statusCheck = readFileSync(join(root, "project-manager", "status-check.md"), "utf8");
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");
const worktreesHelp = readFileSync(join(root, "bin", "worktrees"), "utf8");

/** Step 6's text, from its number to the next numbered step. */
function step6(): string {
	const start = instructions.indexOf("6. Run `~/.local/share/factory/bin/worktrees");
	assert.ok(start >= 0, "the instructions hold step 6");
	const rest = instructions.slice(start);
	const next = rest.slice("6. Run".length).search(/\n[0-9]+\. /);
	return next < 0 ? rest : rest.slice(0, "6. Run".length + next);
}

void test("the status check removes a DEAD archon/ worktree directly and reports what it removed", () => {
	assert.match(statusCheck, /DEAD.*archon\//, "the check names the DEAD archon/ worktrees");
	assert.match(statusCheck, /without asking/, "the check removes them without asking");
	assert.match(statusCheck, /archon complete --force/, "the check removes with archon complete --force");
	assert.match(statusCheck, /report.*removed|removed.*report/i, "the check reports what it removed");
});

void test("the instructions remove a DEAD archon/ worktree directly and report what was removed", () => {
	const step = step6();
	assert.match(step, /DEAD.*archon\//, "step 6 names the DEAD archon/ worktrees");
	assert.match(step, /without asking/, "step 6 removes them without asking");
	assert.match(step, /archon complete --force/, "step 6 removes with archon complete --force");
	assert.match(step, /report.*removed|removed.*report/i, "step 6 reports what was removed");
});

void test("the instructions leave REVIEW, LANE, dirty and non-Archon worktrees for the Human", () => {
	const step = step6();
	assert.match(step, /REVIEW/, "step 6 names the REVIEW rows that wait");
	assert.match(step, /LANE/, "step 6 names the LANE rows that wait");
	assert.match(step, /uncommitted work/, "step 6 names dirty worktrees that wait");
	assert.match(step, /not cut by Archon|non-Archon|not Archon/i, "step 6 names worktrees Archon did not cut");
	assert.match(step, /wait for the Human/, "the rest wait for the Human");
});

void test("the worktree report says DEAD archon/ worktrees go without asking and the rest wait", () => {
	assert.match(worktreesHelp, /DEAD[\s\S]*archon\//, "the report names the DEAD archon/ worktrees");
	assert.match(worktreesHelp, /without asking/, "the report says they go without asking");
	assert.match(worktreesHelp, /archon complete --force/, "the report names the removal command");
	assert.match(worktreesHelp, /REVIEW/, "the report names the REVIEW rows that wait");
	assert.match(worktreesHelp, /waits? for the Human|leave.*Human|Human.*accept/i, "the report says the rest wait for the Human");
});

void test("a DEAD archon/ worktree names that the status check removes it without asking", () => {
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
	assert.match(row.reason, /without asking/, "the DEAD archon/ row says it goes without asking");
});

void test("a DEAD worktree not cut by Archon names that it waits for the Human", () => {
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
	assert.match(row.reason, /waits for the Human/, "the DEAD non-Archon row says it waits for the Human");
	assert.doesNotMatch(row.reason, /without asking/, "it does not go without asking");
});

void test("the status check leaves REVIEW, LANE, dirty and non-Archon worktrees for the Human", () => {
	assert.match(statusCheck, /REVIEW/, "the check names the REVIEW rows that wait");
	assert.match(statusCheck, /LANE/, "the check names the LANE rows that wait");
	assert.match(statusCheck, /uncommitted work/, "the check names dirty worktrees that wait");
	assert.match(statusCheck, /not cut by Archon|non-Archon|not Archon/i, "the check names worktrees Archon did not cut");
	assert.match(statusCheck, /wait for the Human/, "the rest wait for the Human");
});

/** One Run as the stand-in Archon reports it, cut to the fields the report reads. */
type Run = { id: string; status: string; path: string; base?: string; adoptedFrom?: string };

/** One pull request as the stand-in gh answers it. */
type Pr = { number: number; state: string; base: string; url?: string };

/** One row of the report, as --json prints it. */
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
};

type Mac = {
	dir: string;
	main: string;
	git: (args: Array<string>, cwd?: string) => string;
	worktree: (branch: string) => string;
	runs: (runs: Array<Run>) => void;
	prs: (prs: Record<string, Array<Pr>>) => void;
	row: (folder: string) => Row;
};

function isRowList(value: unknown): value is Array<Row> {
	return Array.isArray(value);
}

/** One scratch Mac: a repo with main pushed to a bare remote, and stand-in Archon and gh. */
function makeMac(): Mac {
	const dir = mkdtempSync(join(tmpdir(), "factory-archon-autocleanup-"));
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const remote = join(dir, "remote.git");
	const main = join(dir, "repo");
	const fixture = join(dir, "runs.json");
	const prFixture = join(dir, "prs.json");
	mkdirSync(home, { recursive: true });
	mkdirSync(bin, { recursive: true });

	const git = (args: Array<string>, cwd = main) =>
		execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

	execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
	execFileSync("git", ["init", "-q", "-b", "main", main]);
	git(["config", "user.email", "test@example.com"]);
	git(["config", "user.name", "Test"]);
	git(["config", "maintenance.auto", "false"]);
	writeFileSync(join(main, "file.txt"), "one\n");
	git(["add", "file.txt"]);
	git(["commit", "-qm", "first"]);
	git(["remote", "add", "origin", remote]);
	git(["push", "-qu", "origin", "main"]);
	git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);

	writeFileSync(join(bin, "archon"), `#!/bin/sh\ncat "$ARCHON_FIXTURE"\n`);
	execFileSync("chmod", ["+x", join(bin, "archon")]);
	writeFileSync(
		join(bin, "gh"),
		`#!/bin/sh\nhead=""\nprev=""\nfor arg in "$@"; do\n  if [ "$prev" = "--head" ]; then head="$arg"; fi\n  prev="$arg"\ndone\nGH_HEAD="$head" node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.env.GH_FIXTURE,"utf8"));const list=m[process.env.GH_HEAD]||[];process.stdout.write(JSON.stringify(list.map(p=>({number:p.number,state:p.state,baseRefName:p.base,url:p.url||("")}))))'\n`,
	);
	execFileSync("chmod", ["+x", join(bin, "gh")]);
	writeFileSync(prFixture, JSON.stringify({}));

	const prs = (map: Record<string, Array<Pr>>) => {
		writeFileSync(prFixture, JSON.stringify(map));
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
		const folder = join(dir, branch.replaceAll("/", "-"));
		git(["worktree", "add", "-q", "-b", branch, folder]);
		return folder;
	};

	const worktreesCommand = join(root, "bin", "worktrees");
	const row = (folder: string): Row => {
		const result = spawnSync(worktreesCommand, ["--json", "--all"], {
			cwd: main,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: home,
				PATH: `${bin}:${process.env.PATH ?? ""}`,
				ARCHON_FIXTURE: fixture,
				GH_FIXTURE: prFixture,
				GH_HEAD: "",
			},
		});
		assert.equal(result.status, 0, result.stderr);
		const parsed: unknown = JSON.parse(result.stdout);
		if (!isRowList(parsed)) {
			throw new Error("the report did not print a row list");
		}
		const found = parsed.find((each) => each.path === realpathSync(folder));
		assert.ok(found, `the report has a row for ${folder}`);
		return found;
	};

	return { dir, main, git, worktree, runs, prs, row };
}

/** Squashes a worktree branch into the target, the way bin/land's squash landing does. */
function squashInto(mac: Mac, target: string, branch: string): void {
	mac.git(["checkout", "-q", target]);
	mac.git(["merge", "-q", "--squash", branch]);
	mac.git(["commit", "-qm", `squash ${branch} into ${target}`]);
	mac.git(["push", "-q", "origin", target]);
	mac.git(["checkout", "-q", "main"]);
}
