/**
 * `factory live` (fac-as77.159.1, fac-as77.159.2): how far a landed Epic or Bead has
 * travelled on this Mac, and for the Factory's own work on the other Mac GM_PEER names.
 * The seam is the factory command, run in scratch repos with a bare origin, a develop and a
 * main branch and tags, against a temporary HOME holding the version record this Mac has
 * installed, and a stand-in ssh for the other Mac holding its own version record. The Epic
 * is found at each stop of its journey: only on its Epic's branch, on develop, on main, in a
 * release newer than the one installed, and installed. `--json` gives the same facts one by
 * one. Most cases need no Beads database, because a landing is found by the title its commit
 * gives it; the ones that follow a Bead to its Epic keep a real bd. Nothing here looks inside
 * bin/factory.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

type Result = { status: number | null; stdout: string; stderr: string };

type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** Whether a parsed JSON value is an object of named facts. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a parsed JSON value is a list of objects of named facts. */
function isRecordList(value: unknown): value is Array<Record<string, JsonValue>> {
	return Array.isArray(value) && value.every(isRecord);
}

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();

/** Runs git in a repo, failing the test with git's own words when it refuses. */
const git = (repo: string, ...args: Array<string>): string => {
	const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
	assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** Runs bd in a repo, failing the test with bd's own words when it refuses. */
const bd = (repo: string, ...args: Array<string>): string => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** One commit on a branch of a scratch repo, pushed to its origin, as a landing would be. */
const commit = (repoFolder: string, branch: string, message: string, options: { date?: string; tag?: string } = {}): string => {
	const exists = spawnSync("git", ["-C", repoFolder, "rev-parse", "-q", "--verify", `refs/heads/${branch}`], { encoding: "utf8" });
	git(repoFolder, "checkout", "-q", ...(exists.status === 0 ? [branch] : ["-b", branch]));
	const env = options.date ? { GIT_AUTHOR_DATE: options.date, GIT_COMMITTER_DATE: options.date } : {};

	const done = spawnSync("git", ["-C", repoFolder, "commit", "-q", "--allow-empty", "-m", message], {
		encoding: "utf8",
		env: { ...process.env, ...env },
	});

	assert.equal(done.status, 0, `git commit ${message}: ${done.stderr}`);
	const sha = git(repoFolder, "rev-parse", "HEAD");
	git(repoFolder, "push", "-q", "origin", branch);

	if (options.tag) {
		git(repoFolder, "tag", options.tag, sha);
		git(repoFolder, "push", "-q", "origin", `refs/tags/${options.tag}`);
	}

	return sha;
};

type Harness = {
	home: string;
	peerBin: string;
	setPeer: (peer: string) => void;
	setPeerVersion: (version: string) => void;
	answeringPeerSsh: () => string;
	sleepingPeerSsh: () => string;
	refusingPeerSsh: () => string;
	nonTextPeerSsh: () => string;
	setVersion: (version: string) => void;
	repo: (name: string, options?: { beads?: boolean }) => string;
	epic: (repo: string, branch: string) => string;
	child: (repo: string, epic: string) => string;
	bead: (repo: string) => string;
	run: (cwd: string, args: Array<string>, env?: Record<string, string>) => Result;
	liveJson: (cwd: string, id: string, env?: Record<string, string>) => Record<string, JsonValue>;
	listJson: (cwd: string, env?: Record<string, string>) => Record<string, JsonValue>;
	setProjects: (repos: Array<string>) => void;
};

/** One temporary Mac: a HOME for the version record and the project list, and scratch repos. */
const makeHarness = (): Harness => {
	const dir = scratchDir("factory-live-");
	const home = join(dir, "home");
	const peerHome = join(dir, "peer-home");
	const peerBin = join(dir, "peer-bin");
	const peerSshLog = join(dir, "peer-ssh.log");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), "");
	mkdirSync(peerHome, { recursive: true });
	mkdirSync(peerBin, { recursive: true });

	const installPeerSsh = (body: string): string => {
		const script = join(peerBin, "ssh");
		writeFileSync(script, body);
		chmodSync(script, 0o755);

		return peerSshLog;
	};

	const logged = `printf '%s\\n' "$*" >> "${peerSshLog}"\n`;

	const repo = (name: string, options: { beads?: boolean } = {}): string => {
		const folder = join(dir, name);
		mkdirSync(folder, { recursive: true });
		git(folder, "init", "-q", "-b", "main");
		git(folder, "config", "user.name", "Factory Test");
		git(folder, "config", "user.email", "factory-test@example.com");

		if (options.beads) {
			bd(folder, "init", "--role", "maintainer", "--quiet");
		}

		git(folder, "commit", "-q", "--allow-empty", "-m", "first commit");
		const bare = join(dir, `${name}-origin.git`);
		spawnSync("git", ["init", "-q", "--bare", "-b", "main", bare], { encoding: "utf8" });
		git(folder, "remote", "add", "origin", bare);
		git(folder, "push", "-q", "origin", "main");

		return folder;
	};

	const run = (cwd: string, args: Array<string>, extraEnv: Record<string, string> = {}): Result => {
		const result = spawnSync(factoryCommand, args, { cwd, encoding: "utf8", env: { ...process.env, HOME: home, ...extraEnv } });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	return {
		home,
		peerBin,
		setPeer: (peer: string) => {
			writeFileSync(join(home, ".config", "factory", "profile"), `GM_PEER=${peer}\n`);
		},
		setPeerVersion: (version: string) => {
			mkdirSync(join(peerHome, ".local", "share", "factory"), { recursive: true });
			writeFileSync(join(peerHome, ".local", "share", "factory", "version.json"), JSON.stringify({ version, source: "test" }));
		},
		answeringPeerSsh: () =>
			installPeerSsh(
				`#!/bin/sh\n${logged}while [ "$#" -gt 0 ]; do\n  case "$1" in\n    -o) shift 2 ;;\n    -*) shift ;;\n    *) break ;;\n  esac\ndone\nshift\nHOME="${peerHome}"\nexport HOME\neval "$*"\n`,
			),
		sleepingPeerSsh: () => installPeerSsh(`#!/bin/sh\n${logged}exec sleep 30\n`),
		refusingPeerSsh: () => installPeerSsh(`#!/bin/sh\n${logged}exit 255\n`),
		nonTextPeerSsh: () => installPeerSsh(`#!/bin/sh\n${logged}printf '\\377\\376\\n'\n`),
		setVersion: (version: string) => {
			mkdirSync(join(home, ".local", "share", "factory"), { recursive: true });
			writeFileSync(join(home, ".local", "share", "factory", "version.json"), JSON.stringify({ version, source: "test" }));
		},
		repo,
		epic: (repoFolder: string, branch: string) =>
			bd(repoFolder, "create", "--silent", "--type", "epic", "--title", "Live epic", "--labels", `epic-branch:${branch}`),
		child: (repoFolder: string, epic: string) =>
			bd(repoFolder, "create", "--silent", "--type", "task", "--title", "Child bead", "--parent", epic),
		bead: (repoFolder: string) => bd(repoFolder, "create", "--silent", "--type", "task", "--title", "Lone bead"),
		run,
		liveJson: (cwd: string, id: string, env?: Record<string, string>) => {
			const result = run(cwd, ["live", "--json", id], env);
			assert.equal(result.status, 0, result.stderr);
			const parsed: unknown = JSON.parse(result.stdout);
			assert.ok(isRecord(parsed), "live --json prints one object of facts");

			return parsed;
		},
		listJson: (cwd: string, env?: Record<string, string>) => {
			const result = run(cwd, ["live", "--json"], env);
			assert.equal(result.status, 0, result.stderr);
			const parsed: unknown = JSON.parse(result.stdout);
			assert.ok(isRecord(parsed), "live --json with no id prints one object of facts");

			return parsed;
		},
		setProjects: (repos: Array<string>) => {
			writeFileSync(join(home, ".config", "factory", "projects"), repos.map((repoFolder) => `${repoFolder}\n`).join(""));
		},
	};
};

/** Cuts a branch where a repo stands and pushes it, such as the develop branch a project lands on. */
const addBranch = (folder: string, branch: string): void => {
	git(folder, "branch", branch);
	git(folder, "push", "-q", "origin", branch);
};

/** A stand-in ssh that refuses every connection, logging what it was asked with. */
const refusingSsh = (folder: string) => {
	mkdirSync(folder, { recursive: true });
	const script = join(folder, "ssh");
	const log = join(folder, "ssh-args.log");
	writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\nexit 255\n`);
	chmodSync(script, 0o755);

	return { script, log };
};

/** A Factory repo with an Epic branch and a develop branch, its Epic named by a real Bead. */
const factoryWithEpic = (harness: Harness) => {
	const folder = harness.repo("factory", { beads: true });
	const epic = harness.epic(folder, "epic-work");
	commit(folder, "epic-work", "work on the Epic branch");
	git(folder, "checkout", "-q", "main");
	addBranch(folder, "develop");

	return { folder, epic };
};

/** A Factory repo with an Epic branch and a develop branch, its Epic named by its commits alone. */
const factoryWithGitEpic = (harness: Harness, epic = "fac-live1") => {
	const folder = harness.repo("factory");
	commit(folder, "epic-work", `Epic ${epic}: work on the Epic branch`);
	git(folder, "checkout", "-q", "main");
	addBranch(folder, "develop");

	return { folder, epic };
};

/** Tags a repo's first commit 0.1.0, the release installed before any landing below. */
const tagFirstRelease = (folder: string): void => {
	git(folder, "tag", "0.1.0", git(folder, "rev-list", "--max-parents=0", "main"));
	git(folder, "push", "-q", "origin", "refs/tags/0.1.0");
};

/** Moves develop onto main in a repo, the way a promotion joins the two. */
const promote = (folder: string): void => {
	git(folder, "checkout", "-q", "main");
	git(folder, "merge", "-q", "--no-ff", "develop", "-m", "promote develop");
	git(folder, "push", "-q", "origin", "main");
};

void test("an Epic found only on its Epic's branch says no landing was found and the branch still stands", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithEpic(harness);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`No landing was found for ${epic}`));
	assert.match(result.stdout, /its Epic branch epic-work still stands/);
	assert.doesNotMatch(result.stdout, /has not landed/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual(
		[facts.stage, facts.branch, facts.on_main, facts.landing_commit, facts.first_release, facts.installed],
		["no-landing-found", "epic-work", null, null, null, null],
	);
});

void test("an Epic on develop and not on main is found on develop", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	tagFirstRelease(folder);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on develop, not yet on main/);
	assert.match(result.stdout, /not installed on this Mac/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.stage, facts.on_landing_branch, facts.on_main, facts.first_release, facts.installed], [
		"landing-branch",
		true,
		false,
		null,
		false,
	]);
});

void test("an Epic on main with no release holding it is found on main", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	tagFirstRelease(folder);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main/);
	assert.match(result.stdout, /no release holds it/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.stage, facts.on_main, facts.first_release, facts.installed], ["main", true, null, false]);
});

void test("an Epic in a release newer than the one installed is named with its release", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	git(folder, "tag", "0.2.0", landing);
	git(folder, "push", "-q", "origin", "refs/tags/0.2.0");
	tagFirstRelease(folder);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /first in release 0\.2\.0/);
	assert.match(result.stdout, /not installed on this Mac/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.stage, facts.first_release, facts.installed, facts.installed_version], ["main", "0.2.0", false, "0.1.0"]);
});

void test("an Epic held by the installed release is installed", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	git(folder, "tag", "0.2.0", landing);
	git(folder, "push", "-q", "origin", "refs/tags/0.2.0");
	harness.setVersion("0.2.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main, first in release 0\.2\.0 and is installed on this Mac/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.first_release, facts.installed, facts.installed_version], ["0.2.0", true, "0.2.0"]);
});

void test("a Bead inside a landed Epic gets that Epic's answer", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithEpic(harness);
	const child = harness.child(folder, epic);
	commit(folder, "epic-work", `Bead ${child}, landed by Archon Run test`);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion("0.1.0");

	const facts = harness.liveJson(folder, child);
	assert.deepEqual([facts.id, facts.epic, facts.kind, facts.stage], [child, epic, "epic", "landing-branch"]);
	assert.match(String(facts.sentence), new RegExp(`${child} travels with its Epic ${epic}`));
});

void test("a Bead landed by itself gets its own answer", () => {
	const harness = makeHarness();
	const folder = harness.repo("factory", { beads: true });
	const bead = harness.bead(folder);
	addBranch(folder, "develop");
	commit(folder, "main", `Bead ${bead}, landed by Archon Run test`);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", bead]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main/);

	const facts = harness.liveJson(folder, bead);
	assert.deepEqual([facts.epic, facts.kind, facts.stage, facts.on_main], [null, "bead", "main", true]);
});

void test("a Bead with a landing of its own on main gets its own answer although an Epic stands above it", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithEpic(harness);
	const child = harness.child(folder, epic);
	const landing = commit(folder, "main", `Bead ${child}, landed by Archon Run test`);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", child]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main/);
	assert.doesNotMatch(result.stdout, /travels with its Epic/);

	const facts = harness.liveJson(folder, child);
	assert.deepEqual([facts.id, facts.epic, facts.kind, facts.stage, facts.landing_commit, facts.on_main], [
		child,
		null,
		"bead",
		"main",
		landing,
		true,
	]);
});

void test("an Epic no commit names whose branch still stands wholly inside main claims nothing past no landing found", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithEpic(harness);
	git(folder, "checkout", "-q", "main");
	git(folder, "merge", "-q", "--no-ff", "epic-work", "-m", "work landed by hand");
	git(folder, "push", "-q", "origin", "main");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`No landing was found for ${epic}`));
	assert.match(result.stdout, /its Epic branch epic-work still stands/);
	assert.doesNotMatch(result.stdout, /has not landed|is on main/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.stage, facts.branch, facts.landing_commit], ["no-landing-found", "epic-work", null]);
});

void test("an id that is the beginning of another is not mistaken for it", () => {
	const harness = makeHarness();
	const folder = harness.repo("factory");
	addBranch(folder, "develop");
	commit(folder, "develop", "Epic fac-live159: Live epic, landed by factory land");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", "fac-live15"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /No landing was found for fac-live15/);

	const facts = harness.liveJson(folder, "fac-live15");
	assert.deepEqual([facts.stage, facts.landing_commit], ["no-landing-found", null]);
});

void test("a shortened id that bd accepts gets the full id's answer", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithEpic(harness);
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion("0.1.0");
	const shortened = epic.slice(epic.lastIndexOf("-") + 1);
	assert.notEqual(shortened, epic);

	const result = harness.run(folder, ["live", shortened]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`^${epic} is on develop`));
	assert.doesNotMatch(result.stdout, /No landing was found/);

	const facts = harness.liveJson(folder, shortened);
	assert.deepEqual([facts.id, facts.epic, facts.stage, facts.landing_commit], [epic, epic, "landing-branch", landing]);
});

void test("an Epic landed twice with a release between them is judged by the second landing", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const first = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`, { date: daysAgo(10) });
	git(folder, "tag", "0.1.0", first);
	git(folder, "push", "-q", "origin", "refs/tags/0.1.0");
	const second = commit(folder, "develop", `Epic ${epic}: Live epic again, landed by factory land`, { date: daysAgo(2) });
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /not installed on this Mac/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.landing_commit, facts.installed], [second, false]);
});

void test("a clone at commit record that holds the landing says installed", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	harness.setVersion(`clone at commit ${landing}`);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.installed, facts.installed_version], [true, `clone at commit ${landing}`]);
	assert.match(String(facts.sentence), /installed on this Mac/);
});

void test("a develop at commit record before the landing says not installed", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const before = git(folder, "rev-parse", "main");
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	harness.setVersion(`develop at commit ${before}`);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.installed], [false]);
});

void test("a record naming a commit the repo does not have says unknown, never no", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion(`clone at commit ${"f".repeat(40)}`);

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /whether this Mac has it installed is unknown/);
	assert.doesNotMatch(result.stdout, /not installed on this Mac/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.installed], ["unknown"]);
});

void test("a project with no tags names no release and claims nothing past its branches", () => {
	const harness = makeHarness();
	const folder = harness.repo("otherproj");
	commit(folder, "epic-work", "Epic fac-other1: work on the Epic branch");
	git(folder, "checkout", "-q", "main");
	addBranch(folder, "develop");
	commit(folder, "develop", "Epic fac-other1: Live epic, landed by factory land");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", "fac-other1"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on develop, not yet on main/);
	assert.doesNotMatch(result.stdout, /release|installed/);

	const facts = harness.liveJson(folder, "fac-other1");
	assert.deepEqual([facts.first_release, facts.installed, facts.project], [null, null, "otherproj"]);
});

void test("a project with no tags on main ends at main and mentions no release", () => {
	const harness = makeHarness();
	const folder = harness.repo("otherproj");
	commit(folder, "main", "Epic fac-notagsmain1: Live epic, landed by factory land");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", "fac-notagsmain1"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /fac-notagsmain1 is on main\./);
	assert.doesNotMatch(result.stdout, /release|installed/);

	const facts = harness.liveJson(folder, "fac-notagsmain1");
	assert.deepEqual([facts.stage, facts.first_release, facts.installed], ["main", null, null]);
});

void test("a project with no develop answers from main alone", () => {
	const harness = makeHarness();
	const folder = harness.repo("otherproj");
	commit(folder, "main", "Epic fac-nodev1: Live epic, landed by factory land");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", "fac-nodev1"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main/);
	assert.doesNotMatch(result.stdout, /develop/);

	const facts = harness.liveJson(folder, "fac-nodev1");
	assert.deepEqual([facts.landing_branch, facts.stage], ["main", "main"]);
});

void test("an id no commit names says no landing was found and guesses nothing from a closed Bead", () => {
	const harness = makeHarness();
	const folder = harness.repo("factory", { beads: true });
	const bead = harness.bead(folder);
	bd(folder, "close", bead, "--reason", "landed by hand");
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", bead]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, new RegExp(`No landing was found for ${bead}`));

	const facts = harness.liveJson(folder, bead);
	assert.deepEqual([facts.stage, facts.landing_commit, facts.on_main], ["no-landing-found", null, null]);
});

void test("an empty id is refused", () => {
	const harness = makeHarness();
	const folder = harness.repo("factory");

	const result = harness.run(folder, ["live", ""]);
	assert.notEqual(result.status, 0);
	assert.match(`${result.stdout}\n${result.stderr}`, /bead or epic id/);
});

void test("a folder that holds no project is refused", () => {
	const harness = makeHarness();
	const nowhere = join(harness.home, "nowhere");
	mkdirSync(nowhere, { recursive: true });

	const result = harness.run(nowhere, ["live", "fac-live1"]);
	assert.notEqual(result.status, 0);
	assert.match(`${result.stdout}\n${result.stderr}`, /not a project|no project/);
});

void test("with no id the list holds what waits, oldest first, and leaves out what is done or too old", () => {
	const harness = makeHarness();
	const factory = harness.repo("factory");
	const other = harness.repo("otherproj");
	const fork = harness.repo("forkproj");
	// The project holding the newest waiting work is listed first, so project order alone
	// would print newest first: only the oldest-first sorting gives the expected order.
	harness.setProjects([other, fork, factory]);

	addBranch(factory, "develop");

	// The Factory Epic that is installed: landed before the installed release, which holds it.
	const installedLanding = commit(factory, "develop", "Epic fac-inst1: Installed epic, landed by factory land", {
		date: daysAgo(15),
	});

	git(factory, "tag", "0.2.0", installedLanding);
	git(factory, "push", "-q", "origin", "refs/tags/0.2.0");
	harness.setVersion("0.2.0");

	// The Factory Epics that wait: landed on develop ten and seven days ago, past the
	// installed release, so both are older than the other project's five-day wait and come
	// before it once the list is sorted oldest first across every project.
	commit(factory, "develop", "Epic fac-wait1: Waiting epic, landed by factory land", { date: daysAgo(10) });
	commit(factory, "develop", "Epic fac-wait2: Second waiting epic, landed by factory land", { date: daysAgo(7) });

	// In the other project the Epic on main is done there, the one older than a month is left
	// out by its age, and the one on develop and not on main, five days old, waits.
	addBranch(other, "develop");
	commit(other, "develop", "Epic fac-otherdone1: Done epic, landed by factory land", { date: daysAgo(8) });
	promote(other);
	git(other, "checkout", "-q", "develop");
	commit(other, "develop", "Epic fac-otherold1: Old epic, landed by factory land", { date: daysAgo(40) });
	commit(other, "develop", "Epic fac-otherwait1: Other epic, landed by factory land", { date: daysAgo(5) });

	// A project that lands on its own version branch, with no develop branch, has nothing
	// in the list: its waiting-looking Epic, six days old and not on main, is left out.
	mkdirSync(join(fork, ".archon"), { recursive: true });
	writeFileSync(join(fork, ".archon", ".env"), "FACTORY_LANDING_BRANCH=release-1\n");
	addBranch(fork, "release-1");
	commit(fork, "release-1", "Epic fac-forkwait1: Fork epic, landed by factory land", { date: daysAgo(6) });

	const result = harness.run(factory, ["live"]);
	assert.equal(result.status, 0, result.stderr);
	const waitingIndex = result.stdout.indexOf("fac-wait1");
	const secondIndex = result.stdout.indexOf("fac-wait2");
	const otherIndex = result.stdout.indexOf("fac-otherwait1");
	assert.ok(waitingIndex >= 0 && secondIndex > waitingIndex && otherIndex > secondIndex, `oldest first:\n${result.stdout}`);
	assert.match(result.stdout, /waited 10 days/);
	assert.match(result.stdout, /waited 7 days/);
	assert.match(result.stdout, /waited 5 days/);
	assert.equal(result.stdout.includes("fac-inst1"), false, "the installed Epic is left out");
	assert.equal(result.stdout.includes("fac-otherdone1"), false, "the Epic on main in another project is left out");
	assert.equal(result.stdout.includes("fac-otherold1"), false, "the Epic older than a month is left out");
	assert.equal(result.stdout.includes("fac-forkwait1"), false, "work in a project landing on another branch is left out");

	const listed = harness.listJson(factory);
	assert.deepEqual(listed.origin_unreadable, []);
	const items = listed.waiting;
	assert.ok(isRecordList(items), "the waiting work is a list of objects of facts");
	assert.deepEqual(
		items.map((item) => item.id),
		["fac-wait1", "fac-wait2", "fac-otherwait1"],
	);
	assert.deepEqual(
		items.map((item) => item.waited),
		["10 days", "7 days", "5 days"],
	);
	assert.deepEqual(
		items.map((item) => [item.project, item.installed, item.on_main]),
		[
			["factory", false, false],
			["factory", false, false],
			["otherproj", null, false],
		],
	);
});

void test("with origin out of reach the answer still comes and says it rests on what this Mac already had", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion("0.1.0");
	harness.setProjects([folder]);
	git(folder, "remote", "set-url", "origin", join(harness.home, "no-such-origin.git"));

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on develop, not yet on main/);
	assert.match(result.stdout, /rests on what this Mac already had/);

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.stage, facts.origin_read], ["landing-branch", false]);

	const listed = harness.run(folder, ["live"]);
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /already had/);
	const listedFacts = harness.listJson(folder);
	assert.deepEqual(listedFacts.origin_unreadable, ["factory"]);
	const items = listedFacts.waiting;
	assert.ok(isRecordList(items), "the waiting work is a list of objects of facts");
	assert.deepEqual(
		items.map((item) => [item.id, item.origin_read]),
		[[epic, false]],
	);
});

void test("--json for the list tells an empty list from an unread origin when nothing waits", () => {
	const harness = makeHarness();
	const folder = harness.repo("otherproj");
	commit(folder, "main", "Epic fac-done1: Done epic, landed by factory land");
	harness.setProjects([folder]);
	git(folder, "remote", "set-url", "origin", join(harness.home, "no-such-origin.git"));

	const result = harness.run(folder, ["live"]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /origin could not be read for: otherproj/);

	const listed = harness.listJson(folder);
	assert.deepEqual(listed.waiting, []);
	assert.deepEqual(listed.origin_unreadable, ["otherproj"]);
});

void test("an ssh origin is asked with prompts off", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion("0.1.0");
	git(folder, "remote", "set-url", "origin", "git@example.invalid:repo.git");

	const ssh = refusingSsh(join(harness.home, "bin"));

	const result = harness.run(folder, ["live", epic], {
		PATH: `${join(harness.home, "bin")}:${process.env.PATH}`,
		GIT_SSH_COMMAND: "ssh",
	});

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /rests on what this Mac already had/);
	const asked = readFileSync(ssh.log, "utf8");
	assert.match(asked, /BatchMode=yes/, "ssh is asked in batch mode, so it can never prompt");
	assert.doesNotMatch(asked, /StrictHostKeyChecking=no/, "an unknown host is not trusted for the person");
});

void test("an ssh origin is asked through the repo's own ssh command, with prompts off and no host trusted", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	harness.setVersion("0.1.0");
	git(folder, "remote", "set-url", "origin", "git@example.invalid:repo.git");

	const ssh = refusingSsh(join(harness.home, "repo-ssh-bin"));
	git(folder, "config", "core.sshCommand", ssh.script);

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /rests on what this Mac already had/);
	const asked = readFileSync(ssh.log, "utf8");
	assert.match(asked, /BatchMode=yes/, "the repo's ssh is asked in batch mode, so it can never prompt");
	assert.doesNotMatch(asked, /StrictHostKeyChecking=no/, "an unknown host is not trusted for the person");
});

void test("a tag that moved on origin is not reported as unread and stays where it was here", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const first = git(folder, "rev-list", "--max-parents=0", "main");
	git(folder, "tag", "latest", first);
	git(folder, "push", "-q", "origin", "refs/tags/latest");
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	git(folder, "tag", "-f", "latest", landing);
	git(folder, "push", "-q", "-f", "origin", "refs/tags/latest");
	git(folder, "tag", "-f", "latest", first);
	harness.setVersion("0.1.0");

	const result = harness.run(folder, ["live", epic]);
	assert.equal(result.status, 0, result.stderr);
	assert.doesNotMatch(result.stdout, /rests on what this Mac already had/);
	assert.equal(git(folder, "rev-parse", "latest"), first, "a tag held here keeps its place when reading origin");

	const facts = harness.liveJson(folder, epic);
	assert.deepEqual([facts.origin_read], [true]);
});

/** How many calls a stand-in peer ssh logged, one line for each call. */
const peerSshCalls = (log: string): number =>
	existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;

/** A Factory repo whose Epic landed on main in release 0.2.0, with 0.1.0 on its first commit. */
const factoryReleasedEpic = (harness: Harness, epic = "fac-peer1") => {
	const { folder } = factoryWithGitEpic(harness, epic);
	tagFirstRelease(folder);
	const landing = commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	git(folder, "tag", "0.2.0", landing);
	git(folder, "push", "-q", "origin", "refs/tags/0.2.0");

	return { folder, epic, landing };
};

/** The PATH that puts a harness's stand-in peer ssh first, replying as the peer Mac would. */
const peerEnv = (harness: Harness) => ({ PATH: `${harness.peerBin}:${process.env.PATH}` });

void test("a peer whose release holds the Epic gives on the other Mac", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.2.0");
	const log = harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on the other Mac/);
	assert.doesNotMatch(result.stdout, /not on the other Mac/);
	assert.equal(peerSshCalls(log), 1, "ssh is called once to read the other Mac's version record");

	const parsed = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([parsed.peer_installed, parsed.peer_version, parsed.peer_answered], [true, "0.2.0", true]);
	assert.match(String(parsed.peer_read_at), /Z$/, "the time the other Mac's version was read is given");
});

void test("a peer whose release is older gives not on the other Mac", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is not on the other Mac/);

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version], [false, "0.1.0"]);
});

void test("a peer whose record names the landing commit gives on the other Mac", () => {
	const harness = makeHarness();
	const { folder, epic, landing } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion(`clone at commit ${landing}`);
	harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on the other Mac/);
	assert.doesNotMatch(result.stdout, /not on the other Mac/);

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version], [true, `clone at commit ${landing}`]);
});

void test("a peer whose record names a commit before the landing gives not on the other Mac", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	const before = git(folder, "rev-parse", "main");
	commit(folder, "develop", `Epic ${epic}: Live epic, landed by factory land`);
	promote(folder);
	harness.setVersion(`clone at commit ${before}`);
	harness.setPeer("peer-mac");
	harness.setPeerVersion(`develop at commit ${before}`);
	harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is not on the other Mac/);

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version], [false, `develop at commit ${before}`]);
});

void test("a peer whose record names a commit this repo does not have gives unknown on the other Mac", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	const version = "clone at commit 1234567890123456789012345678901234567890";
	harness.setPeerVersion(version);
	harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /whether it is on the other Mac is unknown/);
	assert.doesNotMatch(result.stdout, /not on the other Mac/);
	assert.doesNotMatch(result.stdout, /; it is on the other Mac/);
	assert.ok(result.stdout.includes(version), "the sentence names the other Mac's version");

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_answered], ["unknown", version, true]);
	assert.match(String(facts.peer_read_at), /Z$/, "the time the other Mac's version was read is given");
});

void test("with no peer set ssh is not called and no other Mac is named", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	const log = harness.refusingPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /installed on this Mac/);
	assert.doesNotMatch(result.stdout, /other Mac/);
	assert.equal(peerSshCalls(log), 0, "ssh is not called where no peer is set");

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_read_at, facts.peer_answered], [null, null, null, null]);
});

void test("for a project other than the Factory ssh is not called and no other Mac is named", () => {
	const harness = makeHarness();
	const folder = harness.repo("otherproj");
	commit(folder, "main", "Epic fac-peerother1: Live epic, landed by factory land");
	harness.setVersion("0.1.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	const log = harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", "fac-peerother1"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /is on main/);
	assert.doesNotMatch(result.stdout, /other Mac/);
	assert.equal(peerSshCalls(log), 0, "ssh is not called for a project other than the Factory");

	const facts = harness.liveJson(folder, "fac-peerother1", peerEnv(harness));
	assert.deepEqual([facts.project, facts.peer_installed, facts.peer_version, facts.peer_read_at], ["otherproj", null, null, null]);
});

void test("a peer that does not answer in time gives unknown alone and ends within ten seconds where origin answers", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.sleepingPeerSsh();

	const started = Date.now();
	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	const elapsed = Date.now() - started;
	assert.ok(elapsed < 10_000, `the command ended within ten seconds where origin answers (took ${elapsed}ms)`);
	assert.match(String(facts.sentence), /whether it is on the other Mac is unknown/);
	assert.doesNotMatch(String(facts.sentence), /last known version/);
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_read_at, facts.peer_answered], ["unknown", null, null, false]);
});

void test("the other Mac is asked in batch mode, within five seconds, refusing unknown hosts", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setPeer("peer-mac");
	const log = harness.refusingPeerSsh();

	harness.liveJson(folder, epic, peerEnv(harness));

	const asked = readFileSync(log, "utf8");
	assert.match(asked, /BatchMode=yes/, "ssh is asked in batch mode, so it can never prompt");
	assert.match(asked, /ConnectTimeout=5/, "ssh is asked with a five-second connect limit");
	assert.match(asked, /peer-mac/, "ssh is asked to the other Mac GM_PEER names");
	assert.match(asked, /StrictHostKeyChecking=yes/, "ssh is asked to refuse unknown hosts outright, whatever the ssh config says of new hosts");
});

void test("a peer that does not answer in time gives unknown with its last known version and when it was read", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	harness.answeringPeerSsh();
	const known = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([known.peer_version, known.peer_answered], ["0.1.0", true]);

	harness.sleepingPeerSsh();
	const started = Date.now();
	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	const elapsed = Date.now() - started;
	assert.ok(elapsed < 10_000, `the command ended within ten seconds where origin answers (took ${elapsed}ms)`);
	assert.match(String(facts.sentence), /whether it is on the other Mac is unknown/);
	assert.ok(String(facts.sentence).includes("0.1.0"), "the sentence names the last known version");
	assert.ok(String(facts.sentence).includes(String(known.peer_read_at)), "the sentence names when it was read");
	assert.doesNotMatch(String(facts.sentence), /; it is (not )?on the other Mac/);
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_read_at, facts.peer_answered], [
		"unknown",
		"0.1.0",
		known.peer_read_at,
		false,
	]);
});

void test("a peer whose answer is not text gives unknown", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.nonTextPeerSsh();

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.match(String(facts.sentence), /whether it is on the other Mac is unknown/);
	assert.doesNotMatch(String(facts.sentence), /last known version|never answered/);
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_read_at, facts.peer_answered], ["unknown", null, null, false]);
});

void test("a peer that does not answer in time ends within fifteen seconds where origin does not answer either", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryReleasedEpic(harness);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.sleepingPeerSsh();
	git(folder, "remote", "set-url", "origin", "git@example.invalid:repo.git");
	const originSsh = join(harness.home, "origin-ssh");
	writeFileSync(originSsh, "#!/bin/sh\nexec sleep 11\n");
	chmodSync(originSsh, 0o755);

	const started = Date.now();
	const facts = harness.liveJson(folder, epic, { ...peerEnv(harness), GIT_SSH_COMMAND: originSsh });
	const elapsed = Date.now() - started;
	assert.ok(elapsed < 15_000, `the command ended within fifteen seconds where origin does not answer either (took ${elapsed}ms)`);
	assert.deepEqual([facts.origin_read, facts.peer_installed, facts.peer_version, facts.peer_answered], [false, "unknown", null, false]);
});

void test("with no id an Epic installed here and not on the other Mac is listed waiting for that Mac, ssh called once", () => {
	const harness = makeHarness();
	const factory = harness.repo("factory");
	addBranch(factory, "develop");
	harness.setProjects([factory]);
	tagFirstRelease(factory);
	const installedLanding = commit(factory, "develop", "Epic fac-inst1: Installed epic, landed by factory land", { date: daysAgo(3) });
	git(factory, "tag", "0.2.0", installedLanding);
	git(factory, "push", "-q", "origin", "refs/tags/0.2.0");
	harness.setVersion("0.2.0");
	commit(factory, "develop", "Epic fac-wait1: Waiting epic, landed by factory land", { date: daysAgo(2) });
	commit(factory, "develop", "Epic fac-wait2: Second waiting epic, landed by factory land", { date: daysAgo(1) });
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	const log = harness.answeringPeerSsh();

	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	const installedLine = result.stdout.split("\n").find((line) => line.includes("fac-inst1"));
	assert.ok(installedLine, `the installed Epic is listed:\n${result.stdout}`);
	assert.match(installedLine, /installed on this Mac/);
	assert.match(installedLine, /not on the other Mac/);
	assert.doesNotMatch(installedLine, /not installed on this Mac/);
	assert.equal(peerSshCalls(log), 1, "ssh is called once for a list of several");

	const listed = harness.listJson(factory, peerEnv(harness));
	const items = listed.waiting;
	assert.ok(isRecordList(items), "the waiting work is a list of objects of facts");
	assert.deepEqual(items.map((item) => item.id), ["fac-inst1", "fac-wait1", "fac-wait2"]);
	assert.deepEqual(items.map((item) => [item.peer_installed, item.peer_version, item.peer_answered]), [
		[false, "0.1.0", true],
		[false, "0.1.0", true],
		[false, "0.1.0", true],
	]);
	assert.ok(isRecord(listed.other_mac), "the list gives the other Mac's reading");
	assert.deepEqual([listed.other_mac.answered, listed.other_mac.version], [true, "0.1.0"]);
	assert.match(String(listed.other_mac.read_at), /Z$/, "the time the other Mac's version was read is given");
});

void test("with no id and the other Mac never yet reached the list says so once", () => {
	const harness = makeHarness();
	const factory = harness.repo("factory");
	addBranch(factory, "develop");
	harness.setProjects([factory]);
	const installedLanding = commit(factory, "develop", "Epic fac-inst1: Installed epic, landed by factory land", { date: daysAgo(2) });
	git(factory, "tag", "0.2.0", installedLanding);
	git(factory, "push", "-q", "origin", "refs/tags/0.2.0");
	harness.setVersion("0.2.0");
	commit(factory, "develop", "Epic fac-wait1: Waiting epic, landed by factory land", { date: daysAgo(1) });
	harness.setPeer("peer-mac");
	const log = harness.refusingPeerSsh();

	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.includes("fac-inst1"), false, "the installed Epic is not named for the unknown other Mac");
	assert.match(result.stdout, /fac-wait1/);
	assert.equal(result.stdout.split("other Mac is unknown").length - 1, 1, "the list says once that the other Mac is unknown");
	assert.match(result.stdout, /no version read from it is known/, "the list says that no version read from the other Mac is known");
	assert.doesNotMatch(result.stdout, /never answered/, "the list does not claim the other Mac never answered");
	assert.equal(peerSshCalls(log), 1, "ssh is called once for the list");

	const listed = harness.listJson(factory, peerEnv(harness));
	assert.ok(isRecord(listed.other_mac), "the list gives the other Mac's reading");
	assert.deepEqual([listed.other_mac.answered, listed.other_mac.version, listed.other_mac.read_at], [false, null, null]);
	const items = listed.waiting;
	assert.ok(isRecordList(items), "the waiting work is a list of objects of facts");
	assert.deepEqual(items.map((item) => [item.id, item.peer_installed, item.peer_version]), [["fac-wait1", "unknown", null]]);
});

void test("with no id a Mac that cannot be asked is judged by its last known version and said to be so", () => {
	const harness = makeHarness();
	const factory = harness.repo("factory");
	addBranch(factory, "develop");
	harness.setProjects([factory]);
	const firstLanding = commit(factory, "develop", "Epic fac-cached1: First epic, landed by factory land", { date: daysAgo(3) });
	git(factory, "tag", "0.1.0", firstLanding);
	git(factory, "push", "-q", "origin", "refs/tags/0.1.0");
	const secondLanding = commit(factory, "develop", "Epic fac-cached2: Second epic, landed by factory land", { date: daysAgo(2) });
	git(factory, "tag", "0.2.0", secondLanding);
	git(factory, "push", "-q", "origin", "refs/tags/0.2.0");
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	harness.answeringPeerSsh();
	const known = harness.listJson(factory, peerEnv(harness));
	assert.ok(isRecord(known.other_mac), "the list gives the other Mac's reading");

	harness.refusingPeerSsh();
	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.includes("fac-cached1"), false, "the Epic the last known version holds is not listed");
	const waitingLine = result.stdout.split("\n").find((line) => line.includes("fac-cached2"));
	assert.ok(waitingLine, `the Epic the last known version does not hold is listed:\n${result.stdout}`);
	assert.match(waitingLine, /not on the other Mac/);
	assert.match(waitingLine, /judged by its last known version 0\.1\.0/, "the line says it is judged by the last known version");

	const listed = harness.listJson(factory, peerEnv(harness));
	const items = listed.waiting;
	assert.ok(isRecordList(items), "the waiting work is a list of objects of facts");
	assert.deepEqual(items.map((item) => [item.id, item.peer_installed, item.peer_version, item.peer_read_at, item.peer_answered]), [
		["fac-cached2", false, "0.1.0", known.other_mac.read_at, false],
	]);
});

void test("with no id a peer whose version names no commit this repo has closes the list saying it cannot be judged", () => {
	const harness = makeHarness();
	const { folder: factory } = factoryReleasedEpic(harness, "fac-unmatched1");
	harness.setProjects([factory]);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	const version = "clone at commit 1234567890123456789012345678901234567890";
	harness.setPeerVersion(version);
	harness.answeringPeerSsh();

	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /nothing that landed in the last month is waiting/);
	assert.equal(result.stdout.includes("fac-unmatched1"), false, "the Epic is not named for a Mac that cannot be judged");
	assert.match(result.stdout, /cannot be judged/);
	assert.equal(result.stdout.split("cannot be judged").length - 1, 1, "the list says once that what the other Mac has cannot be judged");
	assert.match(result.stdout, /names no commit this repo has/, "the closing line says why it cannot be judged");
	assert.ok(result.stdout.includes(version), "the closing line names the other Mac's version");

	const listed = harness.listJson(factory, peerEnv(harness));
	assert.deepEqual(listed.waiting, []);
	assert.ok(isRecord(listed.other_mac), "the list gives the other Mac's reading");
	assert.deepEqual([listed.other_mac.answered, listed.other_mac.version], [true, version]);
	assert.match(String(listed.other_mac.read_at), /Z$/, "the time the other Mac's version was read is given");
});

void test("with no id a Mac asleep whose last known version holds everything closes the list saying it was judged by that version", () => {
	const harness = makeHarness();
	const { folder: factory } = factoryReleasedEpic(harness, "fac-asleep1");
	harness.setProjects([factory]);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.2.0");
	harness.answeringPeerSsh();
	const known = harness.listJson(factory, peerEnv(harness));
	assert.ok(isRecord(known.other_mac), "the list gives the other Mac's reading");

	harness.refusingPeerSsh();
	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.includes("fac-asleep1"), false, "the Epic the last known version holds is not listed");
	assert.match(result.stdout, /nothing that landed in the last month is waiting/);
	assert.match(result.stdout, /did not answer just now/, "the closing line says the other Mac did not answer just now");
	assert.equal(result.stdout.split("did not answer just now").length - 1, 1, "the list says once that the other Mac did not answer just now");
	assert.ok(
		result.stdout.includes(`judged by its last known version 0.2.0, read at ${String(known.other_mac.read_at)}`),
		"the closing line names the last known version and when it was read",
	);

	const listed = harness.listJson(factory, peerEnv(harness));
	assert.deepEqual(listed.waiting, []);
	assert.ok(isRecord(listed.other_mac), "the list gives the other Mac's reading");
	assert.deepEqual([listed.other_mac.answered, listed.other_mac.version, listed.other_mac.read_at], [
		false,
		"0.2.0",
		known.other_mac.read_at,
	]);
});

void test("with no id a Mac asleep whose last known version names no commit this repo has closes the list saying it cannot be judged", () => {
	const harness = makeHarness();
	const { folder: factory } = factoryReleasedEpic(harness, "fac-asleepunknown1");
	harness.setProjects([factory]);
	harness.setVersion("0.2.0");
	harness.setPeer("peer-mac");
	const version = "clone at commit 1234567890123456789012345678901234567890";
	harness.setPeerVersion(version);
	harness.answeringPeerSsh();
	const known = harness.listJson(factory, peerEnv(harness));
	assert.ok(isRecord(known.other_mac), "the list gives the other Mac's reading");

	harness.refusingPeerSsh();
	const result = harness.run(factory, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.includes("fac-asleepunknown1"), false, "the Epic is not named for a Mac that cannot be judged");
	assert.match(result.stdout, /did not answer just now/, "the closing line says the other Mac did not answer just now");
	assert.match(result.stdout, /cannot be judged/);
	assert.equal(result.stdout.split("cannot be judged").length - 1, 1, "the list says once that what the other Mac has cannot be judged");
	assert.match(result.stdout, /names no commit this repo has/, "the closing line says why it cannot be judged");
	assert.ok(result.stdout.includes(version), "the closing line names the last known version");
	assert.ok(result.stdout.includes(String(known.other_mac.read_at)), "the closing line names when the last known version was read");
});

void test("an Epic with no landing found names no other Mac", () => {
	const harness = makeHarness();
	const { folder, epic } = factoryWithGitEpic(harness);
	harness.setVersion("0.1.0");
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	harness.answeringPeerSsh();

	const result = harness.run(folder, ["live", epic], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /No landing was found/);
	assert.doesNotMatch(result.stdout, /other Mac/);

	const facts = harness.liveJson(folder, epic, peerEnv(harness));
	assert.deepEqual([facts.peer_installed, facts.peer_version, facts.peer_read_at], [null, null, null]);
});

void test("with no id and no Factory project listed ssh is not called and no other Mac is named", () => {
	const harness = makeHarness();
	const other = harness.repo("otherproj");
	addBranch(other, "develop");
	commit(other, "develop", "Epic fac-otherwait1: Other epic, landed by factory land", { date: daysAgo(1) });
	harness.setProjects([other]);
	harness.setPeer("peer-mac");
	harness.setPeerVersion("0.1.0");
	const log = harness.answeringPeerSsh();

	const result = harness.run(other, ["live"], peerEnv(harness));
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /fac-otherwait1/);
	assert.doesNotMatch(result.stdout, /other Mac/);
	assert.equal(peerSshCalls(log), 0, "ssh is not called where the Factory is not listed");

	const listed = harness.listJson(other, peerEnv(harness));
	assert.equal(listed.other_mac, null);
});
