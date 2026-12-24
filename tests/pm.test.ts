import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { loadedSkillPaths, writePackage, writeSkill } from "./fixtures/manager-skills.ts";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is the pm command, run with stand-ins for pi and herdr on PATH. The stand-ins
// write down what the launcher asked them to do; the tests read that instead of looking
// inside the launcher.
const repoRoot = path.resolve(import.meta.dirname, "..");

type Launch = {
	cwd: string;
	pid: string;
	args: Array<string>;
	env: Record<string, string>;
};

type Result = {
	status: number | null;
	stdout: string;
	stderr: string;
	capture: string;
};

function readLaunch(capture: string): Launch {
	const launch: Launch = { cwd: "", pid: "", args: [], env: {} };

	for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
		if (line.startsWith("cwd=")) {launch.cwd = line.slice("cwd=".length);}
		else if (line.startsWith("pid=")) {launch.pid = line.slice("pid=".length);}
		else if (line.startsWith("arg=")) {launch.args.push(line.slice("arg=".length));}
		else if (line.startsWith("env.")) {
			const [key, ...rest] = line.slice("env.".length).split("=");
			launch.env[key] = rest.join("=");
		}
	}

	return launch;
}

function makeHarness(options: { shippedSettings?: boolean; profile?: string; worktree?: boolean } = {}) {
	const root = scratchDir("factory-pm-");
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const bin = path.join(root, "bin");
	const herdrLog = path.join(root, "herdr.log");
	const archonLog = path.join(root, "archon.log");
	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	// The harness repo is a Factory project: it carries Beads unless a test removes them, so a
	// start here reads as a project start and the not-a-project section stays out (fac-as77.78).
	fs.mkdirSync(path.join(repo, ".beads"), { recursive: true });
	// A branch for a Project Manager to lead, cut from the repo's main checkout the way
	// Archon cuts a Run's worktree. The main checkout stays on main.
	const worktree = path.join(root, "worktrees", "build-1");

	if (options.worktree) {
		fs.writeFileSync(path.join(repo, "README.md"), "the repo\n");
		execFileSync("git", ["-C", repo, "add", "README.md"]);
		execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "first"]);
		fs.mkdirSync(path.dirname(worktree), { recursive: true });
		execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "build-1", worktree]);
	}

	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		options.profile ??
			(options.shippedSettings
				? fs.readFileSync(path.join(repoRoot, "config", "profile"), "utf8")
				: [
					"# Settings the test chose, not the Factory's defaults.",
					"PM_MODEL=test-provider/chosen-model",
					"LIBRARY=$HOME/.local/share/factory/archon/workflows",
					"ARCHON_HOME=$HOME/.local/share/factory/archon",
					...(options.worktree ? ["WORKSPACE=worktree"] : []),
				].join("\n") + "\n"),
	);
	// Archon's own binary, at the Archon home the Profile names: a stand-in that writes down
	// the folder each call ran in and its arguments.
	const archon = path.join(home, ".local", "share", "factory", "archon", "bin", "archon");
	fs.mkdirSync(path.dirname(archon), { recursive: true });
	fs.writeFileSync(archon, `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> "$ARCHON_LOG"\nexit 0\n`);
	fs.chmodSync(archon, 0o755);

	const pi = path.join(bin, "pi");
	fs.writeFileSync(
		pi,
		`#!/bin/sh
{
	printf 'pid=%s\\n' "$$"
	printf 'cwd=%s\\n' "$PWD"
	printf 'env.PI_CODING_AGENT_DIR=%s\\n' "\${PI_CODING_AGENT_DIR-<unset>}"
	printf 'env.PI_CODING_AGENT_SESSION_DIR=%s\\n' "\${PI_CODING_AGENT_SESSION_DIR-<unset>}"
	printf 'env.PI_CHAINS_FILE=%s\\n' "\${PI_CHAINS_FILE-<unset>}"
	printf 'env.PI_SKIP_VERSION_CHECK=%s\\n' "\${PI_SKIP_VERSION_CHECK-<unset>}"
	printf 'env.LIBRARY=%s\\n' "\${LIBRARY-<unset>}"
	printf 'env.ARCHON_HOME=%s\\n' "\${ARCHON_HOME-<unset>}"
	printf 'env.FACTORY_EM_EPIC=%s\\n' "\${FACTORY_EM_EPIC-<unset>}"
	printf 'env.FACTORY_EO_EPIC=%s\\n' "\${FACTORY_EO_EPIC-<unset>}"
	printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
	printf 'env.WORKSPACE=%s\\n' "\${WORKSPACE-<unset>}"
	printf 'env.FACTORY_PM_BRANCH=%s\\n' "\${FACTORY_PM_BRANCH-<unset>}"
	printf 'env.FACTORY_DEMOS=%s\\n' "\${FACTORY_DEMOS-<unset>}"
	printf 'env.FACTORY_CHECK=%s\\n' "\${FACTORY_CHECK-<unset>}"
	printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
	printf 'env.FACTORY_SPEC_REVIEW=%s\\n' "\${FACTORY_SPEC_REVIEW-<unset>}"
	printf 'env.BEADS_BOARD_PORT=%s\\n' "\${BEADS_BOARD_PORT-<unset>}"
	printf 'env.PI_HERDR_DING_HOLD_COMMAND=%s\\n' "\${PI_HERDR_DING_HOLD_COMMAND-<unset>}"
	for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} > "$CAPTURE"
exit 0
`,
	);
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"pane list")
		[ "\${HERDR_LIST_EXIT:-0}" = 0 ] || exit "\${HERDR_LIST_EXIT:-1}"
		printf '{"result":{"panes":%s}}\n' "\${HERDR_PANES:-[]}"
		;;
esac
exit 0
`,
	);
	// The clock at the edge: start waits three seconds on a duplicate start so its
	// announcement can be read before the pane closes (fac-uf8d.2). The stand-in
	// records the wait in the herdr log instead of taking the time, so the test
	// sees the wait happened without the suite spending three real seconds on it.
	const sleep = path.join(bin, "sleep");
	fs.writeFileSync(sleep, `#!/bin/sh
printf 'sleep %s\\n' "$*" >> "$HERDR_LOG"
exit 0
`);
	fs.chmodSync(pi, 0o755);
	fs.chmodSync(herdr, 0o755);
	fs.chmodSync(sleep, 0o755);

	const baseEnv: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(baseEnv)) {
		if (key.startsWith("HERDR_")) {delete baseEnv[key];}
	}

	// A Run of this repo carries FACTORY_CHECK in its own environment; a test that reads
	// a .env must see the file's value, never one inherited from the Run.
	delete baseEnv.FACTORY_CHECK;
	// A Run's shell may still carry the old workspace key and a branch it leads. Start unsets
	// the key and names the branch itself, so a test reads what start did and never one
	// inherited from the Run that runs it (fac-02k).
	delete baseEnv.WORKSPACE;
	delete baseEnv.FACTORY_PM_BRANCH;
	// A Run an EM started carries the Epic it leads: start would take this test's PM for
	// that EM, so the test reads a Project Manager start and never the Run's Epic (fac-hotw).
	delete baseEnv.FACTORY_EM_EPIC;
	// Likewise a Run an Epic Owner started carries its Epic: start would take this test's
	// Manager for that Owner, so the test reads a start of its own (fac-as77.81.2).
	delete baseEnv.FACTORY_EO_EPIC;
	// A Run's shell names its Run; start and em refuse the default herdr server there, and a
	// test reads the launcher with the stand-in herdr, not the Run that runs it (fac-as77.54).
	delete baseEnv.ARTIFACTS_DIR;
	delete baseEnv.WORKFLOW_ID;
	// The calling shell's live Archon home and Notice file are a Manager's launch
	// settings, not this test's: start exports the Archon home it inherits when the
	// Profile names none and registers an Epic's repo there, so the child carries
	// the scratch home below and no inherited Notice file (fac-as77.41.1).
	delete baseEnv.ARCHON_HOME;
	delete baseEnv.FACTORY_NOTICES_FILE;
	// A Run's shell may carry a hold command of its own; a test reads what start set, and
	// never one inherited from the Run that runs it, unless the test names one itself.
	delete baseEnv.PI_HERDR_DING_HOLD_COMMAND;
	// A Run's shell may carry the resolved Spec review setting; a test reads what start
	// resolved from the stand-in Mac's files, never one inherited from the Run (fac-as77.4).
	delete baseEnv.FACTORY_SPEC_REVIEW;
	delete baseEnv.SPEC_REVIEW;
	let count = 0;

	function childEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
		return {
			...baseEnv,
			HOME: home,
			PATH: `${bin}:${process.env.PATH}`,
			HERDR_LOG: herdrLog,
			ARCHON_LOG: archonLog,
			// The scratch Archon home inside the test's temporary HOME, where the
			// stand-in Archon above sits: a Profile naming another home overwrites
			// it as start reads the Profile, and a Profile naming none leaves this
			// scratch one standing, never the calling shell's live home (fac-as77.41.1).
			ARCHON_HOME: path.join(home, ".local", "share", "factory", "archon"),
			// The launcher must replace this, not pass an inherited one through: a Project
			// Manager runs in the Factory's own pi folder (fac-0r6.1).
			PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
			FACTORY_DEMOS: "/inherited/demos",
			...extraEnv,
		};
	}

	// The three things a test ever varies: the extra environment, the folder and the
	// arguments, named at the call so a test never passes an empty placeholder to reach
	// the one after it.
	type RunOptions = {
		env?: Record<string, string>;
		cwd?: string;
		args?: Array<string>;
	};

	function run(file: string, { env = {}, cwd = repo, args = [] }: RunOptions = {}): Result {
		const capture = path.join(root, `capture-${++count}`);

		const result = spawnSync(file, args, {
			cwd,
			encoding: "utf8",
			env: childEnv({ CAPTURE: capture, ...env }),
		});

		return {
			status: result.status,
			stdout: result.stdout,
			stderr: result.stderr,
			capture,
		};
	}

	return { root, home, repo, worktree, herdrLog, archonLog, childEnv, run, readLaunch };
}

/** The Archon calls a launcher made: the folder each ran in, then its arguments. */
const archonCalls = (log: string): Array<string> => {
	const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim() : "";

	return text === "" ? [] : text.split("\n");
};

/** The check's text: one file, read by the launcher for --status-check and by the
 * extension for the two commands (fac-k10). */
const statusCheckText = (): string =>
	fs.readFileSync(path.join(repoRoot, "project-manager", "status-check.md"), "utf8").trim();

/** The arguments pi is started with under the test's Profile, before any message. The four
 * Manager extensions are not named here: they are linked into the Manager pi folder that
 * PI_CODING_AGENT_DIR names, so pi discovers them there (fac-0r6.1). */
const launcherArgs = [
	"--model",
	"test-provider/chosen-model",
	"--append-system-prompt",
	path.join(repoRoot, "project-manager", "shared.md"),
	"--append-system-prompt",
	path.join(repoRoot, "project-manager", "instructions.md"),
	"--append-system-prompt",
	path.join(repoRoot, "GLOSSARY.md"),
	"--no-skills",
];

/** Every skill a Manager can load, by the name pi loads it under: the Factory's ten and Archon's archon-cli. */
const everyManagerSkill = [
	"archon-cli",
	"codebase-design",
	"gm-council",
	"grilling",
	"record-demo",
	"report-factory-fault",
	"setup",
	"tdd",
	"to-beads",
	"to-spec",
	"wayfinder",
];

/** A scratch Factory folder holding the files pm reads and a Managers' pi folder whose skills/
 * holds every skill a Manager can load, so a start runs from the scratch folder and nothing is
 * written into the real checkout (fac-as77.31.2). */
function scratchFactory(h: ReturnType<typeof makeHarness>): string {
	const factory = path.join(h.root, "factory-copy");

	for (const file of ["GLOSSARY.md", "bin/merge-json", "bin/manager-skills", "bin/herdr-default-guard", "bin/pm-find-manager", "bin/pm-pane", "project-manager/eo.md", "project-manager/instructions.md", "project-manager/not-a-project.md", "project-manager/pm", "project-manager/shared.md", "project-manager/skill-args.sh", "project-manager/start"]) {
		const source = path.join(repoRoot, file);
		const copy = path.join(factory, file);
		fs.mkdirSync(path.dirname(copy), { recursive: true });
		fs.copyFileSync(source, copy);
		fs.chmodSync(copy, fs.statSync(source).mode);
	}

	for (const name of everyManagerSkill) {
		const dir = path.join(factory, "pm-agent", "skills", name);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
	}

	return factory;
}

void test("pm starts the Manager in the Factory's own pi folder, with the role and glossary appended", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.repo));
	assert.deepEqual(launch.args, launcherArgs);
	assert.equal(
		launch.env.PI_CODING_AGENT_DIR,
		path.join(repoRoot, "pm-agent"),
		"a Manager loads the Factory's own folder, never the person's ~/.pi/agent",
	);
	assert.equal(launch.env.PI_SKIP_VERSION_CHECK, "1");
	assert.equal(
		launch.env.LIBRARY,
		path.join(h.home, ".local", "share", "factory", "archon", "workflows"),
	);
});

void test("a Manager start exports the default library and Archon home when the Profile names neither", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { env: { LIBRARY: "", ARCHON_HOME: "" } });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");

	const launch = h.readLaunch(result.capture);

	assert.equal(
		launch.env.LIBRARY,
		path.join(h.home, ".local", "share", "factory", "archon", "workflows"),
		"the library pi is pointed at is the settings list's default, not nothing",
	);
	assert.equal(
		launch.env.ARCHON_HOME,
		path.join(h.home, ".local", "share", "factory", "archon"),
		"Archon's home pi is pointed at is the settings list's default, not nothing",
	);
});

void test("a Manager start leaves a pid record naming its pid in the Managers' folder, for an install to read (fac-as77.68.1)", () => {
	const h = makeHarness();
	// Start names the Managers' folder beside itself, so this test runs a copy of the
	// Factory tree in the harness's scratch folder, the one place its pm-agent folder
	// can stand without other tests' starts writing into the real checkout's.
	const factory = path.join(h.root, "factory");
	const excludedNames = new Set([".git", ".beads", ".code-review-graph", "node_modules", "pm-agent"]);
	fs.cpSync(repoRoot, factory, { recursive: true, filter: (source) => !excludedNames.has(path.basename(source)) });
	fs.mkdirSync(path.join(factory, "pm-agent"), { recursive: true });

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const record = path.join(factory, "pm-agent", "pids", launch.pid);
	assert.equal(
		fs.readFileSync(record, "utf8").trim(),
		launch.pid,
		"the record names the pid pi runs under, the pid the launcher exec'd with",
	);
});

void test("project-manager/start with no arguments starts pi with no first message", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.readLaunch(result.capture).args, launcherArgs, "pi opens idle at its prompt");
});

void test("the check's file asks for the review the Bead describes", () => {
	assert.match(
		statusCheckText(),
		/review the claimed Beads and the Runs that ended, list the project's answered Asks you have not acted on yet/,
		"the words /status-check and --status-check send are the Bead's review",
	);
});

void test("pm --status-check starts pi with the check's text as its first message", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { args: ["--status-check"] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.readLaunch(result.capture).args,
		[...launcherArgs, statusCheckText()],
		"the check's text is pi's last argument and the launcher's own flag is gone",
	);
});

void test("project-manager/start --status-check starts pi with the check's text too", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"), { args: ["--status-check"] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.readLaunch(result.capture).args, [...launcherArgs, statusCheckText()]);
});

void test("a first message given on the command line reaches pi unchanged", () => {
	const h = makeHarness();
	const first = "FactoryClaw: The Human asks you to get to work.";
	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { args: [first] });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(
		h.readLaunch(result.capture).args,
		[...launcherArgs, first],
		"pi sends the Human's own message, and not a second one",
	);
});

void test("a Project Manager loads only its own role's skills from the Managers' pi folder, and pi discovers no others", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.ok(launch.args.includes("--no-skills"), "pi discovers no skill the launcher did not name");
	const skillsFolder = path.join(factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"]
			.map((name) => fs.realpathSync(path.join(skillsFolder, name)))
			.sort(),
		"the Project Manager's skills are grilling, to-spec, to-beads, wayfinder and codebase-design, with report-factory-fault, and no archon-cli, tdd or record-demo",
	);
});

void test("a Project Manager still loads a Mac's own skill and the person's shared skills, and no other role's Factory skill from either folder", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);
	const ownSkill = path.join(factory, "pm-agent", "skills", "my-skill");
	fs.mkdirSync(ownSkill, { recursive: true });
	fs.writeFileSync(path.join(ownSkill, "SKILL.md"), "---\nname: my-skill\n---\n");
	fs.writeFileSync(path.join(factory, "pm-agent", "skills", "LICENSE.txt"), "a plain file, not a skill\n");
	const sharedFolder = path.join(h.home, ".agents", "skills");

	for (const name of ["domain-modeling", "prototype", "plain-voice", "tdd"]) {
		fs.mkdirSync(path.join(sharedFolder, name), { recursive: true });
	}

	fs.writeFileSync(path.join(sharedFolder, "LICENSE-mattpocock-skills.txt"), "a plain file, not a skill\n");

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "my-skill", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(factory, "pm-agent", "skills", name)),
			...["domain-modeling", "plain-voice", "prototype"].map((name) => path.join(sharedFolder, name)),
		].map((skill) => fs.realpathSync(skill)).sort(),
		"a Mac's own skill and the shared skills the planning skills use still load, and the person's own tdd does not",
	);
});

void test("a Project Manager still loads the project's own skills, and passes no plain file as a skill", () => {
	// The review of the first pass (fac-as77.31.2): --no-skills also turned off the
	// project's own skill discovery, so the beads skill bd init writes to
	// .agents/skills in every project stopped loading, and every plain file in a
	// skills folder was passed to pi, which warns that the path is not a markdown
	// file. The launcher names the project's skill folders itself, folders only.
	const h = makeHarness();
	const projectSkill = path.join(h.repo, ".agents", "skills", "beads");
	fs.mkdirSync(projectSkill, { recursive: true });
	fs.writeFileSync(path.join(projectSkill, "SKILL.md"), "---\nname: beads\n---\n");
	fs.writeFileSync(path.join(h.repo, ".agents", "skills", "LICENSE.txt"), "a plain file, not a skill\n");
	const localSkill = path.join(h.repo, ".pi", "skills", "local-skill");
	fs.mkdirSync(localSkill, { recursive: true });
	fs.writeFileSync(path.join(localSkill, "SKILL.md"), "---\nname: local-skill\n---\n");
	fs.writeFileSync(path.join(h.repo, ".pi", "skills", "notes.txt"), "a plain file, not a skill\n");
	const sharedSkill = path.join(h.home, ".agents", "skills", "plain-voice");
	fs.mkdirSync(sharedSkill, { recursive: true });
	fs.writeFileSync(path.join(sharedSkill, "SKILL.md"), "---\nname: plain-voice\n---\n");
	fs.writeFileSync(path.join(h.home, ".agents", "skills", "LICENSE-mattpocock-skills.txt"), "a plain file, not a skill\n");

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[projectSkill, localSkill, sharedSkill].map((skill) => fs.realpathSync(skill)).sort(),
		"the project's beads and local-skill and the shared plain-voice load, and no plain file is passed as a skill",
	);
});

void test("a Project Manager still loads the skills a pi package ships, from a local, an npm and a git package", () => {
	// The review of the first pass (fac-as77.31.2): --no-skills also turned off the
	// skills pi packages ship (pi-plain-voice ships plain-voice that way), so the
	// launcher names each package's skill files itself, the way pi's discovery
	// finds them from the packages the Managers' settings name.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const localRoot = path.join(h.root, "local-pkg");
	const localSkill = writePackage(localRoot, "local-skill");
	const npmSkill = writePackage(path.join(pmAgent, "npm", "node_modules", "npm-pkg"), "npm-skill");
	const gitSkill = writePackage(path.join(pmAgent, "git", "github.com", "acme", "git-pkg"), "git-skill");
	fs.writeFileSync(
		path.join(pmAgent, "settings.json"),
		`${JSON.stringify({ packages: [localRoot, "npm:npm-pkg@1.0.0", "git:github.com/acme/git-pkg@v1"] })}\n`,
	);
	// The working folder's own settings name the same local package: pi reads a
	// package both settings name once, so its skill is named once.
	fs.mkdirSync(path.join(h.repo, ".pi"), { recursive: true });
	fs.writeFileSync(path.join(h.repo, ".pi", "settings.json"), `${JSON.stringify({ packages: [localRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			localSkill,
			npmSkill,
			gitSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"each package's shipped skill loads beside the Project Manager's own role skills, and no other role's skill does",
	);
});

void test("a package named in a form install never writes loads no skill", () => {
	// bin/manager-skills keeps only the package forms install writes: a plain
	// local path, npm:name@version and git:github.com/<owner>/<repo>@<tag>, each
	// a plain string in settings. An https, github: or scp source, an object
	// entry with a skills filter, a malformed npm or git source and a package
	// that is not installed name no skill, even where the package stands in the
	// folder the older parsing would have found it.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	writePackage(path.join(pmAgent, "git", "github.com", "acme", "web-pkg"), "web-skill");
	writePackage(path.join(pmAgent, "git", "github.com", "acme", "shorthand-pkg"), "shorthand-skill");
	writePackage(path.join(pmAgent, "git", "github.com", "acme", "scp-pkg"), "scp-skill");
	const objectRoot = path.join(h.root, "object-pkg");
	writePackage(objectRoot, "object-skill");
	fs.writeFileSync(
		path.join(pmAgent, "settings.json"),
		`${JSON.stringify({
			packages: [
				"https://github.com/acme/web-pkg",
				"github:acme/shorthand-pkg@v1",
				"git@github.com:acme/scp-pkg",
				{ source: objectRoot, autoload: false, skills: ["./skills/object-skill"] },
				"npm:",
				"git:github.com/acme",
				"npm:not-installed@1.0.0",
				path.join(h.root, "no-such-pkg"),
			],
		})}\n`,
	);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"]
			.map((name) => fs.realpathSync(path.join(skillsFolder, name)))
			.sort(),
		"no package skill loads: none of the settings entries is a form install writes, installed or not",
	);
});

void test("a package skill named by a loose file loads, and a ! manifest entry turns nothing off", () => {
	// A package's pi manifest names its skills as plain paths: a folder's skills
	// (including a loose markdown file in the folder itself) and a loose skill
	// file. An entry opening with ! is not a plain path, so it is skipped rather
	// than excluding the skill it names, and a path the package does not hold
	// names nothing.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");
	const pkgRoot = path.join(h.root, "manifest-pkg");

	const oneSkill = path.join(writeSkill(path.join(pkgRoot, "skills", "one"), "one"), "SKILL.md");
	const twoSkill = path.join(writeSkill(path.join(pkgRoot, "skills", "two"), "two"), "SKILL.md");
	const looseInFolder = path.join(pkgRoot, "skills", "loose-in-folder.md");
	fs.writeFileSync(looseInFolder, "---\nname: loose-in-folder\ndescription: a loose package skill\n---\n");
	const looseFile = path.join(pkgRoot, "loose.md");
	fs.writeFileSync(looseFile, "---\nname: loose\ndescription: a loose package skill\n---\n");
	fs.writeFileSync(
		path.join(pkgRoot, "package.json"),
		`${JSON.stringify({ name: "manifest-pkg", pi: { skills: ["./skills", "./loose.md", "!./skills/one", "./missing"] } })}\n`,
	);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			oneSkill,
			twoSkill,
			looseInFolder,
			looseFile,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the folder's skills, its loose file and the named loose file load, and the ! entry excludes none of them",
	);
});

void test("a package naming extensions in its manifest loads no skill from its skills folder, and a package with no pi manifest loads its skills folder", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const extensionsRoot = path.join(h.root, "extensions-pkg");
	writeSkill(path.join(extensionsRoot, "skills", "hidden-skill"), "hidden-skill");
	fs.writeFileSync(
		path.join(extensionsRoot, "package.json"),
		`${JSON.stringify({ name: "extensions-pkg", pi: { extensions: ["./extensions"] } })}\n`,
	);
	const plainRoot = path.join(h.root, "plain-pkg");
	const plainSkill = path.join(writeSkill(path.join(plainRoot, "skills", "plain-skill"), "plain-skill"), "SKILL.md");
	fs.writeFileSync(path.join(plainRoot, "package.json"), `${JSON.stringify({ name: "plain-pkg" })}\n`);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [extensionsRoot, plainRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			plainSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the manifest-less package's skills folder loads, and the extensions-only package's does not",
	);
});

void test("a settings file that cannot be read names no package skills, and the other settings still do", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const pkgRoot = path.join(h.root, "local-pkg");
	const pkgSkill = writePackage(pkgRoot, "local-skill");
	fs.mkdirSync(path.join(h.repo, ".pi"), { recursive: true });
	fs.writeFileSync(path.join(h.repo, ".pi", "settings.json"), "{not json\n");
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			pkgSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the unreadable project settings name nothing, and the Managers' settings still name the package",
	);
});

void test("a settings file whose packages is not a list names no package skills, and the other settings still do", () => {
	// Install writes packages as a list, but the settings file is the person's
	// to edit: a packages value of any other shape names no package there,
	// and the other settings still name theirs.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const pkgRoot = path.join(h.root, "local-pkg");
	const pkgSkill = writePackage(pkgRoot, "local-skill");
	fs.mkdirSync(path.join(h.repo, ".pi"), { recursive: true });
	fs.writeFileSync(path.join(h.repo, ".pi", "settings.json"), `${JSON.stringify({ packages: 42 })}\n`);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			pkgSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the project settings' packages number names nothing, and the Managers' settings still name the package",
	);
});

void test("a settings file holding valid JSON that is not an object names no package skills, and the other settings still do", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const pkgRoot = path.join(h.root, "local-pkg");
	const pkgSkill = writePackage(pkgRoot, "local-skill");
	fs.mkdirSync(path.join(h.repo, ".pi"), { recursive: true });
	fs.writeFileSync(path.join(h.repo, ".pi", "settings.json"), `${JSON.stringify([pkgRoot])}\n`);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			pkgSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the project settings holding a JSON array name nothing, and the Managers' settings still name the package",
	);
});

void test("a manifest entry that is not a plain path names no skill, and the plain paths beside it still do", () => {
	// A package's manifest is its author's to write: a glob, a + or - pattern
	// and a non-string entry are not the plain paths install-written packages
	// name, so each is skipped where it stands, and the plain path beside
	// them still loads its skill.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");
	const pkgRoot = path.join(h.root, "manifest-pkg");

	writeSkill(path.join(pkgRoot, "skills", "one"), "one");
	writeSkill(path.join(pkgRoot, "skills", "two"), "two");
	const realSkill = path.join(writeSkill(path.join(pkgRoot, "skills", "real"), "real"), "SKILL.md");
	fs.writeFileSync(
		path.join(pkgRoot, "package.json"),
		`${JSON.stringify({ name: "manifest-pkg", pi: { skills: ["./skills/*", "./skills/o?e", "+./skills/one", "-./skills/two", 42, "./skills/real"] } })}\n`,
	);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			realSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"only the plain path's skill loads: the globs, the patterns and the number name nothing",
	);
});

void test("a package whose manifest names its skills other than as a list loads no skill from its skills folder", () => {
	// The manifest names a skills resource, so the package is not read as one
	// naming no resources, and its skills/ folder is not fallen back to: a
	// skills value no list holds names no skill.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");
	const pkgRoot = path.join(h.root, "string-skills-pkg");

	writeSkill(path.join(pkgRoot, "skills", "hidden-skill"), "hidden-skill");
	fs.writeFileSync(
		path.join(pkgRoot, "package.json"),
		`${JSON.stringify({ name: "string-skills-pkg", pi: { skills: "./skills" } })}\n`,
	);
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"]
			.map((name) => fs.realpathSync(path.join(skillsFolder, name)))
			.sort(),
		"no package skill loads: the manifest's skills is a string, not the list of plain paths",
	);
});

void test("a local package named with ~ loads the skill it ships", () => {
	// A person's own local package stands in the settings as they wrote it,
	// ~/… against their home, the way pi resolves it: the ~ is expanded
	// before the package is looked for.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const tildeSkill = writePackage(path.join(h.home, "tilde-pkg"), "tilde-skill");
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: ["~/tilde-pkg"] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			tildeSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the package under ~ loads its skill beside the Project Manager's own role skills",
	);
});

void test("two packages shipping the same skill file name it once", () => {
	// The same folder named as a local package (by its path from the settings
	// folder that names it) and as the npm package pi installed there ships
	// one skill file: pi is handed it once, not twice.
	const h = makeHarness();
	const factory = scratchFactory(h);
	const pmAgent = path.join(factory, "pm-agent");

	const pkgRoot = path.join(pmAgent, "npm", "node_modules", "shared-pkg");
	const sharedSkill = writePackage(pkgRoot, "shared-skill");
	fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: ["npm/node_modules/shared-pkg", "npm:shared-pkg@1.0.0"] })}\n`);

	const result = h.run(path.join(factory, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	const skillsFolder = path.join(pmAgent, "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => path.join(skillsFolder, name)),
			sharedSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the one shipped skill file loads once, though two packages ship it",
	);
});

void test("the Factory's settings start a Project Manager on the PM Chain, and the Chain sets its thinking level", () => {
	const h = makeHarness({ shippedSettings: true });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/pm"]);
	assert.ok(!launch.args.includes("--thinking"), "a thinking flag would override the Chain's level");
});

void test("a Project Manager takes its model and Workflow library from the Profile", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/from-the-profile\nLIBRARY=/elsewhere/workflows\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "test-provider/from-the-profile"]);
	assert.equal(launch.env.LIBRARY, "/elsewhere/workflows", "the Profile names the library, not a fixed path");
});

void test("start says how to make a Profile when the Mac has none", () => {
	const h = makeHarness();
	fs.rmSync(path.join(h.home, ".config", "factory", "profile"));

	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 2);
	assert.match(result.stderr, /no Profile at .*run scripts\/install\.sh/);
});

void test("pm run from a subfolder starts pi in the repo's top folder", () => {
	const h = makeHarness();
	const subfolder = path.join(h.repo, "src", "deep");
	fs.mkdirSync(subfolder, { recursive: true });

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { cwd: subfolder });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.repo));
});

void test("start points the Notices extension at the pane's Notice file and pi-links at the Profile's board port", () => {
	// The extension and the package read their own settings from the environment (fac-qpv.2.1,
	// fac-qpv.8.1): the Notice file is the one bin/tell-pm writes, and the board's port is the
	// Profile's.
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nBOARD_PORT=3999\n" });

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(
		launch.env.FACTORY_NOTICES_FILE,
		path.join(h.home, ".local", "share", "factory", "notices", "pm-repo.md"),
	);
	assert.equal(launch.env.BEADS_BOARD_PORT, "3999");
});

void test("a Project Manager started by start holds its end-of-turn sound unless its pane has a new Ask", () => {
	// pi-herdr-ding holds the sound when PI_HERDR_DING_HOLD_COMMAND exits 0, and factory
	// quiet --project . exits nonzero only when this pane has a new Ask waiting on the
	// person that it has not sounded for yet and only while the person is at the computer
	// (fac-o2r.2, fac-as77.6.1, fac-as77.37.2, fac-as77.37.3):
	// start names that command for every Manager it starts, in the Manager's own folder,
	// where . is its project.
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		h.readLaunch(result.capture).env.PI_HERDR_DING_HOLD_COMMAND,
		"factory quiet --project .",
	);
});

void test("a Project Manager started with a hold command of its own keeps that command", () => {
	// The person's own choice wins over the Factory's default: a Manager started with
	// PI_HERDR_DING_HOLD_COMMAND already in its environment keeps that value.
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { PI_HERDR_DING_HOLD_COMMAND: "hold-for-my-own-reason" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		h.readLaunch(result.capture).env.PI_HERDR_DING_HOLD_COMMAND,
		"hold-for-my-own-reason",
	);
});

void test("project-manager/start inside a Run refuses the person's default herdr server, opening and renaming nothing", () => {
	// A Run's agent once ran start against the real server and left a Manager at pi's
	// trust prompt in the person's herdr (fac-as77.54).
	const start = path.join(repoRoot, "project-manager", "start");

	// HERDR_SESSION alone picks no server (herdr chooses by HERDR_SOCKET_PATH, checked with
	// herdr status), and naming the default socket itself is still the default server, so
	// neither case is a named session (fac-as77.54).
	for (const runEnv of [
		{ ARTIFACTS_DIR: "/tmp/run-artifacts" },
		{ WORKFLOW_ID: "wf-1" },
		{ ARTIFACTS_DIR: "/tmp/run-artifacts", HERDR_SESSION: "scratch-check" },
		{ WORKFLOW_ID: "wf-1", HERDR_SOCKET_PATH: "/home/person/.config/herdr/herdr.sock" },
	]) {
		const h = makeHarness();
		const result = h.run(start, { env: { ...runEnv, HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" } });
		const caseName = JSON.stringify(runEnv);

		assert.notEqual(result.status, 0, `start exits nonzero for ${caseName}`);
		assert.match(result.stderr, /start: refused inside a Run/, `one sentence names the reason for ${caseName}`);
		assert.ok(!fs.existsSync(result.capture), `no pi starts for ${caseName}`);
		assert.ok(!fs.existsSync(h.herdrLog) || fs.readFileSync(h.herdrLog, "utf8") === "", `herdr is never called for ${caseName}`);
	}
});

void test("project-manager/start inside a Run works as before with a named herdr session", () => {
	const start = path.join(repoRoot, "project-manager", "start");
	const named = makeHarness();
	const allowed = named.run(start, { env: { ARTIFACTS_DIR: "/tmp/run-artifacts", HERDR_SOCKET_PATH: "/home/person/.config/herdr/sessions/scratch-check/herdr.sock", HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" } });

	assert.equal(allowed.status, 0, allowed.stderr);
	assert.ok(fs.existsSync(allowed.capture), "a named session starts pi as before");
});

void test("in a herdr pane, pm renames the pane pm-<folder> and names the Project Manager with it", () => {
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-repo");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", "pane rename w1:p1 pm-repo"]);
});

void test("in a herdr pane, a Project Manager's start renames its tab PM while its pane stays pm-<folder>", () => {
	// Herdr numbers a tab "1" when nothing names it, so a Project Manager's tab reads PM
	// (fac-as77.56.2): start renames the tab HERDR_TAB_ID names, beside the pane rename it
	// already makes. The pane keeps its pm-<folder> name, which Notices and the helpers use;
	// the waiting mark the blocked-mark extension puts in front of a tab label then reads
	// in front of PM, as it reads in front of any label today.
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_AGENT, "pm-repo", "the pane is still named pm-<project>");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
		"tab rename w1:t1 PM",
	]);
});

void test("an Epic Manager's start does not rename its tab PM", () => {
	// An Epic Manager's tab already reads the Epic's short name (or only its id, where it has none), opened by project-manager/em:
	// a start that leads an Epic (FACTORY_EM_EPIC set, as em starts one) leaves that tab
	// alone and keeps only the pane rename (fac-as77.56.2).
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1", FACTORY_EM_EPIC: "fac-123" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_AGENT, "em-repo-fac-123");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 em-repo-fac-123",
	]);
});

void test("an Epic Owner's start names its pane eo-<project>-<epic id>, starts on the eo Chain with the shared file and the Owner's file, and renames no tab", () => {
	// The Epic Owner runs on its own Chain (the eo role, fac-as77.133.2), in its
	// Epic's worktree, under its own pane name from bin/pm-pane, reading the common
	// Manager file and its own Owner file and nothing else (fac-as77.81.2). Its tab was
	// labelled for its Epic when em opened it, so its start renames no tab PM, as an
	// Epic Manager's start leaves its tab alone.
	const h = makeHarness({ shippedSettings: true });

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1", FACTORY_EO_EPIC: "fac-123" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "eo-repo-fac-123", "the pane keeps the Epic Owner name bin/pm-pane gives it");
	assert.equal(launch.env.FACTORY_EO_EPIC, "fac-123", "the Owner's shell carries the Epic it owns");
	assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "an Owner is no Epic Manager: no EM Epic reaches its shell");
	assert.equal(launch.env.FACTORY_PM_BRANCH, "main", "the branch of the checkout it stands in reaches its shell, as an EM's does");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/eo"], "the Owner starts on the eo role's Chain");
	const sharedAt = launch.args.indexOf(path.join(repoRoot, "project-manager", "shared.md"));
	assert.ok(sharedAt >= 0, "the shared rules file is appended first");
	const eoFile = launch.args[sharedAt + 2] ?? "";
	assert.match(eoFile, /Epic Owner for Epic fac-123/, "the Owner file naming the Epic follows the shared file");
	assert.match(eoFile, /on its branch, main/, "the Owner file names the branch it stands on, filled in for its <branch> placeholder");
	assert.doesNotMatch(eoFile, /<epic id>|<branch>/, "no placeholder is left for the Owner to read as its Epic or branch");
	assert.ok(!launch.args.some((arg) => arg.endsWith("instructions.md") || arg.endsWith("em.md")), "the Owner is given neither the Project Manager file nor the Epic Manager file");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 eo-repo-fac-123",
	], "the Owner's start renames its pane and no tab");
	assert.ok(archonCalls(h.archonLog).some((line) => line.includes("workflow run factory-register")), "the Owner's start registers its repo with Archon, as an EM's does, since it stands in a worktree");
});

void test("an Epic Owner loads the Project Manager's skills from the Managers' pi folder, and pi discovers no others", () => {
	const h = makeHarness();
	const factory = scratchFactory(h);

	const result = h.run(path.join(factory, "project-manager", "start"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", FACTORY_EO_EPIC: "fac-123" },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.ok(launch.args.includes("--no-skills"), "pi discovers no skill the launcher did not name");
	const skillsFolder = path.join(factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"]
			.map((name) => fs.realpathSync(path.join(skillsFolder, name)))
			.sort(),
		"the Epic Owner's skills are the Project Manager's planning skills, and no archon-cli, tdd or record-demo",
	);
});

void test("an Epic Owner start in a second pane says where the running Owner is before the jump", () => {
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "eo-repo-fac-123", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes, FACTORY_EO_EPIC: "fac-123" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts when the Epic Owner is already running");
	assert.equal(result.stdout.trim(), "start: the Epic Owner for this Epic is already running as eo-repo-fac-123 in herdr workspace w9, tab w9:t2. Closing this pane and jumping there.");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"sleep 3",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
});

void test("an inherited live pane id never reaches herdr", () => {
	// A Run started from a Project Manager's pane inherits that pane's HERDR_PANE_ID. The
	// child's environment must carry none of it: start renames the pane it is given, so an
	// inherited id with a real herdr on PATH would rename the live Manager's pane (fac-v8yg).
	// The neighbouring test covers an explicit pane id reaching the stand-in.
	const savedPane = process.env.HERDR_PANE_ID;
	const savedEnv = process.env.HERDR_ENV;
	process.env.HERDR_PANE_ID = "w9:p9-live-canary";
	process.env.HERDR_ENV = "1";

	try {
		const h = makeHarness();
		const stub = path.join(h.root, "bin", "herdr");
		const which = spawnSync("sh", ["-c", "command -v herdr"], { encoding: "utf8", env: h.childEnv({}) });
		assert.equal(which.stdout.trim(), stub, "the child's herdr is the stand-in, never one outside it");
		const implicit = h.run(path.join(repoRoot, "project-manager", "start"));
		assert.equal(implicit.status, 0, implicit.stderr);
		const calls = fs.existsSync(h.herdrLog) ? fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean) : [];
		assert.ok(!calls.some((call) => call.includes("w9:p9-live-canary")), "no inherited pane id reaches herdr");
		assert.ok(!calls.some((call) => call.startsWith("pane rename")), "no inherited pane id is renamed");
	} finally {
		if (savedPane === undefined) {delete process.env.HERDR_PANE_ID;}
		else {process.env.HERDR_PANE_ID = savedPane;}

		if (savedEnv === undefined) {delete process.env.HERDR_ENV;}
		else {process.env.HERDR_ENV = savedEnv;}
	}
});

void test("a Manager start inherits no live Archon home or Manager launch variables from the calling shell", () => {
	// The seam is this harness's child environment (fac-as77.41.1): a check run from
	// an Epic Manager's pane exports the live ARCHON_HOME with its FACTORY_EM_EPIC,
	// FACTORY_PM_BRANCH and FACTORY_NOTICES_FILE, and start would take the throwaway
	// repo for that Epic and register it in the live Archon. The Profile here names
	// no Archon home, so only the harness can name the scratch one. This fails
	// before the harness change: the child carries the canary Archon home.
	const saved = {
		ARCHON_HOME: process.env.ARCHON_HOME,
		FACTORY_EM_EPIC: process.env.FACTORY_EM_EPIC,
		FACTORY_PM_BRANCH: process.env.FACTORY_PM_BRANCH,
		FACTORY_NOTICES_FILE: process.env.FACTORY_NOTICES_FILE,
	};

	process.env.ARCHON_HOME = "/live/canary/archon-home";
	process.env.FACTORY_EM_EPIC = "fac-live-canary";
	process.env.FACTORY_PM_BRANCH = "live-canary-branch";
	process.env.FACTORY_NOTICES_FILE = "/live/canary/notices.md";

	try {
		const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\n" });
		const result = h.run(path.join(repoRoot, "project-manager", "start"));

		assert.equal(result.status, 0, result.stderr);
		const launch = h.readLaunch(result.capture);
		assert.equal(
			launch.env.ARCHON_HOME,
			path.join(h.home, ".local", "share", "factory", "archon"),
			"the child carries the scratch Archon home, never the calling shell's live one",
		);
		assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "no inherited Epic Manager identity reaches the child");
		assert.equal(launch.env.FACTORY_PM_BRANCH, "<unset>", "no inherited branch reaches the child");
		assert.equal(
			launch.env.FACTORY_NOTICES_FILE,
			path.join(h.home, ".local", "share", "factory", "notices", "pm-repo.md"),
			"the Notice file is the scratch pane's, never the inherited live one",
		);
		assert.deepEqual(archonCalls(h.archonLog), [], "a Project Manager start registers nothing with Archon");
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) {delete process.env[key];}
			else {process.env[key] = value;}
		}
	}
});

void test("start in a linked worktree runs the Project Manager in that worktree", () => {
	// The checkout pm was typed in is the project (fac-uf8d.1): pi starts there, so its
	// session folder is that checkout's too, and the pane is named for that checkout.
	// The Profile here still names WORKSPACE=worktree, which start no longer reads: it
	// says so in one line, no branch is named, and nothing registers with Archon.
	const h = makeHarness({ worktree: true });

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		cwd: h.worktree,
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		result.stderr,
		`note: WORKSPACE in ${path.join(h.home, ".config", "factory", "profile")} is no longer read and is ignored.\n`,
		"one line says the old key is no longer read",
	);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Project Manager runs in the linked worktree pm was typed in");
	assert.equal(launch.env.PI_CODING_AGENT_SESSION_DIR, "<unset>", "pi derives the session folder from that cwd, so sessions are under the linked worktree");
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-build-1", "its pane is named for the linked worktree, not the main checkout");
	assert.equal(launch.env.FACTORY_PM_BRANCH, "<unset>", "no branch is named for the wrapper to add as --base");
	assert.equal(launch.env.WORKSPACE, "<unset>", "the old key reaches no shell");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list", "pane rename w1:p1 pm-build-1"]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a Project Manager start registers nothing with Archon");
});

void test("start in the main checkout names no Project Manager branch, so the wrapper leaves a Run on the repo's default", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_BRANCH, "<unset>");
});

void test("start in a linked worktree links the main checkout's .archon/.env into the worktree", () => {
	// A linked worktree holds only what is committed, so the project's uncommitted
	// .archon/.env is missing there. The Project Manager runs in that worktree
	// (fac-uf8d.1), so start links the main checkout's file in, as it does for an EM,
	// and the project's settings still reach its pi and its Runs.
	const h = makeHarness({ worktree: true });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "FACTORY_CHECK=make-check\n");

	const result = h.run(path.join(repoRoot, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	const link = path.join(h.worktree, ".archon", ".env");
	assert.ok(fs.lstatSync(link).isSymbolicLink(), "the main checkout's .env is linked into the worktree, not copied");
	assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(h.repo, ".archon", ".env")));
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.worktree), "the Project Manager still runs in the linked worktree");
	assert.equal(
		h.readLaunch(result.capture).env.FACTORY_CHECK,
		"make-check",
		"the main checkout's settings reach the Project Manager's pi",
	);
});

void test("a first start in a linked worktree trusts that worktree in the Managers' trust list", () => {
	// pi stops at a trust prompt for a folder its trust list does not name, and install
	// only ever added each project's main checkout. A first start in a linked worktree
	// adds that worktree to the Managers' trust.json, the way install adds a main
	// checkout, keeping what was already trusted (fac-uf8d.1). The harness copies the
	// files start reads into a scratch Factory folder, as tests/em.test.ts does, so
	// start resolves its Managers' folder to the copy and nothing is written into the
	// real checkout.
	const h = makeHarness({ worktree: true });
	const factory = path.join(h.root, "factory-copy");

	for (const file of ["GLOSSARY.md", "bin/archon-roles", "bin/merge-json", "bin/manager-skills", "bin/herdr-default-guard", "bin/pm-find-manager", "bin/pm-pane", "project-manager/instructions.md", "project-manager/not-a-project.md", "project-manager/shared.md", "project-manager/skill-args.sh", "project-manager/start"]) {
		const source = path.join(repoRoot, file);
		const copy = path.join(factory, file);
		fs.mkdirSync(path.dirname(copy), { recursive: true });
		fs.copyFileSync(source, copy);
		fs.chmodSync(copy, fs.statSync(source).mode);
	}

	const pmAgent = path.join(factory, "pm-agent");
	fs.mkdirSync(pmAgent, { recursive: true });
	const trustFile = path.join(pmAgent, "trust.json");
	fs.writeFileSync(trustFile, `${JSON.stringify({ "/already/trusted": true })}\n`);

	const result = h.run(path.join(factory, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.worktree), "the Project Manager still runs in the linked worktree");
	const trust: unknown = JSON.parse(fs.readFileSync(trustFile, "utf8"));
	assert.deepEqual(
		trust,
		{ "/already/trusted": true, [fs.realpathSync(h.worktree)]: true },
		"the linked worktree is trusted and what was already trusted stands",
	);
});

void test("the Profile's settings win when a project's .env names the same keys", () => {
	// A .env is read for the project's values, but PM_MODEL belongs to the Mac, so a
	// project file that names it changes nothing, and a WORKSPACE it names is not read
	// at all, because the key is gone (fac-as77.1.6).
	const h = makeHarness({ profile: "PM_MODEL=test-provider/from-the-profile\nLIBRARY=/from/the/profile\n" });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "PM_MODEL=test-provider/from-the-env\nWORKSPACE=worktree\n");

	const result = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.WORKSPACE, "<unset>", "WORKSPACE is not read from a project file either");
	assert.equal(launch.args[1], "test-provider/from-the-profile", "the model stays the Mac's");
});

void test("start exports FACTORY_SPEC_REVIEW=auto when the Mac's Profile sets SPEC_REVIEW=auto", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nSPEC_REVIEW=auto\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "auto", "the Manager's shell carries the Mac's Spec review setting");
});

void test("a project's SPEC_REVIEW in its .archon/.env overrides the Mac's Profile for that project", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nSPEC_REVIEW=auto\n" });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "SPEC_REVIEW=ask\n");

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "ask", "the project's value wins over the Mac's");
});

void test("start exports FACTORY_SPEC_REVIEW=ask when neither the Profile nor the project names SPEC_REVIEW", () => {
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "ask", "unset gives ask, the shipped default");
});

void test("start exports FACTORY_SPEC_REVIEW=self when the Mac's Profile sets SPEC_REVIEW=self", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nSPEC_REVIEW=self\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "self", "the Manager's shell carries SPEC_REVIEW=self from the Mac's Profile");
});

void test("a project's SPEC_REVIEW=self in its .archon/.env overrides the Mac's Profile for that project", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nSPEC_REVIEW=auto\n" });
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(path.join(h.repo, ".archon", ".env"), "SPEC_REVIEW=self\n");

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "self", "the project's self wins over the Mac's");
});

void test("start exports FACTORY_SPEC_REVIEW=ask when the Profile names a value that is neither ask, auto nor self", () => {
	const h = makeHarness({ profile: "PM_MODEL=test-provider/chosen-model\nSPEC_REVIEW=bogus\n" });
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).env.FACTORY_SPEC_REVIEW, "ask", "an unrecognised value falls back to asking the Human");
});

/** The name bin/pm-pane prints for a folder, read back exactly as the command prints it. */
function paneName(folder: string): string {
	return execFileSync(path.join(repoRoot, "bin", "pm-pane"), [folder], { encoding: "utf8" });
}

void test("pm-pane prints a pane name herdr accepts whatever the folder is called", () => {
	// herdr agent names match [a-z][a-z0-9_-]{0,31}, so the folder is lowercased, any
	// other character becomes a dash, and the name stops at 32 characters.
	const cases: Array<[string, string]> = [
		["/Users/me/Developer/projects/factory", "pm-factory"],
		["/Users/me/Developer/My.Project_Name", "pm-my-project_name"],
		["/Users/me/Developer/My Project", "pm-my-project"],
		[`/Users/me/Developer/${"a".repeat(40)}`, `pm-${"a".repeat(22)}-b4dd7d`],
	];

	for (const [folder, pane] of cases) {
		assert.equal(paneName(folder), `${pane}\n`, folder);
	}
});

void test("pm-pane refuses an unknown role, naming it, rather than reading it as em", () => {
	const done = spawnSync(path.join(repoRoot, "bin", "pm-pane"), ["/Users/me/Developer/projects/factory", "fac-1", "owner"], { encoding: "utf8" });

	assert.notEqual(done.status, 0, "an unknown third argument exits nonzero");
	assert.equal(done.stdout, "", "no pane name is printed for it");
	assert.match(done.stderr, /unknown role "owner"/, "the refusal names the role");
});

void test("pm-pane gives two long folder names sharing their first 29 characters different pane names", () => {
	// A name over herdr's limit takes the hashed form, the same truncation the
	// Epic Manager form takes, so the first 29 characters of the folder name
	// alone never decide the pane: two checkouts sharing that prefix, such as
	// data-oaklawn-providers-<one suffix> and data-oaklawn-providers-<another>,
	// keep different panes and a second start cannot jump to the first one's
	// Manager (fac-uf8d.2). Each name here is checked only against the other
	// and against herdr's limit, never against a hash recomputed in the test.
	const shared = "a".repeat(29);
	const first = paneName(`/Users/me/Developer/${shared}b-first`).trim();
	const second = paneName(`/Users/me/Developer/${shared}c-second`).trim();

	assert.notEqual(first, second, "folder names sharing their first 29 characters get different pane names");

	for (const pane of [first, second]) {
		assert.ok(pane.length <= 32, `the name stops at herdr's limit: ${pane}`);
		assert.match(pane, /^pm-[a-z0-9_-]+$/, `the name is one herdr accepts: ${pane}`);
	}
});

void test("pm-pane names every project pm-<folder>, whatever folders surround it", () => {
	// A folder under a forks-shaped nesting is named by its own folder alone, as a
	// top-level project is, even when another project shares its folder name: forks
	// sit beside the other projects now, so the name reads no neighbouring folder
	// (fac-as77.7.2).
	const root = scratchDir("factory-pm-pane-");
	const projects = path.join(root, "Projects");

	const folders = [
		path.join(projects, "widget"),
		path.join(projects, "forks", "acme", "widget"),
		path.join(projects, "forks", "beta", "widget"),
	];

	try {
		for (const folder of folders) {
			fs.mkdirSync(folder, { recursive: true });
		}

		for (const folder of folders) {
			assert.equal(paneName(folder), "pm-widget\n", folder);
		}
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

void test("pm-pane --kind names the Manager kind a pane label carries, and nothing for any other label", () => {
	// The one place that knows a Manager label's grammar: every reader asks it, so no
	// script spells out the pm-, em-, eo- and gm prefixes itself. A bare gm and any
	// gm- label are the GM; a label of no Manager's kind prints nothing and exits 0,
	// so a reader tests for an empty answer.
	const cases: Array<[string, string]> = [
		["pm-factory", "pm"],
		["em-factory-fac-1", "em"],
		["eo-factory-fac-1", "eo"],
		["gm", "gm"],
		["gm-backup", "gm"],
		["zsh", ""],
		["pmx", ""],
		["", ""],
	];

	for (const [label, kind] of cases) {
		const done = spawnSync(path.join(repoRoot, "bin", "pm-pane"), ["--kind", label], { encoding: "utf8" });

		assert.equal(done.status, 0, `${label}: ${done.stderr}`);
		assert.equal(done.stdout, kind === "" ? "" : `${kind}\n`, `the kind of "${label}"`);
	}
});

type ListedPane = { label: string; agent?: string; pane_id: string; workspace_id: string; tab_id: string };

/** herdr's `pane list` answer, its panes under `result` or at the top. */
type PaneListBody = { result: { panes: Array<ListedPane> } } | { panes: Array<ListedPane> };

/** A herdr stand-in on PATH answering `pane list` with this body, for bin/pm-find-manager. */
function findManager(body: PaneListBody, args: Array<string>) {
	const root = scratchDir("factory-find-manager-");
	const bin = path.join(root, "bin");
	fs.mkdirSync(bin, { recursive: true });
	fs.writeFileSync(path.join(bin, "herdr"), `#!/bin/sh\n[ "$1 $2" = "pane list" ] && cat ${path.join(root, "list.json")}\nexit 0\n`, { mode: 0o755 });
	fs.writeFileSync(path.join(root, "list.json"), JSON.stringify(body));
	const done = spawnSync(path.join(repoRoot, "bin", "pm-find-manager"), args, { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });

	return { status: done.status, stdout: done.stdout };
}

const listedPanes = [
	{ label: "em-repo-fac-1", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
	{ label: "em-repo-fac-1", agent: "pi", pane_id: "w1:p2", workspace_id: "w1", tab_id: "w1:t2" },
	{ label: "em-repo-fac-2", pane_id: "w1:p3", workspace_id: "w1", tab_id: "w1:t3" },
];

void test("pm-find-manager --pane-id prints the first running pane carrying the label", () => {
	const found = findManager({ result: { panes: listedPanes } }, ["--pane-id", "em-repo-fac-1"]);

	assert.equal(found.status, 0);
	assert.equal(found.stdout, "w1:p1\n");
});

void test("pm-find-manager --pane-id skips the pane named as the caller's own, as the workspace-and-tab form does", () => {
	const beside = findManager({ result: { panes: listedPanes } }, ["--pane-id", "em-repo-fac-1", "w1:p1"]);

	assert.equal(beside.status, 0);
	assert.equal(beside.stdout, "w1:p2\n");
});

void test("pm-find-manager --pane-id reads a pane list whose panes stand at the top, as the workspace-and-tab form does", () => {
	const found = findManager({ panes: listedPanes }, ["--pane-id", "em-repo-fac-1"]);

	assert.equal(found.status, 0);
	assert.equal(found.stdout, "w1:p1\n");
});

void test("pm-find-manager --pane-id exits 1 for a pane with no agent in it and prints nothing", () => {
	const found = findManager({ result: { panes: listedPanes } }, ["--pane-id", "em-repo-fac-2"]);

	assert.equal(found.status, 1);
	assert.equal(found.stdout, "");
});

void test("pm-find-manager still prints the workspace and tab ids with no flag", () => {
	const found = findManager({ result: { panes: listedPanes } }, ["em-repo-fac-1"]);

	assert.equal(found.status, 0);
	assert.equal(found.stdout, "w1 w1:t1\n", "the two-token line a caller splits is unchanged");
});

void test("project-manager/start starts the same Project Manager as pm", () => {
	const h = makeHarness();
	const viaPm = h.run(path.join(repoRoot, "project-manager", "pm"));
	const viaStart = h.run(path.join(repoRoot, "project-manager", "start"));

	assert.equal(viaPm.status, 0, viaPm.stderr);
	assert.equal(viaStart.status, 0, viaStart.stderr);
	// Each start runs under its own pid, the one its pid record names
	// (fac-as77.68.1), so the launches compared here carry no pid: what pm and
	// start launch alike is everything else.
	const viaStartLaunch = h.readLaunch(viaStart.capture);
	const viaPmLaunch = h.readLaunch(viaPm.capture);
	viaStartLaunch.pid = "";
	viaPmLaunch.pid = "";
	assert.deepEqual(viaStartLaunch, viaPmLaunch);
});

void test("pm leaves the person's pi settings alone, so plain pi stays plain", () => {
	const h = makeHarness();
	const settings = path.join(h.home, ".pi", "agent", "settings.json");
	fs.writeFileSync(settings, '{"theme":"plain-test"}\n');
	const before = fs.readdirSync(path.join(h.home, ".pi", "agent")).sort();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.equal(fs.readFileSync(settings, "utf8"), '{"theme":"plain-test"}\n');
	assert.deepEqual(fs.readdirSync(path.join(h.home, ".pi", "agent")).sort(), before);
});

void test("pm keeps the project's settings but runs the Manager in the Factory's pi folder, not the Run folder", () => {
	const h = makeHarness();
	fs.mkdirSync(path.join(h.repo, ".archon"));
	fs.writeFileSync(
		path.join(h.repo, ".archon", ".env"),
		"PI_CODING_AGENT_DIR=/factory/pi-agent\nFACTORY_DEMOS=/factory/demos\n",
	);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.PI_CODING_AGENT_DIR, path.join(repoRoot, "pm-agent"));
	assert.equal(launch.env.FACTORY_DEMOS, "/factory/demos");
});

void test("start sets no session folder override, so Manager sessions stay in the Managers' sessions folder under pi 1.10.0", () => {
	// pi 1.10.0 resolves a session opened by path to getDefaultSessionDirPath, which is
	// $PI_CODING_AGENT_DIR/sessions/--<cwd>--: the subfolders every existing Manager
	// session lives in. Naming the flat sessions/ as PI_CODING_AGENT_SESSION_DIR would
	// instead make list and resume read only that flat folder, hiding every existing
	// session behind "No session found", so start leaves the override unset (fac-ntg).
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.PI_CODING_AGENT_SESSION_DIR, "<unset>");
	assert.equal(
		launch.env.PI_CODING_AGENT_DIR,
		path.join(repoRoot, "pm-agent"),
		"pi's default sessions folder is the Manager folder's own sessions/",
	);
});

void test("start names the pane's own chains file, so a scoped edit reaches only that pane", () => {
	// True per-pane scoping (fac-tue.2, Human decision option (a)): each pane carries its
	// own routing. start names the file as PI_CHAINS_FILE, which pi-chains reads with a
	// fall-through to the Mac-wide file when it is missing.
	const h = makeHarness();
	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(
		launch.env.PI_CHAINS_FILE,
		path.join(repoRoot, "pm-agent", "chains", "pm-repo.json"),
		"the pane's file lives under the Manager folder in a per-pane path start names",
	);
});

void test("pm in a second pane says where the running Manager is, waits three seconds, then jumps and closes its own pane last", () => {
	// One Project Manager per project (fac-mfes.1): when another pane already carries the
	// project's pane name with an agent in it, the launcher starts no pi, focuses that
	// pane's workspace and tab, and closes its own pane last. It renames nothing, so the
	// live Manager's pane keeps its name, and it touches no registration. And the pane pm
	// was run from says where the running Manager is and waits three seconds for the line
	// to be read before anything is focused or closed, so a second start never silently
	// takes the person's pane away (fac-uf8d.2).
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	// The launcher's own words and the herdr stand-in's log go to one ordered file, by
	// pointing HERDR_LOG at the file the launcher's stdout is appended to, so the order
	// in that file is the order a person in the pane would see things happen: line out,
	// wait, focus, close. Reading stdout and the log separately could not prove that.
	const orderLog = path.join(h.root, "order.log");
	const capture = path.join(h.root, "capture-order");

	const result = spawnSync("sh", ["-c", 'exec "$0" >>"$1"', path.join(repoRoot, "project-manager", "pm"), orderLog], {
		cwd: h.repo,
		encoding: "utf8",
		env: h.childEnv({ HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes, HERDR_LOG: orderLog, CAPTURE: capture }),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(capture), "no pi starts when the Manager is already running");
	assert.deepEqual(fs.readFileSync(orderLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"start: the Project Manager for this checkout is already running as pm-repo in herdr workspace w9, tab w9:t2. Closing this pane and jumping there.",
		"sleep 3",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused start registers nothing with Archon");
	assert.ok(!fs.existsSync(path.join(h.home, ".local", "share", "factory", "notices", "pm-repo.md")), "a refused start leaves the Notice file untouched");
});

void test("an EM start in a second pane says where the running Epic Manager is before the jump", () => {
	// The same seam, the EM words (fac-uf8d.2): an Epic Manager start that finds its pane
	// already running announces the Epic Manager, its pane, workspace and tab, waits, and
	// only then jumps and closes its own pane last.
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "em-repo-fac-123", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes, FACTORY_EM_EPIC: "fac-123" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts when the Epic Manager is already running");
	assert.equal(result.stdout.trim(), "start: the Epic Manager for this Epic is already running as em-repo-fac-123 in herdr workspace w9, tab w9:t2. Closing this pane and jumping there.");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"sleep 3",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
});

void test("pm --session jumps to the running Manager too, instead of resuming beside it", () => {
	// The same rule holds for pm --session <id> (fac-mfes.1 user story 4): resuming an old
	// session never puts a second Manager beside the live one.
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		args: ["--session", "old-session-id"],
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts for --session when the Manager is already running");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"sleep 3",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused resume registers nothing");
});

void test("a launcher started with a first message jumps to the running Manager too", () => {
	// FactoryClaw's "get to work" reaches the launcher as a first message; it jumps like a
	// bare start rather than opening a second Manager beside the live one.
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		args: ["FactoryClaw: The Human asks you to get to work."],
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts for a first message when the Manager is already running");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"sleep 3",
		"workspace focus w9",
		"tab focus w9:t2",
		"pane close w1:p1",
	]);
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused message start registers nothing");
});

void test("pm restarts in its own pane as today when the name is on its own pane", () => {
	// Restarting a Manager in its own pane works as today (fac-mfes.1 user story 5): the
	// pane the command runs in never counts as another pane.
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-repo", "pi starts in the restarted pane");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when the name is on a pane with no agent in it", () => {
	// A Manager that has exited frees the project at once: a pane with the name but no
	// agent in it is not a running Manager.
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when the named pane holds no agent");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when no pane carries the project's name", () => {
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-other", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when no pane carries the name");
});

void test("pm starts as today when herdr's pane list fails", () => {
	// The guard never blocks a start because herdr failed (fac-mfes.1).
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_LIST_EXIT: "1" },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "pi starts when herdr does not answer");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-repo",
	]);
});

void test("pm starts as today when herdr is missing", () => {
	// A Mac without herdr starts as it does today: the guard asks nothing of a setup with
	// no panes. The PATH here names only the stub pi and the system folders, so neither
	// the stub herdr nor the live herdr is reached.
	const h = makeHarness();
	const onlyPi = path.join(h.root, "only-pi");
	fs.mkdirSync(onlyPi, { recursive: true });
	fs.copyFileSync(path.join(h.root, "bin", "pi"), path.join(onlyPi, "pi"));
	const capture = path.join(h.root, "capture-missing");

	// The harness's own child environment, with only the PATH narrowed: spreading
	// process.env here would hand the start the calling shell's live Archon home
	// and Manager launch variables again (fac-as77.41.1).
	const result = spawnSync(path.join(repoRoot, "project-manager", "pm"), [], {
		cwd: h.repo,
		encoding: "utf8",
		env: h.childEnv({ PATH: `${onlyPi}:/usr/bin:/bin`, CAPTURE: capture }),
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(capture), "pi starts when herdr is not installed");
});

void test("pm outside herdr prints one line and exits nonzero while the Manager runs in herdr", () => {
	// Outside herdr there is no pane to focus or close (fac-mfes.1 user story 11).
	const h = makeHarness();

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), {
		env: { HERDR_PANES: panes },
	});

	assert.notEqual(result.status, 0);
	assert.ok(!fs.existsSync(result.capture), "no pi starts outside herdr when the Manager runs");
	assert.equal(result.stderr.trim().split("\n").length, 1, "it prints one line");
	assert.match(result.stderr, /Manager.*already running in herdr/, "one line says the Manager is already running in herdr");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list"], "no pane is focused or closed from outside herdr");
	assert.deepEqual(archonCalls(h.archonLog), [], "a refused outside start registers nothing");
});

void test("a Manager started in a git repo with no Beads is given the not-a-project section after its instructions (fac-as77.78)", () => {
	// A folder that is a git repo but no Factory project: start appends the section that tells
	// the Manager to say so once and point to plain pi, after the role file and before the glossary.
	const h = makeHarness();
	fs.rmSync(path.join(h.repo, ".beads"), { recursive: true });

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(h.readLaunch(result.capture).args, [
		"--model",
		"test-provider/chosen-model",
		"--append-system-prompt",
		path.join(repoRoot, "project-manager", "shared.md"),
		"--append-system-prompt",
		path.join(repoRoot, "project-manager", "instructions.md"),
		"--append-system-prompt",
		path.join(repoRoot, "project-manager", "not-a-project.md"),
		"--append-system-prompt",
		path.join(repoRoot, "GLOSSARY.md"),
		"--no-skills",
	], "the not-a-project section follows the Project Manager's instructions and precedes the glossary");
});

void test("a Manager started in a repo with Beads is not given the not-a-project section (fac-as77.78)", () => {
	const h = makeHarness();

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));

	assert.equal(result.status, 0, result.stderr);
	const args = h.readLaunch(result.capture).args;
	assert.deepEqual(args, launcherArgs, "a project start is exactly the launcher's usual arguments, with no not-a-project section");
});

void test("a Manager started in a linked worktree of a repo with Beads is not given the not-a-project section (fac-as77.78)", () => {
	// The worktree holds no .beads of its own, only what is committed; its main checkout's Beads
	// make it a project folder, as factory's readers resolve it, so no section is appended.
	const h = makeHarness({ worktree: true });

	const result = h.run(path.join(repoRoot, "project-manager", "start"), { cwd: h.worktree });

	assert.equal(result.status, 0, result.stderr);
	const args = h.readLaunch(result.capture).args;
	assert.deepEqual(args, launcherArgs, "the main checkout's Beads cover its linked worktree, so the start is exactly the launcher's usual arguments");
});

void test("starting a Manager in a repo with Beads the projects list does not name adds its real path to the list once", () => {
	const h = makeHarness();
	const projects = path.join(h.home, ".config", "factory", "projects");

	const first = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(first.status, 0, first.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.repo)}\n`,
		"the repo's real path is added to the one list of projects",
	);

	const second = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(second.status, 0, second.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.repo)}\n`,
		"a second start adds nothing",
	);
});

void test("starting a Manager in a linked worktree adds that worktree, not the main checkout", () => {
	const h = makeHarness({ worktree: true });
	fs.mkdirSync(path.join(h.worktree, ".beads"), { recursive: true });
	const projects = path.join(h.home, ".config", "factory", "projects");

	const result = h.run(path.join(repoRoot, "project-manager", "pm"), { cwd: h.worktree });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(
		fs.readFileSync(projects, "utf8"),
		`${fs.realpathSync(h.worktree)}\n`,
		"the linked worktree pm was run in is added, the checkout its Manager leads",
	);
});

void test("a projects file that cannot be written leaves the Manager starting as before", () => {
	const h = makeHarness();
	// A folder where the projects file belongs: appending to it fails, so the list keeps
	// nothing and the start must go on as today.
	fs.mkdirSync(path.join(h.home, ".config", "factory", "projects"));

	const result = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readLaunch(result.capture).cwd, fs.realpathSync(h.repo), "pi still starts in the repo's top folder");
});

void test("an Ask put on the new repo's Beads reaches factory asks from the Manager's first question", () => {
	const h = makeHarness();
	const bin = path.join(h.root, "bin");
	// A stand-in bd that carries one open Ask on the repo, answered the way the
	// factory tests' stand-in answers its fixtures.
	fs.writeFileSync(
		path.join(bin, "bd"),
		[
			"#!/bin/sh",
			"label=\"\"",
			"prev=\"\"",
			"for a in \"$@\"; do",
			"  if [ \"$prev\" = \"--label\" ]; then label=$a; fi",
			"  prev=$a",
			"done",
			"if [ \"$3\" = list ]; then",
			String.raw`  if [ "$label" = "waiting-on-human" ]; then printf '%s\n' '[{"id": "t-1"}]'; else printf '%s\n' '[]'; fi`,
			"elif [ \"$3\" = comments ]; then",
			String.raw`  printf '%s\n' '[{"text": "Ask: decision\nAsked: 2026-12-07\nHow to answer: factory answer t-1 \"ship it\"\nQuestion: Shall we?"}]'`,
			"else",
			String.raw`  printf '%s\n' '[]'`,
			"fi",
			"exit 0",
		].join("\n") + "\n",
	);
	fs.chmodSync(path.join(bin, "bd"), 0o755);
	// A stand-in archon whose attention queue holds no gate.
	fs.writeFileSync(path.join(bin, "archon"), `#!/bin/sh\nprintf '{"items": []}\\n'\nexit 0\n`);
	fs.chmodSync(path.join(bin, "archon"), 0o755);

	const started = h.run(path.join(repoRoot, "project-manager", "pm"));
	assert.equal(started.status, 0, started.stderr);

	const asked = h.run(path.join(repoRoot, "bin", "factory"), { args: ["asks", "--json"] });
	assert.equal(asked.status, 0, asked.stderr);
	const found = JSON.parse(asked.stdout);
	assert.equal(found.length, 1, "the new repo's Ask is listed");
	assert.equal(found[0].bead, "t-1");
	assert.equal(found[0].project, "repo");
});

void test("starting a Manager in a second worktree does not jump to the main checkout's running Manager", () => {
	// The checkout pm was typed in is the project (fac-uf8d.1): the main checkout's
	// running Manager is another checkout's Manager, so a start in the second worktree
	// launches its own Manager under its own pane name instead of jumping to pm-repo.
	const h = makeHarness({ worktree: true });
	const second = path.join(path.dirname(h.worktree), "build-2");
	execFileSync("git", ["-C", h.repo, "worktree", "add", "-q", "-b", "build-2", second]);

	const panes = JSON.stringify([
		{ label: "pm-repo", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
	]);

	const result = h.run(path.join(repoRoot, "project-manager", "start"), {
		cwd: second,
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
	});

	assert.equal(result.status, 0, result.stderr);
	assert.ok(fs.existsSync(result.capture), "the second worktree's own Project Manager launches");
	const launch = h.readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(second), "it runs in the second worktree");
	assert.equal(launch.env.FACTORY_PM_AGENT, "pm-build-2", "its pane is named for the second worktree");
	assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
		"pane list",
		"pane rename w1:p1 pm-build-2",
	]);
});

