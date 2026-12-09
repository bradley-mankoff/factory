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
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { logOf, makeMac, squashProfile } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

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
		return pi.parseFrontmatter as (text: string) => { frontmatter: Record<string, string> };
	} catch (packageError) {
		const installed = join(
			process.env.HOME ?? "",
			".local", "share", "factory", "pi", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "index.js",
		);

		if (!existsSync(installed)) {
			throw packageError;
		}

		// SAFETY: the fallback is the Factory's own installed pi, installed from the pinned
		// package, whose parseFrontmatter has this shape; a missing or reshaped reader makes
		// the caller's read throw rather than pass.
		const pi = (await import(pathToFileURL(installed).href)) as { parseFrontmatter: (text: string) => { frontmatter: Record<string, string> } };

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
 * with through the real herdr (fac-v8yg).
 */
function startEnv(home: string, bin: string, capture: string, herdrLog: string): NodeJS.ProcessEnv {
	const base: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(base)) {
		if (key.startsWith("HERDR_")) {delete base[key];}
	}

	return { ...base, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}`, CAPTURE: capture, HERDR_LOG: herdrLog };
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
	const home = mkdtempSync(join(tmpdir(), "factory-no-archon-"));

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
	const root = mkdtempSync(join(tmpdir(), "factory-pm-start-"));
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"\${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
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
	const root = mkdtempSync(join(tmpdir(), "factory-pm-start-empty-"));
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"\${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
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
	const root = mkdtempSync(join(tmpdir(), "factory-pm-start-missing-"));
	const home = join(root, "home");
	const repo = join(root, "repo");
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(repo, { recursive: true });
	mkdirSync(bin, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);
	const pi = join(bin, "pi");
	writeFileSync(pi, "#!/bin/sh\nprintf '%s|%s' \"$PWD\" \"\${PI_CODING_AGENT_DIR-<unset>}\" > \"$CAPTURE\"\nexit 0\n");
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
