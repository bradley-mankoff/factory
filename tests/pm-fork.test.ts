/**
 * A fork wrapped under projects/forks gets a full Project Manager, and same-named
 * folders get distinct pane names (fac-zvt.3). The seam for the rule is bin/pm-pane:
 * run it with a folder and read the name it prints. The seam for the proof is
 * project-manager/start, run with stand-ins for pi and herdr on PATH, and
 * scripts/install.sh, run against a temporary Mac: the tests read back the pane name,
 * the Notice file, the chains file and the .env the fork was set up with.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { makeMac } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const pmPane = path.join(repoRoot, "bin", "pm-pane");

/** The pane name bin/pm-pane prints for a folder, read back as the command prints it. */
const paneName = (folder: string): string =>
	execFileSync(pmPane, [folder], { encoding: "utf8" }).trim();

/** A projects tree with no collisions: one top-level repo and one lonely fork. */
function makeProjects() {
	const root = scratchDir("factory-pm-fork-");
	const projects = path.join(root, "Projects");
	const top = path.join(projects, "myrepo");
	const lonely = path.join(projects, "forks", "solo", "lonely");
	fs.mkdirSync(top, { recursive: true });
	fs.mkdirSync(lonely, { recursive: true });

	return { root, projects, top, lonely };
}

void test("pm-pane gives pm-<folder> for a folder with no same-named project, as today", () => {
	const { root, top, lonely } = makeProjects();

	try {
		assert.equal(paneName(top), "pm-myrepo");
		assert.equal(paneName(lonely), "pm-lonely");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

void test("a fork colliding with a top-level project carries its owner, and the top keeps pm-<repo>", () => {
	const { root, projects } = makeProjects();
	const fork = path.join(projects, "forks", "acme", "widget");
	fs.mkdirSync(fork, { recursive: true });

	try {
		assert.equal(paneName(fork), "pm-widget", "no top-level widget yet, so the fork keeps its plain name");
		const top = path.join(projects, "widget");
		fs.mkdirSync(top, { recursive: true });
		assert.equal(paneName(top), "pm-widget", "the own project at the top keeps pm-<repo>");
		assert.equal(paneName(fork), "pm-acme-widget", "the fork carries its owner once the name is shared");
		assert.notEqual(paneName(fork), paneName(top), "the two Managers share no pane");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

void test("two forks of one name under different owners get different names", () => {
	const { root, projects } = makeProjects();
	const first = path.join(projects, "forks", "acme", "widget");
	const second = path.join(projects, "forks", "beta", "widget");
	fs.mkdirSync(first, { recursive: true });
	fs.mkdirSync(second, { recursive: true });

	try {
		assert.equal(paneName(first), "pm-acme-widget");
		assert.equal(paneName(second), "pm-beta-widget");
		assert.notEqual(paneName(first), paneName(second));
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

void test("every pane name stays within herdr's characters and 32 characters", () => {
	const { root, projects } = makeProjects();
	const weird = path.join(projects, "My.Project Name");
	const upper = path.join(projects, "forks", "Acme", "WIDGET");
	fs.mkdirSync(weird, { recursive: true });
	fs.mkdirSync(upper, { recursive: true });

	try {
		const names = [
			paneName(weird),
			paneName(path.join(projects, "forks", "solo", "lonely")),
			paneName(`/Users/me/Developer/${"a".repeat(40)}`),
		];

		for (const name of names) {
			assert.match(name, /^pm-[a-z0-9_-]{1,29}$/, `${name} fits herdr's pane names`);
			assert.ok(name.length <= 32, `${name} fits herdr's 32 characters`);
		}

		assert.equal(paneName(weird), "pm-my-project-name");
		assert.equal(paneName(upper), "pm-widget", "a lonely fork keeps pm-<repo>, lowercased");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

void test("two colliding folders never shorten to the same name", () => {
	const { root, projects } = makeProjects();
	const repo = "w".repeat(28);
	const top = path.join(projects, repo);
	const first = path.join(projects, "forks", "acme", repo);
	const second = path.join(projects, "forks", "beta", repo);
	fs.mkdirSync(top, { recursive: true });
	fs.mkdirSync(first, { recursive: true });
	fs.mkdirSync(second, { recursive: true });

	try {
		const topName = paneName(top);
		const firstName = paneName(first);
		const secondName = paneName(second);

		for (const name of [topName, firstName, secondName]) {
			assert.match(name, /^pm-[a-z0-9_-]{1,29}$/, `${name} fits herdr's pane names`);
			assert.ok(name.length <= 32, `${name} fits herdr's 32 characters`);
		}

		assert.notEqual(firstName, topName, "the fork differs from the top-level project it shares a name with");
		assert.notEqual(firstName, secondName, "the two forks differ from each other");
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

/** A launcher harness for a fork nested at projects/forks/<owner>/<repo>: a home with a
 * Profile, a git repo at the fork's path, and stand-ins for pi and herdr on PATH. The
 * stand-ins write down what the launcher asked them to do. */
function makeForkHarness() {
	const root = scratchDir("factory-pm-fork-start-");
	const home = path.join(root, "home");
	const bin = path.join(root, "bin");
	const projects = path.join(root, "Projects");
	const fork = path.join(projects, "forks", "acme", "widget");
	const herdrLog = path.join(root, "herdr.log");
	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(fork, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", fork]);
	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		[
			"PM_MODEL=test-provider/chosen-model",
			"LIBRARY=$HOME/.local/share/factory/archon/workflows",
			"ARCHON_HOME=$HOME/.local/share/factory/archon",
		].join("\n") + "\n",
	);
	const pi = path.join(bin, "pi");
	fs.writeFileSync(
		pi,
		`#!/bin/sh
{
	printf 'cwd=%s\\n' "$PWD"
	printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
	printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
	printf 'env.PI_CHAINS_FILE=%s\\n' "\${PI_CHAINS_FILE-<unset>}"
} > "$CAPTURE"
exit 0
`,
	);
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
exit 0
`,
	);
	fs.chmodSync(pi, 0o755);
	fs.chmodSync(herdr, 0o755);

	const baseEnv: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(baseEnv)) {
		if (key.startsWith("HERDR_")) {delete baseEnv[key];}
	}
	// A Run an EM started carries the Epic it leads, and start would take this test's
	// Project Manager for that EM: the test reads a Project Manager start, so the
	// inherited Epic goes, as tests/pm.test.ts clears it.
	delete baseEnv.FACTORY_EM_EPIC;

	// A Run started by an Epic Manager carries FACTORY_EM_EPIC and FACTORY_PM_BRANCH in
	// its shell, and start reads both: inherited here, they would make this Project
	// Manager start an Epic Manager start (fac-hotw).
	delete baseEnv.FACTORY_EM_EPIC;
	delete baseEnv.FACTORY_PM_BRANCH;

	return { root, home, bin, fork, herdrLog, baseEnv };
}

void test("project-manager/start inside a nested fork starts in the fork with the pane name bin/pm-pane gives", () => {
	// A fork that shares its name with a top-level project, so the rule carries the owner.
	const h = makeForkHarness();

	try {
		const top = path.join(path.dirname(path.dirname(path.dirname(h.fork))), "widget");
		fs.mkdirSync(top, { recursive: true });
		const expected = paneName(h.fork);
		assert.equal(expected, "pm-acme-widget");
		const capture = path.join(h.root, "capture");
		const result = spawnSync(path.join(repoRoot, "project-manager", "start"), [], {
			cwd: h.fork,
			encoding: "utf8",
			env: {
				...h.baseEnv,
				HOME: h.home,
				PATH: `${h.bin}:${process.env.PATH}`,
				HERDR_LOG: h.herdrLog,
				HERDR_ENV: "1",
				HERDR_PANE_ID: "w1:p1",
				PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
				CAPTURE: capture,
			},
		});
		assert.equal(result.status, 0, result.stderr);
		const launch: Record<string, string> = {};

		for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
			if (line.startsWith("cwd=")) {launch.cwd = line.slice("cwd=".length);}
			if (line.startsWith("env.FACTORY_PM_AGENT=")) {launch.pm = line.slice("env.FACTORY_PM_AGENT=".length);}
			if (line.startsWith("env.FACTORY_NOTICES_FILE=")) {launch.notices = line.slice("env.FACTORY_NOTICES_FILE=".length);}
			if (line.startsWith("env.PI_CHAINS_FILE=")) {launch.chains = line.slice("env.PI_CHAINS_FILE=".length);}
		}

		assert.equal(launch.cwd, fs.realpathSync(h.fork), "the Manager leads the fork's own top folder");
		assert.equal(launch.pm, expected, "the pane is the one bin/pm-pane gives for the fork");
		assert.equal(
			launch.notices,
			path.join(h.home, ".local", "share", "factory", "notices", `${expected}.md`),
			"the Notices extension reads the pane's own Notice file",
		);
		assert.equal(
			launch.chains,
			path.join(repoRoot, "pm-agent", "chains", `${expected}.json`),
			"the pane's own chains file follows the pane",
		);
		assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", `pane rename w1:p1 ${expected}`], "herdr is asked first, then renames the pane to the fork's name");
	} finally {
		fs.rmSync(h.root, { recursive: true, force: true });
	}
});

void test("scripts/install.sh given a nested fork writes its .archon/.env with the pane name bin/pm-pane gives", () => {
	// The full installation seam on a temporary Mac: the projects list names a top-level
	// project and two same-named forks, and the test reads back each .env.
	const mac = makeMac();

	try {
		const projects = path.join(mac.home, "Projects");
		const top = path.join(projects, "widget");
		const first = path.join(projects, "forks", "acme", "widget");
		const second = path.join(projects, "forks", "beta", "widget");

		for (const repo of [top, first, second]) {
			fs.mkdirSync(path.join(repo, ".beads"), { recursive: true });
			execFileSync("git", ["init", "-q", repo]);
			fs.mkdirSync(path.join(repo, ".archon"), { recursive: true });
			fs.writeFileSync(path.join(repo, ".archon", ".env"), "FACTORY_CHECK=true\n");
		}

		fs.writeFileSync(path.join(mac.home, ".config", "factory", "projects"), `${top}\n${first}\n${second}\n`);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const readPane = (repo: string): string => {
			const env = fs.readFileSync(path.join(repo, ".archon", ".env"), "utf8");
			const hit = env.split("\n").find((line) => line.startsWith("FACTORY_PM_AGENT="));
			assert.ok(hit, `${repo} names its pane`);

			return hit.slice("FACTORY_PM_AGENT=".length);
		};

		assert.equal(readPane(top), "pm-widget", "the own project at the top keeps pm-<repo>");
		assert.equal(readPane(first), paneName(first), "the fork's .env names the pane bin/pm-pane gives it");
		assert.equal(readPane(second), paneName(second), "the second fork's .env names its own pane");
		assert.equal(readPane(first), "pm-acme-widget");
		assert.equal(readPane(second), "pm-beta-widget");
		assert.notEqual(readPane(first), readPane(second));
	} finally {
		fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
	}
});
