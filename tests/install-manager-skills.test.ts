/**
 * The Managers' archon-cli skill and the Mac's own skills (fac-w58): the Managers load
 * Archon's own archon-cli skill, taken from the pinned Archon into their own pi folder so
 * it always matches the installed version and adds no lines to the Factory, and a Mac's
 * own Factory skills from the folder its Profile names. The seam is installation:
 * scripts/install.sh runs on a temporary HOME with stand-ins at the system's edges, and
 * the test reads back the files install leaves on that Mac. One test loads
 * install_manager_archon_skill alone to check its loud stop with no Archon;
 * the rest run install whole.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { logOf, makeMac, squashProfile } from "./fixtures/install-mac.ts";
import { MANAGER_LAUNCH_ENV, stripManagerLaunchEnv } from "./fixtures/manager-launch-env.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");

/** A guard that checks a loaded pi module carries the frontmatter reader the test calls. */
function isFrontmatterReader(value: unknown): value is { parseFrontmatter: (text: string) => { frontmatter: Record<string, string> } } {
	return typeof value === "object" && value !== null && "parseFrontmatter" in value && typeof value.parseFrontmatter === "function";
}

/**
 * pi's own frontmatter reader, loaded the way pi loads it. A clone with its dev
 * dependencies installed resolves the package pin in package.json; a fresh worktree or
 * clone without node_modules falls back to the Factory's own installed pi, whose reader
 * is the one the Managers' skills load with. With neither, the package error stands, so
 * the test fails loudly rather than passing with no reader behind it.
 */
const piParseFrontmatter = async (): Promise<(text: string) => { frontmatter: Record<string, string> }> => {
	try {
		const pi = await import("@earendil-works/pi-coding-agent");

		// SAFETY: pi's reader returns each frontmatter value as unknown; the test reads only
		// "name", which pi writes as the skill's string name, so narrowing the record to
		// string values is proved by the equality the caller asserts on it.
		return pi.parseFrontmatter;
	} catch (packageError) {
		const installed = join(
			process.env.HOME ?? "",
			".local", "share", "factory", "pi", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js",
		);

		if (!existsSync(installed)) {
			throw packageError;
		}

		// The fallback is the Factory's own installed pi, installed from the pinned package,
		// so its reader has the shape above; one missing or reshaped fails the test here
		// rather than passing with no reader behind it.
		const pi: unknown = await import(pathToFileURL(installed).href);

		if (!isFrontmatterReader(pi)) {
			throw new Error("the installed pi carries no frontmatter reader", { cause: packageError });
		}

		return pi.parseFrontmatter;
	}
};

/** The Managers' pi folder, which pi reads skills from when a Project Manager starts. */
const managerPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pm-agent");

/** The Run pi folder, which no Manager-only skill may reach. */
const runPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pi-agent");

/** The installed archon-cli skill as a Manager loads it. */
const installedSkill = (home: string): string => join(managerPiFolder(home), "skills", "archon-cli", "SKILL.md");

/** A logging herdr stand-in first on PATH, the way tests/pm.test.ts stands in for herdr. */
function standInHerdr(bin: string): void {
	writeFileSync(join(bin, "herdr"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$HERDR_LOG"\nexit 0\n`);
	chmodSync(join(bin, "herdr"), 0o755);
}

/**
 * The child environment for running project-manager/start: no inherited HERDR_ variables
 * and the stand-in herdr first on PATH. A Run started from a Project Manager's pane inherits
 * that pane's HERDR_PANE_ID, which start would otherwise rename the live Manager's pane
 * with through the real herdr (fac-v8yg). The Archon home is a scratch one inside the
 * test's temporary HOME, and the Manager launch variables are cleared: a shell in a live
 * Epic Manager or Epic Owner pane exports the live ARCHON_HOME with its FACTORY_EM_EPIC
 * or FACTORY_EO_EPIC and its FACTORY_PM_BRANCH, and start would take the throwaway repo
 * for that Epic and register it in the live Archon through bin/archon-register
 * (fac-as77.41.1). A test that means
 * to start an Epic Manager names those variables itself, over this environment, exactly
 * as project-manager/em names them in its pane.
 */
function startEnv(home: string, bin: string, capture: string, herdrLog: string): NodeJS.ProcessEnv {
	const base: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(base)) {
		if (key.startsWith("HERDR_")) {delete base[key];}
	}

	stripManagerLaunchEnv(base);
	delete base.FACTORY_NOTICES_FILE;
	// A Run's shell names its Run, where start refuses the default herdr server (fac-as77.54).
	delete base.ARTIFACTS_DIR;
	delete base.WORKFLOW_ID;

	return {
		...base,
		HOME: home,
		PATH: `${bin}:${process.env.PATH ?? ""}`,
		CAPTURE: capture,
		HERDR_LOG: herdrLog,
		ARCHON_HOME: join(home, ".local", "share", "factory", "archon"),
	};
}

void test("the installed archon-cli still parses with pi's own frontmatter reader", async () => {
	// The gate stamp once went before the frontmatter block, so pi's parseFrontmatter
	// found no frontmatter and the skill loaded with no name (fac-2oty). The seam is
	// installation: install runs whole on a temporary Mac and the test reads back the
	// installed SKILL.md through pi's own parseFrontmatter, the same reader pi loads
	// skills with. This catches a stamp that breaks loading; it misses what the skill
	// teaches at Run time, which live Runs prove.
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const text = readFileSync(installedSkill(mac.home), "utf8");
		const parseFrontmatter = await piParseFrontmatter();
		const { frontmatter } = parseFrontmatter(text);
		assert.equal(frontmatter["name"], "archon-cli", "pi's own parseFrontmatter finds the skill name");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the installed archon-cli carries the Factory gate stamp after the frontmatter", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const text = readFileSync(installedSkill(mac.home), "utf8");
		const stampStart = text.indexOf("> <!-- FACTORY-START");
		const stampEnd = text.indexOf("FACTORY-END -->");
		assert.ok(stampStart !== -1 && stampEnd !== -1, "the stamp is marked and closed");
		const stamp = text.slice(stampStart, stampEnd);
		assert.match(stamp, /answered only with `factory answer`/, "a paused gate is answered only with factory answer");
		assert.match(stamp, /never with `archon approve`, `respond` or `answer`/, "never with the archon gate verbs");
		assert.match(
			stamp,
			/because only `factory answer` records the Human's words on the Run's Bead/,
			"with one line why",
		);
		assert.ok(text.startsWith("---"), "the file still opens with the frontmatter block");
		assert.ok(stampStart > text.indexOf("\n---"), "the stamp sits after the frontmatter's closing line");
		assert.ok(stampEnd < text.indexOf("# Archon CLI"), "the stamp sits where the wrong verb would be read first");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an Archon upgrade cannot drop the gate stamp", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		assert.equal(mac.install().status, 0);
		// An Archon upgrade replaces the skill with its own unmarked copy.
		writeFileSync(installedSkill(mac.home), "---\nname: archon-cli\n---\n\n# Archon CLI\n");
		assert.equal(mac.install().status, 0);
		const text = readFileSync(installedSkill(mac.home), "utf8");
		assert.match(text, /FACTORY-START/, "the stamp is back after the upgrade");
		assert.equal(text.split("FACTORY-START").length - 1, 1, "the stamp appears exactly once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with no Archon installed, the archon-cli step stops naming Archon", () => {
	// install.sh sources without running any step, so a test can load one function alone.
	const home = scratchDir("factory-no-archon-");

	try {
		const result = spawnSync("sh", ["-c", `. "${repoRoot}/scripts/install.sh"; unset ARCHON_HOME; install_manager_archon_skill`], {
			encoding: "utf8",
			env: { ...process.env, HOME: home },
		});

		assert.notEqual(result.status, 0, "the step does not silently skip the Managers' skill");
		assert.match(result.stderr, /no Archon/, "it names Archon as the missing prerequisite");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("a Mac's own skills from the Profile's folder load in Managers and nowhere else", () => {
	const mac = makeMac({ profile: squashProfile });
	const ownSkills = join(dirname(mac.home), "own-skills");
	const ownSkill = join(ownSkills, "my-skill", "SKILL.md");
	mkdirSync(dirname(ownSkill), { recursive: true });
	writeFileSync(ownSkill, "---\nname: my-skill\n---\n\n# My skill\n");
	writeFileSync(mac.profile, `${squashProfile}PM_SKILLS_DIR=${ownSkills}\n`);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const link = join(managerPiFolder(mac.home), "skills", "my-skill");
		assert.ok(lstatSync(link).isSymbolicLink(), "the Mac's own skill is linked into the Managers' pi folder");
		assert.equal(readlinkSync(link), ownSkill.replace(/\/SKILL\.md$/, ""), "the link points at the Mac's own folder");
		assert.equal(
			existsSync(join(runPiFolder(mac.home), "skills", "my-skill")),
			false,
			"no Run loads the Mac's own skill",
		);
		assert.equal(existsSync(join(mac.home, ".agents", "skills", "my-skill")), false, "the shared skills folder is untouched");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
		rmSync(ownSkills, { recursive: true, force: true });
	}
});

void test("a Profile folder this Mac does not have links nothing and still installs", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: 'PM_SKILLS_DIR="$HOME/own-skills"\n' });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /PM_SKILLS_DIR names .*own-skills, which this Mac does not have/, "install names the folder it did not link");
		assert.ok(existsSync(installedSkill(mac.home)), "the Managers still load archon-cli");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("dropping a Mac's own skill removes its link at the next install", () => {
	const mac = makeMac({ profile: squashProfile });
	const ownSkills = join(mac.home, "own-skills");
	mkdirSync(join(ownSkills, "my-skill"), { recursive: true });
	writeFileSync(join(ownSkills, "my-skill", "SKILL.md"), "---\nname: my-skill\n---\n");
	mkdirSync(join(ownSkills, "kept-skill"), { recursive: true });
	writeFileSync(join(ownSkills, "kept-skill", "SKILL.md"), "---\nname: kept-skill\n---\n");
	writeFileSync(mac.profile, `${squashProfile}PM_SKILLS_DIR="${ownSkills}"\n`);

	try {
		assert.equal(mac.install().status, 0);
		const skills = join(managerPiFolder(mac.home), "skills");
		assert.ok(lstatSync(join(skills, "my-skill")).isSymbolicLink(), "the skill is linked first");
		rmSync(join(ownSkills, "my-skill"), { recursive: true, force: true });
		assert.equal(mac.install().status, 0);
		assert.equal(lstatSync(join(skills, "my-skill"), { throwIfNoEntry: false }), undefined, "the dropped skill's link is gone");
		assert.ok(lstatSync(join(skills, "kept-skill")).isSymbolicLink(), "the kept skill stays linked");
		assert.ok(existsSync(installedSkill(mac.home)), "archon-cli is untouched");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile without the key starts a Manager as before", () => {
	// project-manager/start with a temporary HOME: a git repo, a Profile naming no Mac's
	// own skills, and a stand-in pi on PATH. Start still execs pi in the Managers' pi
	// folder.
	const root = scratchDir("factory-pm-start-");
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
	chmodSync(pi, 0o755);
	writeFileSync(join(home, ".config", "factory", "profile"), "PM_MODEL=test-provider/chosen-model\n");
	const herdrLog = join(root, "herdr.log");
	standInHerdr(bin);

	try {
		const result = spawnSync(join(repoRoot, "project-manager", "start"), [], {
			cwd: repo,
			encoding: "utf8",
			env: startEnv(home, bin, capture, herdrLog),
		});

		assert.equal(result.status, 0, `start still execs pi: ${result.stderr}`);
		assert.equal(readFileSync(capture, "utf8"), `${realpathSync(repo)}|${repoRoot}/pm-agent`, "pi starts in the Managers' pi folder");
		assert.deepEqual(existsSync(herdrLog) ? readFileSync(herdrLog, "utf8").split("\n").filter(Boolean) : [], ["pane list"], "the guard lists panes but no inherited pane id is renamed");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

void test("an empty PM_SKILLS_DIR starts a Manager as before", () => {
	// The same stand-in Mac, with the Profile naming an empty key. Start still execs pi
	// in the Managers' pi folder.
	const root = scratchDir("factory-pm-start-empty-");
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
	chmodSync(pi, 0o755);
	writeFileSync(join(home, ".config", "factory", "profile"), "PM_MODEL=test-provider/chosen-model\nPM_SKILLS_DIR=\n");
	const emptyHerdrLog = join(root, "herdr.log");
	standInHerdr(bin);

	try {
		const result = spawnSync(join(repoRoot, "project-manager", "start"), [], {
			cwd: repo,
			encoding: "utf8",
			env: startEnv(home, bin, capture, emptyHerdrLog),
		});

		assert.equal(result.status, 0, `start still execs pi: ${result.stderr}`);
		assert.equal(readFileSync(capture, "utf8"), `${realpathSync(repo)}|${repoRoot}/pm-agent`, "pi starts in the Managers' pi folder");
		assert.deepEqual(existsSync(emptyHerdrLog) ? readFileSync(emptyHerdrLog, "utf8").split("\n").filter(Boolean) : [], ["pane list"], "the guard lists panes but no inherited pane id is renamed");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

void test("a missing PM_SKILLS_DIR starts a Manager as before", () => {
	// The same stand-in Mac, with the Profile naming a folder this Mac does not have.
	// Start still execs pi in the Managers' pi folder.
	const root = scratchDir("factory-pm-start-missing-");
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
	chmodSync(pi, 0o755);
	writeFileSync(join(home, ".config", "factory", "profile"), `PM_MODEL=test-provider/chosen-model\nPM_SKILLS_DIR=${root}/missing\n`);
	const missingHerdrLog = join(root, "herdr.log");
	standInHerdr(bin);

	try {
		const result = spawnSync(join(repoRoot, "project-manager", "start"), [], {
			cwd: repo,
			encoding: "utf8",
			env: startEnv(home, bin, capture, missingHerdrLog),
		});

		assert.equal(result.status, 0, `start still execs pi: ${result.stderr}`);
		assert.equal(readFileSync(capture, "utf8"), `${realpathSync(repo)}|${repoRoot}/pm-agent`, "pi starts in the Managers' pi folder");
		assert.deepEqual(existsSync(missingHerdrLog) ? readFileSync(missingHerdrLog, "utf8").split("\n").filter(Boolean) : [], ["pane list"], "the guard lists panes but no inherited pane id is renamed");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

/**
 * A throwaway Mac, repo and pair of Archon homes for running project-manager/start:
 * one Archon stand-in under the scratch home startEnv names, and one under a
 * live-like home the calling shell is made to name, each logging to its own file.
 * The pi stand-in records the Archon home and Manager launch variables it was
 * started with, so a test reads the child environment start handed pi.
 */
function managerStartFixture(prefix: string) {
	const root = scratchDir(prefix);
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const liveHome = join(root, "live-home");
	const scratchArchonHome = join(home, ".local", "share", "factory", "archon");
	const liveArchonHome = join(liveHome, ".local", "share", "factory", "archon");
	const scratchLog = join(root, "scratch-archon.log");
	const liveLog = join(root, "live-archon.log");
	const capture = join(root, "capture");
	const herdrLog = join(root, "herdr.log");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(join(liveHome, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(
		pi,
		[
			"#!/bin/sh",
			"{",
			"printf 'archon_home=%s\\n' \"${ARCHON_HOME-<unset>}\"",
			"printf 'em_epic=%s\\n' \"${FACTORY_EM_EPIC-<unset>}\"",
			"printf 'eo_epic=%s\\n' \"${FACTORY_EO_EPIC-<unset>}\"",
			"printf 'pm_branch=%s\\n' \"${FACTORY_PM_BRANCH-<unset>}\"",
			"printf 'notices_file=%s\\n' \"${FACTORY_NOTICES_FILE-<unset>}\"",
			"} > \"$CAPTURE\"",
			"exit 0",
			"",
		].join("\n"),
	);
	chmodSync(pi, 0o755);

	for (const [archonHome, log] of [[scratchArchonHome, scratchLog], [liveArchonHome, liveLog]] as const) {
		mkdirSync(join(archonHome, "bin"), { recursive: true });
		const archon = join(archonHome, "bin", "archon");
		writeFileSync(archon, `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> "${log}"\nexit 0\n`);
		chmodSync(archon, 0o755);
	}

	writeFileSync(join(home, ".config", "factory", "profile"), "PM_MODEL=test-provider/chosen-model\n");
	standInHerdr(bin);

	return { root, home, repo, bin, capture, herdrLog, liveHome, scratchArchonHome, liveArchonHome, scratchLog, liveLog };
}

/** The environment project-manager/start handed its pi stand-in, as key=value lines. */
const readStartCapture = (capture: string) =>
	Object.fromEntries(
		readFileSync(capture, "utf8")
			.split("\n")
			.filter(Boolean)
			.map((line) => {
				const at = line.indexOf("=");

				return [line.slice(0, at), line.slice(at + 1)];
			}),
	);

/**
 * Sets the live-like Archon home and Manager launch variables in this process, so
 * startEnv is handed them exactly as a shell in a live Manager pane hands them to a
 * test run. Returns the restore that puts the saved values back.
 */
function setLiveManagerEnv(fixture: ReturnType<typeof managerStartFixture>): () => void {
	const saved = Object.fromEntries(
		["HOME", "ARCHON_HOME", "FACTORY_NOTICES_FILE", ...MANAGER_LAUNCH_ENV].map((key) => [key, process.env[key]]),
	);

	process.env.HOME = fixture.liveHome;
	process.env.ARCHON_HOME = fixture.liveArchonHome;
	process.env.FACTORY_EM_EPIC = "fac-live-canary";
	process.env.FACTORY_EO_EPIC = "fac-live-canary-owner";
	process.env.FACTORY_PM_BRANCH = "live-canary-branch";
	process.env.FACTORY_NOTICES_FILE = join(fixture.liveHome, "live-notices.md");

	return (): void => {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) {delete process.env[key];}
			else {process.env[key] = value;}
		}
	};
}

/**
 * Runs project-manager/start in the fixture repo with the live-like Manager
 * environment set in this process, restoring it straight after the spawn, and
 * returns the spawn result. Extra variables name what a test means to start its
 * Manager as, over startEnv, exactly as a launcher names them for its pane.
 */
function runManagerStart(fixture: ReturnType<typeof managerStartFixture>, extraEnv: Record<string, string> = {}): ReturnType<typeof spawnSync> {
	const restore = setLiveManagerEnv(fixture);

	try {
		return spawnSync(join(repoRoot, "project-manager", "start"), [], {
			cwd: fixture.repo,
			encoding: "utf8",
			env: { ...startEnv(fixture.home, fixture.bin, fixture.capture, fixture.herdrLog), ...extraEnv },
		});
	} finally {
		restore();
	}
}

void test("a Manager start through startEnv carries no live Archon home or Manager launch variables from the calling shell", () => {
	// The seam is the fixture's child environment and the archon-register call a
	// start makes (fac-as77.41.1): run from a shell naming the live Archon home and
	// an Epic Manager's or Owner's launch variables, start must run as a plain Project Manager
	// against a scratch Archon home, or it registers the throwaway repo in the live
	// Archon. The Profile names no Archon home, so only startEnv can name the scratch
	// one. This fails before the fixture change: the child inherits the canary home
	// and Epic, and the canary Archon stand-in logs the registration.
	const fixture = managerStartFixture("factory-pm-start-isolated-");
	mkdirSync(join(fixture.repo, ".beads"), { recursive: true });
	writeFileSync(join(fixture.liveHome, ".config", "factory", "projects"), "/live/project\n");

	try {
		const result = runManagerStart(fixture);
		assert.equal(result.status, 0, `start still execs pi: ${result.stderr}`);
		const env = readStartCapture(fixture.capture);
		assert.equal(env["archon_home"], fixture.scratchArchonHome, "the child carries the scratch Archon home, never the calling shell's live one");
		assert.equal(env["em_epic"], "<unset>", "no inherited Epic Manager identity reaches the child");
		assert.equal(env["eo_epic"], "<unset>", "no inherited Epic Owner identity reaches the child");
		assert.equal(env["pm_branch"], "<unset>", "no inherited branch reaches the child");
		assert.equal(
			env["notices_file"],
			join(fixture.home, ".local", "share", "factory", "notices", "pm-repo.md"),
			"the Notice file is the scratch pane's, never the inherited live one",
		);
		assert.equal(existsSync(fixture.liveLog), false, "no registration reaches the live-like Archon");
		assert.equal(existsSync(fixture.scratchLog), false, "a Project Manager start registers nothing, so the scratch Archon is not called either");
		assert.equal(
			readFileSync(join(fixture.liveHome, ".config", "factory", "projects"), "utf8"),
			"/live/project\n",
			"no temp path is written into the live-like projects list",
		);
		assert.equal(
			readFileSync(join(fixture.home, ".config", "factory", "projects"), "utf8"),
			`${realpathSync(fixture.repo)}\n`,
			"the temp repo joins only the scratch projects list",
		);
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});

void test("an Epic Manager start through startEnv registers only with the scratch Archon home, never the calling shell's live one", () => {
	// The other half of the same seam (fac-as77.41.1): an Epic the test means to
	// start, named the way project-manager/em names it for its pane, still
	// registers its repo with Archon, but the registration goes to the scratch
	// Archon home startEnv names. This fails before the fixture change: the
	// registration goes to the canary Archon stand-in instead.
	const fixture = managerStartFixture("factory-pm-start-em-isolated-");

	try {
		const result = runManagerStart(fixture, { FACTORY_EM_EPIC: "fac-test-epic" });
		assert.equal(result.status, 0, `start still execs pi: ${result.stderr}`);
		assert.equal(existsSync(fixture.liveLog), false, "no registration reaches the live-like Archon");
		assert.match(
			readFileSync(fixture.scratchLog, "utf8"),
			/workflow run factory-register --no-worktree --no-wait --base-branch main register/,
			"the registration goes only to the scratch Archon home",
		);
		const env = readStartCapture(fixture.capture);
		assert.equal(env["archon_home"], fixture.scratchArchonHome, "the child carries the scratch Archon home, never the calling shell's live one");
		assert.equal(env["em_epic"], "fac-test-epic", "the Epic the test means to start stands, the inherited canary does not");
		assert.equal(env["pm_branch"], "main", "the branch is the repo's own, never the inherited canary branch");
		assert.equal(
			env["notices_file"],
			join(fixture.home, ".local", "share", "factory", "notices", "em-repo-fac-test-epic.md"),
			"the Notice file is the scratch Epic Manager pane's, never the inherited live one",
		);
	} finally {
		rmSync(fixture.root, { recursive: true, force: true });
	}
});

void test("install removes an earlier install's retired skill links and leaves a person's own skills alone", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const shared = join(mac.home, ".agents", "skills");

		for (const name of ["manage-run", "archon", "code-review"]) {
			const installed = join(mac.home, ".local", "share", "factory", "skills", name);
			mkdirSync(installed, { recursive: true });
			symlinkSync(installed, join(shared, name));
		}

		const ownSkill = join(shared, "tdd", "SKILL.md");
		mkdirSync(dirname(ownSkill), { recursive: true });
		writeFileSync(ownSkill, "# the person's own tdd\n");
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const name of ["manage-run", "archon", "code-review"]) {
			assert.equal(lstatSync(join(shared, name), { throwIfNoEntry: false }), undefined, `the retired ${name} link is gone`);
		}

		assert.equal(readFileSync(ownSkill, "utf8"), "# the person's own tdd\n", "the person's own skill is left as it is");
		assert.ok(existsSync(installedSkill(mac.home)), "the Managers still load archon-cli from their own folder");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install loads the tool-result cap in the Managers' pi folder", () => {
	// The cap is generic and loads in a Manager's session like the activity recorder
	// (fac-as77.130.2): a link into the Managers' folder's extensions/, which pi
	// discovers at start, pointing at the installed copy this repo ships.
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const link = join(managerPiFolder(mac.home), "extensions", "tool-result-cap.ts");
		assert.ok(lstatSync(link).isSymbolicLink(), "the cap is linked into the Managers' pi folder");
		assert.equal(
			readlinkSync(link),
			join(mac.home, ".local", "share", "factory", "project-manager", "tool-result-cap.ts"),
			"the link points at the installed tool-result cap",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install takes archon-cli from the pinned Archon into the Managers' pi folder", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(logOf(mac.logs.archon), /skill add .*pm-agent/, "install runs archon skill add into the Managers' folder");
		assert.ok(existsSync(installedSkill(mac.home)), "a Manager loads archon-cli from its own pi folder");
		assert.equal(
			existsSync(join(runPiFolder(mac.home), "skills", "archon-cli", "SKILL.md")),
			false,
			"no Run loads the Managers' skill",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
