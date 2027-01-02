/**
 * Which check a Run runs at each of its steps, and what that check sees. A Run can be given one scoped
 * to its Bead with `--input check_command='<command>'`: the work agent's finish and the `checks` step
 * then run that one. `recheck` and the landing on an Epic's branch run the project's
 * FACTORY_BEAD_CHECK, or its FACTORY_CHECK where it names none; factory-task's landing runs the given
 * command too, because that Workflow has no reviews.
 *
 * The seam is the Run's shell steps as the Workflow file writes them: each is read out of the real
 * YAML and run in a real repository, with the real bin/run-check, bin/full-check and bin/land, and
 * the inputs that YAML declares. Each check command writes a word, so a test reads which one ran.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fullCheckEvents } from "./fixtures/full-check-events.ts";
import { copyOf, putProgram, putStandInBd } from "./fixtures/copy-template.ts";
import { herdrStandIn } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { sleepingMac } from "./fixtures/sleeping-mac.ts";
import { nodeField } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");

const yamlOf = (workflow: string) => join(root, "workflows", "factory", workflow, `${workflow}.yaml`);

/** The shell Archon runs for one node of a core Workflow, dedented from its YAML. */
const nodeBash = (workflow: string, id: string): string => {
	const field = nodeField(yamlOf(workflow), id, "bash");

	return field.scalar !== "|" ? field.scalar.replace(/^'/, "").replace(/'$/, "") : field.body;
};

/**
 * The input names a Workflow's top-level `inputs:` block declares. Archon turns each of
 * them into `INPUTS_<NAME>` for the Run's shell nodes, and an input the block does not
 * name never reaches a node: that is how factory-task dropped check_command in silence.
 */
const declaredInputs = (workflow: string): Array<string> => {
	const lines = readFileSync(yamlOf(workflow), "utf8").split("\n");
	const start = lines.indexOf("inputs:");

	if (start < 0) {return [];}

	const names: Array<string> = [];

	for (const line of lines.slice(start + 1)) {
		if (!line.startsWith("  ")) {break;}

		const declared = line.match(/^ {2}([\w-]+):/);

		if (declared) {names.push(declared[1]);}
	}

	return names;
};

/** The environment a Run gets from `--input check_command=<command>`, for a Workflow that declares it. */
type ScopedCheckEnv = { INPUTS_CHECK_COMMAND: string };

const scopedCheckEnv = (workflow: string, command: string): ScopedCheckEnv => {
	assert.ok(
		declaredInputs(workflow).includes("check_command"),
		`${workflow} declares check_command in inputs:, so Archon passes --input check_command to its nodes`,
	);

	return { INPUTS_CHECK_COMMAND: command };
};

/** The JSON values a parsed marker can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed marker, whose check the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a parsed marker before the test reads its check. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a marker field before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks parsed prompts before the test reads their markers. */
function isStringRecord(value: unknown): value is Record<string, string> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The check a Run's Flows marker names for one node, as that node's agent reads it. */
const markerCheck = (prompts: Record<string, string>, node: string): string | undefined => {
	const parsed: unknown = JSON.parse(prompts[`marker_${node}`].slice("FLOWS ".length));

	if (!isRecord(parsed)) {
		return undefined;
	}

	const check: unknown = parsed.check;

	return isString(check) ? check : undefined;
};

/** A check command that writes down that it ran, so a test tells the scoped check from the ambient one. */
const checkCommand = (word: string, log: string) => `printf '%s' ${word} >> '${log}'`;

const git = (repo: string, args: Array<string>) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });

type NodeOutcome = { status: number | null; stdout: string; stderr: string };

type Run = {
	/** The scratch folder holding the Run's home, repository and artifacts. */
	dir: string;
	/** The Run's repository, where its shell nodes run. */
	repo: string;
	checkLog: string;
	/** The temporary HOME whose Profile and slot folder a node's full check takes its slot from. */
	home: string;
	/** The Run's artifacts folder, where a full check leaves its timings. */
	artifacts: string;
	/** Run one shell node of a core Workflow the way Archon does: its own bash, in the Run's repo. */
	node: (workflow: string, id: string, env: Record<string, string>) => NodeOutcome;
	/** Run one shell node without waiting for it, so a test can hold a slot beside it and release the holder only once the node is waiting on it. */
	nodeAsync: (workflow: string, id: string, env: Record<string, string>) => { done: Promise<NodeOutcome>; /** Stop the node with SIGTERM, the way a Run being ended stops its check. */ stop: () => void };
	/** Which check command ran, one word per run. */
	ran: () => string;
	remove: () => void;
};

/**
 * One Run: a temporary home with the Factory's helpers where a Workflow finds them, a
 * Profile that lands by squash, and a real repository whose branch has a commit to check
 * and land. The check commands write their word to `checkLog`, so a test reads which one
 * a node ran without looking inside the node or bin/land. Made once and copied by `makeRun`.
 */
const buildRun = (): string => {
	const dir = realpathSync(scratchDir("factory-check-command-"));
	const home = join(dir, "home");
	const repo = join(dir, "calc");
	const remote = join(dir, "remote.git");
	const artifacts = join(dir, "artifacts");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(join(home, ".local", "share", "factory"), { recursive: true });
	mkdirSync(artifacts);
	symlinkSync(join(root, "bin"), join(home, ".local", "share", "factory", "bin"));
	// The squash landing refuses a repo its Profile does not name and protects the branches
	// named after that repo's colon, so "calc" with no colon lets the landing run and holds
	// no branch of it.
	// One full-check slot (fac-as77.44.2), so a test can hold it and watch a full-check site
	// wait for it; a site that never takes a slot runs at once instead and fails that test.
	writeFileSync(join(home, ".config", "factory", "profile"), 'LANDING=squash\nPROTECTED_TARGETS="calc"\nFULL_CHECKS=1\n');
	git(dir, ["init", "-q", "-b", "main", repo]);
	git(repo, ["config", "user.email", "run@example.com"]);
	git(repo, ["config", "user.name", "A Run"]);
	writeFileSync(join(repo, "one.txt"), "one\n");
	git(repo, ["add", "one.txt"]);
	git(repo, ["commit", "-q", "-m", "one"]);
	git(dir, ["init", "-q", "--bare", remote]);
	git(repo, ["remote", "add", "origin", remote]);
	git(repo, ["push", "-q", "-u", "origin", "main"]);
	git(repo, ["checkout", "-q", "-b", "pm/work"]);
	writeFileSync(join(repo, "two.txt"), "two\n");
	git(repo, ["add", "two.txt"]);
	git(repo, ["commit", "-q", "-m", "two"]);

	return dir;
};

/** One Run, in a folder of its own. */
const makeRun = (): Run => {
	const dir = realpathSync(copyOf("run", buildRun).dir);
	const home = join(dir, "home");
	const repo = join(dir, "calc");
	const artifacts = join(dir, "artifacts");
	const checkLog = join(dir, "check.log");

	const envFor = (given: Record<string, string>): NodeJS.ProcessEnv => {
		const env: NodeJS.ProcessEnv = {
			...process.env,
			HOME: home,
			ARTIFACTS_DIR: artifacts,
			BASE_BRANCH: "main",
			WORKFLOW_ID: "run-123",
			LIBRARY: join(root, "workflows"),
		};

		delete env.INPUTS_CHECK_COMMAND;
		delete env.FACTORY_CHECK;
		delete env.FACTORY_BEAD_CHECK;
		// The Run this test shapes adopts nothing, so it must not inherit the folder of
		// whatever Run started the shell the tests run in (fac-02k).
		delete env.ADOPTED_RUN_DIR;
		// Nor does it inherit a node a Run that started these tests happened to name:
		// each node under test names its own through FULL_CHECK_NODE (fac-as77.73.1).
		delete env.FULL_CHECK_NODE;
		// Nor does it inherit the base variables of whatever Run started these tests:
		// each check site names its own Run's base (fac-as77.58).
		delete env.FACTORY_BASE_BRANCH;
		delete env.FACTORY_BASE_COMMIT;

		return { ...env, ...given };
	};

	return {
		dir,
		repo,
		checkLog,
		home,
		artifacts,
		node: (workflow, id, given) => {
			const result = spawnSync("bash", ["-c", nodeBash(workflow, id)], { cwd: repo, encoding: "utf8", env: envFor(given) });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		nodeAsync: (workflow, id, given) => {
			let stdout = "";
			let stderr = "";
			const child = spawn("bash", ["-c", nodeBash(workflow, id)], { cwd: repo, env: envFor(given), detached: true });
			child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
			child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

			const done = new Promise<NodeOutcome>((resolve, reject) => {
				child.on("error", reject);
				child.on("close", (status) => resolve({ status, stdout, stderr }));
			});

			return { done, stop: () => { process.kill(-child.pid!, "SIGTERM"); } };
		},
		ran: () => (existsSync(checkLog) ? readFileSync(checkLog, "utf8") : ""),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

/** A build's checks node, which runs the Run's scoped check when one is given. */
const buildScopedCheckNodes = {
	"factory-build": ["checks"],
} satisfies Record<string, Array<string>>;

/** A build's recheck node, which never runs a command given to the Run: in a project that names no Bead check it runs the full check. */
const buildFullCheckNodes = {
	"factory-build": ["recheck"],
} satisfies Record<string, Array<string>>;

/**
 * The check sites of the Workflows that keep their one check: `factory-task`, and
 * `factory-epic-review`, whose one full check after the review a scoped `check_command`
 * stands in for. At each, a scoped `check_command` stands in for `FACTORY_CHECK`.
 */
const scopedCheckNodes = {
	"factory-task": ["checks"],
	"factory-epic-review": ["recheck"],
} satisfies Record<string, Array<string>>;

/**
 * One check or landing site, run in a fresh Run whose env the caller builds from the Run's
 * check log: the word the log holds is the command that ran. Nothing looks inside the node
 * or bin/land: each check command writes its word to the log.
 */
const ranCheck = (workflow: string, node: string, given: (log: string) => Record<string, string>): string => {
	const run = makeRun();

	try {
		const result = run.node(workflow, node, given(run.checkLog));
		assert.equal(result.status, 0, `${workflow}'s ${node}: ${result.stderr}`);

		return run.ran();
	} finally {
		run.remove();
	}
};

/** One check site, run for a Run given both an ambient check and the scoped input. */
const ranWithBothChecks = (workflow: string, node: string): string =>
	ranCheck(workflow, node, (log) => ({ FACTORY_CHECK: checkCommand("ambient", log), ...scopedCheckEnv(workflow, checkCommand("scoped", log)) }));

/** A site where the scoped command must be the one that ran, not the ambient FACTORY_CHECK. */
const assertScopedCheckRuns = (workflow: string, node: string) => {
	assert.equal(ranWithBothChecks(workflow, node), "scoped", `${workflow}'s ${node} ran the scoped check, not FACTORY_CHECK`);
};

/** A build's full-check site, where the ambient command must be the one that ran, never the scoped one. */
const assertAmbientCheckRuns = (workflow: string, node: string) => {
	assert.equal(ranWithBothChecks(workflow, node), "ambient", `${workflow}'s ${node} ran FACTORY_CHECK, never the scoped check_command`);
};

void test("a build's checks node runs the scoped check --input check_command gives it, not FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(buildScopedCheckNodes)) {for (const node of nodes) {assertScopedCheckRuns(workflow, node);}}
});

void test("a build's recheck runs FACTORY_CHECK, never the scoped check_command --input gives the Run", () => {
	for (const [workflow, nodes] of Object.entries(buildFullCheckNodes)) {for (const node of nodes) {assertAmbientCheckRuns(workflow, node);}}
});

void test("factory-task and factory-epic-review keep their one check: their check nodes run the scoped command, not FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(scopedCheckNodes)) {for (const node of nodes) {assertScopedCheckRuns(workflow, node);}}
});

/**
 * One check site of one core Workflow, run with FACTORY_CHECK and check_command both empty:
 * it must fail, naming the missing FACTORY_CHECK (fac-as77.27.1), because an empty check
 * command would otherwise pass without running anything (`sh -c ""` exits 0). A site where a
 * scoped check_command could still fill the check names that missing input too; a build's
 * recheck, which a scoped check_command never fills, names no check_command for the agent to
 * reach for in vain.
 */
const assertEmptyCheckFails = (workflow: string, node: string, scopedCheckMayFillIt: boolean) => {
	const run = makeRun();

	try {
		const result = run.node(workflow, node, { FACTORY_CHECK: "", INPUTS_CHECK_COMMAND: "" });
		const output = result.stdout + result.stderr;
		assert.notEqual(result.status, 0, `${workflow}'s ${node} fails when the check command is empty`);
		assert.match(output, /no FACTORY_CHECK in \.archon\/\.env/, `${workflow}'s ${node} names the missing FACTORY_CHECK`);

		if (scopedCheckMayFillIt) {
			assert.match(output, /check_command/, `${workflow}'s ${node} names the missing check_command input`);
		}
	} finally {
		run.remove();
	}
};

void test("a check node a scoped check_command may fill fails on an empty check, naming the missing FACTORY_CHECK and check_command", () => {
	for (const [workflow, nodes] of Object.entries({ ...buildScopedCheckNodes, ...scopedCheckNodes })) {for (const node of nodes) {assertEmptyCheckFails(workflow, node, true);}}
});

void test("a build's recheck fails on an empty FACTORY_CHECK, naming it and no check_command", () => {
	for (const [workflow, nodes] of Object.entries(buildFullCheckNodes)) {for (const node of nodes) {assertEmptyCheckFails(workflow, node, false);}}
});

/** The checked node whose prompt carries the marker a Workflow's flows file feeds. */
const markerNodes = { "factory-task": "task", "factory-build": "work" } satisfies Record<string, string>;

/** What the finishing check that a checked node's marker names prints, run as pi-flows runs it: in the worktree, with nothing of the Run's own in its environment. */
const finishingCheck = (run: Run, workflow: string, node: string, given: Record<string, string>): NodeOutcome => {
	const result = run.node(workflow, "prompts", given);
	assert.equal(result.status, 0, `${workflow}'s prompts: ${result.stderr}`);
	const prompts: unknown = JSON.parse(result.stdout);
	assert.ok(isStringRecord(prompts));
	const check = markerCheck(prompts, node);
	assert.ok(check, `${workflow}'s marker names a check`);
	const ran = spawnSync("sh", ["-c", check], { cwd: run.repo, encoding: "utf8", env: { HOME: run.home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR } });

	return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
};

void test("the check an agent must pass before it may finish is the scoped one, and FACTORY_CHECK when the Run was given none", () => {
	for (const [workflow, node] of Object.entries(markerNodes)) {
		for (const [scoped, expected] of [["printf scoped", /scoped/], ["", /ambient/]] as const) {
			const run = makeRun();

			try {
				const ran = finishingCheck(run, workflow, node, { FACTORY_CHECK: "printf ambient", INPUTS_CHECK_COMMAND: scoped });
				assert.equal(ran.status, 0, ran.stderr);
				assert.match(ran.stdout, expected, `${workflow} with check_command '${scoped}'`);
			} finally {
				run.remove();
			}
		}
	}
});

void test("a check that passed on this very tree is not run again, and one on a changed tree or a dirty worktree is", () => {
	for (const scoped of ["scoped", ""]) {
		const run = makeRun();

		try {
			const word = scoped || "ambient";
			const given = { FACTORY_CHECK: checkCommand("ambient", run.checkLog), INPUTS_CHECK_COMMAND: scoped && checkCommand("scoped", run.checkLog) };
			assert.equal(finishingCheck(run, "factory-build", "work", given).status, 0);
			assert.equal(run.ran(), word);

			const checks = run.node("factory-build", "checks", given);
			assert.match(checks.stdout, /^CHECKS PASSED\nskipped/);
			assert.equal(run.ran(), word, "the same tree and command");

			writeFileSync(join(run.repo, "two.txt"), "three\n");
			run.node("factory-build", "checks", given);
			run.node("factory-build", "checks", given);
			assert.equal(run.ran(), word.repeat(3), "a dirty worktree is checked each time");

			git(run.repo, ["commit", "-q", "-am", "three"]);
			run.node("factory-build", "checks", given);
			assert.equal(run.ran(), word.repeat(4), "another tree");
		} finally {
			run.remove();
		}
	}
});

void test("a check that failed is run again on the same tree", () => {
	const run = makeRun();

	try {
		const given = { FACTORY_CHECK: "false", INPUTS_CHECK_COMMAND: `${checkCommand("scoped", run.checkLog)}; exit 1` };
		assert.notEqual(finishingCheck(run, "factory-build", "work", given).status, 0);
		assert.match(run.node("factory-build", "checks", given).stdout, /^CHECKS FAILED/);
		assert.equal(run.ran(), "scopedscoped");
	} finally {
		run.remove();
	}
});

void test("a Bead check that failed while the Mac slept is run again, ends as passed, and says why", () => {
	const run = makeRun();

	try {
		const clock = sleepingMac(run.dir);
		const check = `${checkCommand("ran", run.checkLog)}; [ "$(cat '${run.checkLog}')" = ranran ] && seq 50 && exit; ${clock.sleeps(472)}; printf 'too slow'; exit 1`;
		const line = "run-check: the Mac slept 472 seconds during the check, which failed, so it is run again";
		const checked = run.node("factory-build", "recheck", { ...clock.env, FACTORY_CHECK: "false", FACTORY_BEAD_CHECK: check });

		assert.equal(checked.status, 0, checked.stdout);
		assert.equal(run.ran(), "ranran");
		assert.ok(checked.stdout.startsWith(`CHECKS PASSED\n${line}\n11\n`), checked.stdout);
		assert.ok(readFileSync(join(run.artifacts, "recheck-output"), "utf8").startsWith(`too slow\n${line}\n1\n`));
	} finally {
		run.remove();
	}
});

void test("a Bead check runs once when it fails without sleep or passes with it, and fails when its second run does", () => {
	const run = makeRun();

	try {
		const clock = sleepingMac(run.dir);
		const ran = checkCommand("r", run.checkLog);
		const recheck = (check: string) => run.node("factory-build", "recheck", { ...clock.env, FACTORY_CHECK: "false", FACTORY_BEAD_CHECK: check });

		assert.equal(recheck(`${ran}; exit 1`).status, 1);
		assert.equal(run.ran(), "r");
		assert.equal(recheck(`${ran}; ${clock.sleeps(472)}`).status, 0);
		assert.equal(run.ran(), "rr");
		assert.equal(recheck(`${ran}; [ "$(cat '${run.checkLog}')" = rrr ] && { ${clock.sleeps(472)}; exit 1; }; exit 3`).status, 3);
		assert.equal(run.ran(), "rrrr");
	} finally {
		run.remove();
	}
});

/** A build's landing nodes: `land`, and the gated build's held landing before its gate. Each runs bin/land. */
const buildLandingNodes = {
	"factory-build": ["land"],
} satisfies Record<string, Array<string>>;

/** `factory-task`'s landing node, which keeps that Workflow's one check. */
const taskLandingNodes = {
	"factory-task": ["land"],
} satisfies Record<string, Array<string>>;

void test("a build's landing runs FACTORY_CHECK on the squash through bin/land, never the scoped check_command the Run was given", () => {
	for (const [workflow, nodes] of Object.entries(buildLandingNodes)) {for (const node of nodes) {assertAmbientCheckRuns(workflow, node);}}
});

void test("factory-task keeps its one check at the landing: it runs the scoped command, not FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(taskLandingNodes)) {for (const node of nodes) {assertScopedCheckRuns(workflow, node);}}
});

/** One check or landing site of one core Workflow, run with no scoped input: the ambient check must be the one that ran. */
const assertAmbientCheckRunsWithNoInput = (workflow: string, node: string) => {
	assert.equal(
		ranCheck(workflow, node, (log) => ({ FACTORY_CHECK: checkCommand("ambient", log), INPUTS_CHECK_COMMAND: "" })),
		"ambient",
		`${workflow}'s ${node} ran the ambient FACTORY_CHECK when no input scopes it`,
	);
};

/** A check command that prints the base variables a Run names for it (fac-as77.58). */
const printBase = String.raw`printf '%s %s\n' "$FACTORY_BASE_BRANCH" "$FACTORY_BASE_COMMIT"`;

/**
 * The base words a check command printed at one site: `main` and the fixture
 * repository's main commit, the merge base of pm/work with main. Read from the
 * fixture with git, never recomputed the way the Workflow computes it.
 */
const fixtureBase = (run: Run): string => `main ${git(run.repo, ["rev-parse", "main"]).trim()}`;

/** Run one check node in a fresh repository, and read the base words its check printed. */
const assertNodeSeesFixtureBase = (workflow: string, node: string, given: Record<string, string>) => {
	const run = makeRun();

	try {
		const result = run.node(workflow, node, given);
		assert.equal(result.status, 0, `${workflow}'s ${node}: ${result.stderr}`);
		assert.ok(result.stdout.includes(fixtureBase(run)), `${workflow}'s ${node} printed its base branch and merge-base commit: ${result.stdout}`);
	} finally {
		run.remove();
	}
};

void test("a build's finishing check sees the Run's base branch and merge-base commit", () => {
	const run = makeRun();

	try {
		const ran = finishingCheck(run, "factory-build", "work", { FACTORY_CHECK: "printf ambient", ...scopedCheckEnv("factory-build", printBase) });
		assert.ok(ran.stdout.includes(fixtureBase(run)), ran.stdout);
	} finally {
		run.remove();
	}
});

void test("a build's checks node's full check sees the Run's base branch and merge-base commit", () => {
	for (const workflow of ["factory-build"]) {
		assertNodeSeesFixtureBase(workflow, "checks", { FACTORY_CHECK: printBase, INPUTS_CHECK_COMMAND: "" });
	}
});

void test("a build's checks node's scoped check sees the Run's base branch and merge-base commit", () => {
	for (const workflow of ["factory-build"]) {
		assertNodeSeesFixtureBase(workflow, "checks", { FACTORY_CHECK: "printf ambient", ...scopedCheckEnv(workflow, printBase) });
	}
});

void test("a build's recheck sees the Run's base branch and merge-base commit", () => {
	for (const workflow of ["factory-build"]) {
		assertNodeSeesFixtureBase(workflow, "recheck", { FACTORY_CHECK: printBase });
	}
});

void test("factory-task's checks see the Run's base branch and merge-base commit", () => {
	assertNodeSeesFixtureBase("factory-task", "checks", { FACTORY_CHECK: printBase, INPUTS_CHECK_COMMAND: "" });
});

/**
 * The environment bin/finish needs to write its Notice as factory-task's last node
 * runs it, the node workflows/factory/factory-task/factory-task.yaml writes: stand-ins
 * for bd, Archon and herdr first on PATH, an empty Beads store, and the Run's message
 * naming its Manager and Bead. Archon answers nothing, so no resume stamps a cutoff
 * on the notes.
 */
const finishEnv = (run: Run) => {
	const stubBin = join(run.dir, "stub-bin");
	mkdirSync(stubBin, { recursive: true });
	putStandInBd(stubBin);
	putProgram(join(stubBin, "herdr"), herdrStandIn);
	putProgram(join(stubBin, "archon"), "#!/bin/sh\nexit 0\n");
	const beadsFile = join(run.dir, "beads.json");
	writeFileSync(beadsFile, JSON.stringify({ beads: [] }));

	return {
		PATH: `${stubBin}:${process.env.PATH ?? ""}`,
		STAND_INS: stubBin,
		BD_STATE: beadsFile,
		ARGUMENTS: "pm-calc · fac-1",
		NODE_OUTCOMES_FILE: "",
	};
};

void test("a task whose base branch stands only on origin runs its check and leaves no no-commits note", () => {
	const run = makeRun();

	try {
		// The Run's one commit stands past origin's main, and no local main stands at all:
		// asking git for main..HEAD alone fails and prints nothing, which read as no commits.
		git(run.repo, ["branch", "-D", "main"]);

		const result = run.node("factory-task", "checks", {
			FACTORY_CHECK: checkCommand("ambient", run.checkLog),
			...scopedCheckEnv("factory-task", checkCommand("scoped", run.checkLog)),
		});

		assert.equal(result.status, 0, result.stdout + result.stderr);
		assert.equal(run.ran(), "scoped", "the checks step ran the check");
		assert.equal(existsSync(join(run.artifacts, "no-commits")), false, "no no-commits note says nothing changed");
	} finally {
		run.remove();
	}
});

void test("a task whose base branch stands neither here nor on origin fails naming the branch, leaves no no-commits note, and its Notice holds no --force", () => {
	const run = makeRun();

	try {
		git(run.repo, ["branch", "-D", "main"]);
		// The bare remote's HEAD stands on main, so it moves to the Run branch first:
		// a bare remote refuses to delete the branch its HEAD names.
		git(join(run.dir, "remote.git"), ["symbolic-ref", "HEAD", "refs/heads/pm/work"]);
		git(run.repo, ["push", "-q", "origin", ":main"]);
		git(run.repo, ["update-ref", "-d", "refs/remotes/origin/main"]);

		const result = run.node("factory-task", "checks", {
			FACTORY_CHECK: checkCommand("ambient", run.checkLog),
			...scopedCheckEnv("factory-task", checkCommand("scoped", run.checkLog)),
		});

		assert.notEqual(result.status, 0, "the checks step fails when the base branch cannot be read anywhere");
		assert.match(result.stdout + result.stderr, /base branch main/, "the failure names the base branch");
		assert.equal(existsSync(join(run.artifacts, "no-commits")), false, "no no-commits note says nothing changed");
		assert.equal(run.ran(), "", "the check did not run");
		// The Run then ends as this Run ended, at its last node: with no such note,
		// bin/finish earns no --force removal for a branch that may hold the only copy.
		const finish = run.node("factory-task", "tell-project-manager", finishEnv(run));
		assert.equal(finish.status, 0, finish.stdout + finish.stderr);
		const noticeFile = join(run.home, ".local", "share", "factory", "notices", "pm-calc.md");
		const notice = readFileSync(noticeFile, "utf8").replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, "");
		assert.doesNotMatch(notice, /finished without changing files/, "the Notice never says nothing changed");
		assert.doesNotMatch(notice, /--force/, "the Notice hands over no forced removal");
		assert.match(notice, /archon complete pm\/work\./, "the Notice gives the bare removal command");
	} finally {
		run.remove();
	}
});

void test("a task cut from origin's base branch leaves the no-commits note when the local base branch is behind origin's", () => {
	const run = makeRun();

	try {
		// Origin's main takes the Run tip, the local main stays one commit behind it, and
		// the Run branch stands at origin's tip with no commit of its own: against the
		// local main alone it would look one commit ahead.
		git(run.repo, ["push", "-q", "origin", "pm/work:main"]);
		git(run.repo, ["reset", "-q", "--hard", "origin/main"]);

		const result = run.node("factory-task", "checks", {
			FACTORY_CHECK: checkCommand("ambient", run.checkLog),
			...scopedCheckEnv("factory-task", checkCommand("scoped", run.checkLog)),
		});

		assert.equal(result.status, 0, result.stdout + result.stderr);
		assert.match(result.stdout, /CHECKS SKIPPED/, "the checks step says the check was skipped");
		assert.equal(run.ran(), "", "the check did not run");
		assert.equal(existsSync(join(run.artifacts, "no-commits")), true, "the no-commits note stands");
	} finally {
		run.remove();
	}
});

/**
 * Make the fixture's Run an adopting one, continuing a Run started from topic/base:
 * the environment its nodes get, and the base words they should name. Archon gives
 * that branch in $BASE_BRANCH and here fails every call, so a check that asked
 * Archon about the earlier Run would fail (fac-as77.177.7).
 */
const adoptFromTopicBase = (run: Run) => {
	git(run.repo, ["branch", "topic/base", "pm/work"]);
	const workTip = git(run.repo, ["rev-parse", "HEAD"]).trim();
	const adoptedDir = join(run.dir, "adopted", "parent-run");
	mkdirSync(adoptedDir, { recursive: true });
	const stubBin = join(run.dir, "stub-bin");
	mkdirSync(stubBin, { recursive: true });
	// An Archon that fails every call: the branch comes from $BASE_BRANCH alone.
	writeFileSync(join(stubBin, "archon"), "#!/bin/sh\necho 'archon: every call fails in this test' >&2\nexit 1\n", { mode: 0o755 });

	return {
		env: { PATH: `${stubBin}:${process.env.PATH ?? ""}`, ADOPTED_RUN_DIR: adoptedDir, BASE_BRANCH: "topic/base" },
		branch: "topic/base",
		commit: workTip,
	};
};

void test("an adopting Run's checks name the base of the Run it continues, not the project's default branch", () => {
	const run = makeRun();

	try {
		const adopted = adoptFromTopicBase(run);
		const checks = run.node("factory-build", "checks", { FACTORY_CHECK: printBase, INPUTS_CHECK_COMMAND: "", ...adopted.env });
		assert.equal(checks.status, 0, `the adopting checks: ${checks.stderr}`);
		assert.ok(checks.stdout.includes(`${adopted.branch} ${adopted.commit}`), `the adopting checks printed the continued Run's base: ${checks.stdout}`);
	} finally {
		run.remove();
	}
});

void test("an adopting Run's Flow check names the base of the Run it continues, not the project's default branch", () => {
	const run = makeRun();

	try {
		const adopted = adoptFromTopicBase(run);
		const ran = finishingCheck(run, "factory-build", "work", { FACTORY_CHECK: printBase, ...adopted.env });
		assert.ok(ran.stdout.includes(`${adopted.branch} ${adopted.commit}`), ran.stdout);
	} finally {
		run.remove();
	}
});

void test("the squash check sees the destination branch and the tip the squash is built on, moved after the Run started", () => {
	const run = makeRun();

	try {
		git(run.repo, ["checkout", "-q", "main"]);
		writeFileSync(join(run.repo, "three.txt"), "three\n");
		git(run.repo, ["add", "three.txt"]);
		git(run.repo, ["commit", "-q", "-m", "three"]);
		git(run.repo, ["push", "-q", "origin", "main"]);
		const movedTip = git(run.repo, ["rev-parse", "main"]).trim();
		git(run.repo, ["checkout", "-q", "pm/work"]);
		const result = run.node("factory-build", "land", { FACTORY_CHECK: printBase });
		assert.equal(result.status, 0, `the landing: ${result.stderr}`);
		const output = readFileSync(join(run.artifacts, "squash-check-output"), "utf8");
		assert.ok(output.includes(`main ${movedTip}`), `the squash check printed the destination and the tip it was built on: ${output}`);
	} finally {
		run.remove();
	}
});

type SlotHolder = {
	done: Promise<number | null>;
	/** Let the holder's stub check end, freeing the slot it holds. */
	release: () => void;
};

/**
 * Poll `holds` until it holds, giving up after `boundMs`. The bound is only a failure
 * deadline for a thing that never happens, never the proof: callers assert on what
 * holding — or, for a promise that settles, on its settling before the bound — let
 * them see, not on how long the polling took.
 */
const waitUntil = async (holds: () => boolean, boundMs: number): Promise<boolean> => {
	for (let waited = 0; waited < boundMs; waited += 25) {
		if (holds()) {return true;}

		await new Promise((resolve) => { setTimeout(resolve, 25); });
	}

	return holds();
};

/**
 * Hold this Run's one full-check slot (its Profile names FULL_CHECKS=1) with a stub full
 * check, resolving once the stub is running in the slot. The stub waits on a release file
 * rather than a clock, so it holds the slot for exactly as long as the test beside it
 * takes: the test releases it once the node it is watching has come to wait on the slot,
 * and the node then runs with no timed hold to outlast or fall short of.
 */
const holdTheSlot = async (run: Run): Promise<SlotHolder> => {
	const folder = dirname(run.checkLog);
	const started = join(folder, "holder-started");
	const releaseFile = join(folder, "holder-release");
	const holderArtifacts = join(folder, "holder-artifacts");
	mkdirSync(holderArtifacts, { recursive: true });

	const holderEnv: NodeJS.ProcessEnv = {
		...process.env,
		HOME: run.home,
		ARTIFACTS_DIR: holderArtifacts,
		WORKFLOW_ID: "holder-run",
	};

	// Nor does the holder inherit a node a Run that started these tests happened to
	// name: it is no node's check, and the site behind it names its own (fac-as77.73.2).
	delete holderEnv.FULL_CHECK_NODE;

	const done = new Promise<number | null>((resolve, reject) => {
		const child = spawn(join(root, "bin", "full-check"), ["holder check", `touch '${started}'; while [ ! -f '${releaseFile}' ]; do sleep 0.05; done`], {
			cwd: run.home,
			env: holderEnv,
		});

		child.on("error", reject);
		child.on("close", (status) => resolve(status));
	});

	const tookTheSlot = await waitUntil(() => existsSync(started), 5000);

	assert.ok(tookTheSlot, "the holder took the slot");

	return { done, release: () => { writeFileSync(releaseFile, ""); } };
};

/** Wait until this Run's own full check has written down that it waits for the held slot, so the holder is released on that and never on a clock. */
const untilCheckWaitsAtSlot = async (run: Run): Promise<void> => {
	const waits = await waitUntil(() => existsSync(join(run.artifacts, "full-check-events")) && fullCheckEvents(run.artifacts).some((line) => line.event === "waiting"), 10_000);

	assert.ok(waits, "no full check came to wait at the held slot");
};

/** Whether a promise settled within the bound, polling it rather than racing a timer that outlives the test. */
const settledWithin = async <T>(promise: Promise<T>, boundMs: number): Promise<boolean> => {
	let settled = false;
	void promise.then(() => { settled = true; }, () => { settled = true; });

	return waitUntil(() => settled, boundMs);
};

/**
 * Run one full-check site behind a held slot and return its outcome, releasing the
 * holder only once the site's own full check has come to wait at the slot. What the
 * caller asserts on afterwards is the site's own evidence of that wait — its waiting
 * line, or a landing's recorded waited time — never anything this helper observed
 * while the site was held.
 */
const runHeldFullCheckSite = async (run: Run, workflow: string, node: string, given: Record<string, string>): Promise<NodeOutcome> => {
	const holder = await holdTheSlot(run);

	try {
		const running = run.nodeAsync(workflow, node, given);

		await untilCheckWaitsAtSlot(run);
		holder.release();

		return await running.done;
	} finally {
		holder.release();
		await holder.done;
	}
};

/** The env for a site given no scoped check: the ambient FACTORY_CHECK alone. */
const ambientOnly = (log: string) => ({ FACTORY_CHECK: checkCommand("ambient", log), INPUTS_CHECK_COMMAND: "" });

/** The env for a site of a Workflow given a scoped check: the ambient FACTORY_CHECK beside the scoped one it must never run. */
const ambientWithScoped = (workflow: string) => (log: string) => ({ FACTORY_CHECK: checkCommand("ambient", log), ...scopedCheckEnv(workflow, checkCommand("scoped", log)) });

/**
 * Every site that runs a project's full check and shows its waiting line in the output
 * its node captures (fac-as77.44.2): a build's checks node given no scoped check,
 * recheck in both builds, factory-epic-review's recheck, and
 * factory-task's checks. Each runs the ambient FACTORY_CHECK — never a scoped
 * check_command a build was given. Bin/land's squash check through a build's land
 * node waits the same way but shows no waiting line on success, so it has its own
 * test below, asserting on the waited time its landing's record holds.
 */
const fullCheckSites = [
	{ workflow: "factory-build", node: "checks", given: ambientOnly },
	{ workflow: "factory-build", node: "recheck", given: ambientWithScoped("factory-build") },
	{ workflow: "factory-epic-review", node: "recheck", given: ambientOnly },
	{ workflow: "factory-task", node: "checks", given: ambientOnly },
];

/**
 * One full-check site, held behind another full check: the holder is released only once
 * this site's own full check has come to wait at the slot, and the waiting line its
 * captured output carries, naming the holder, is the proof. No test here measures the
 * wall clock.
 */
for (const site of fullCheckSites) {
	void test(`${site.workflow}'s ${site.node} waits for the full-check slot another full check holds, says so, then runs the full check`, async () => {
		const run = makeRun();

		try {
			const result = await runHeldFullCheckSite(run, site.workflow, site.node, site.given(run.checkLog));

			assert.equal(result.status, 0, `${site.workflow}'s ${site.node}: ${result.stderr}`);
			assert.equal(run.ran(), "ambient", `${site.workflow}'s ${site.node} ran the full check once the slot freed`);
			assert.match(result.stdout + result.stderr, /waiting for a free slot: .*held by holder check/, `${site.workflow}'s ${site.node} printed that it was waiting, and for the holder`);
		} finally {
			run.remove();
		}
	});
}

void test("factory-build's land waits for the full-check slot another full check holds, records the time it waited, then runs the full check", async () => {
	const run = makeRun();

	try {
		const given = ambientWithScoped("factory-build");
		const result = await runHeldFullCheckSite(run, "factory-build", "land", given(run.checkLog));

		assert.equal(result.status, 0, `factory-build's land: ${result.stderr}`);
		assert.equal(run.ran(), "ambient", "factory-build's land ran the full check once the slot freed");

		// Bin/land keeps a successful check's output to itself, so the waited time
		// full-check recorded in this Run's artifacts is the wait it can show.
		const timings = readFileSync(join(run.artifacts, "full-check-timings"), "utf8");
		const summary = /waited ([\d.]+)s, ran [\d.]+s/.exec(timings);

		assert.ok(summary, `the landing's full check recorded its waited and run times: ${timings}`);
		assert.ok(Number(summary[1]) > 0, `the landing's full check waited for the slot: waited ${summary[1]}s`);
	} finally {
		run.remove();
	}
});

/** The waiting and ended lines a site's full check left in its Run's artifacts, naming the node and label the site runs under, and saying the check passed. */
const assertWaitingAndEndedNameNode = (run: Run, where: string, node: string, label: string): void => {
	const lines = fullCheckEvents(run.artifacts);
	const waiting = lines.find((line) => line.event === "waiting");
	const ended = lines.find((line) => line.event === "ended");

	assert.ok(waiting, `${where} wrote a waiting line while it waited`);
	assert.equal(waiting.node, node, `${where} waiting line names ${node} as its node`);
	assert.equal(waiting.label, label, `${where} waiting line names its label`);
	assert.ok(ended, `${where} wrote an ended line when its check ended`);
	assert.equal(ended.node, node, `${where} ended line names ${node} as its node`);
	assert.equal(ended.label, label, `${where} ended line names its label`);
	assert.equal(ended.result, "passed", `${where} ended line says the check passed`);
};

for (const site of fullCheckSites) {
	void test(`${site.workflow}'s ${site.node} names ${site.node} as its node in the waiting and ended lines its check writes`, async () => {
		const run = makeRun();

		try {
			const result = await runHeldFullCheckSite(run, site.workflow, site.node, site.given(run.checkLog));
			assert.equal(result.status, 0, `${site.workflow}'s ${site.node}: ${result.stderr}`);
			assertWaitingAndEndedNameNode(run, `${site.workflow}'s ${site.node}`, site.node, site.node);
		} finally {
			run.remove();
		}
	});
}

/**
 * Every landing node whose squash check runs through bin/land behind the held slot,
 * derived from the landing maps above so a landing node added there is held here too:
 * a build's landings run the ambient FACTORY_CHECK beside the scoped check they must
 * never run, and factory-task's landing, keeping its one check, runs ambient alone.
 */
const landNodeSites = [
	...Object.entries(buildLandingNodes).flatMap(([workflow, nodes]) => nodes.map((node) => ({ workflow, node, given: ambientWithScoped(workflow) }))),
	...Object.entries(taskLandingNodes).flatMap(([workflow, nodes]) => nodes.map((node) => ({ workflow, node, given: ambientOnly }))),
];

for (const site of landNodeSites) {
	void test(`${site.workflow}'s ${site.node} names ${site.node} as its node in the waiting and ended lines its squash check writes`, async () => {
		const run = makeRun();

		try {
			const result = await runHeldFullCheckSite(run, site.workflow, site.node, site.given(run.checkLog));
			assert.equal(result.status, 0, `${site.workflow}'s ${site.node}: ${result.stderr}`);
			assert.equal(run.ran(), "ambient", `${site.workflow}'s ${site.node} ran the full check once the slot freed`);
			assertWaitingAndEndedNameNode(run, `${site.workflow}'s ${site.node} squash check`, site.node, "squash check");
		} finally {
			run.remove();
		}
	});
}

for (const workflow of ["factory-build"]) {
	void test(`${workflow}'s scoped check takes no full-check slot: it runs while another full check holds the slot`, async () => {
		const run = makeRun();
		let holder: SlotHolder | undefined;

		try {
			holder = await holdTheSlot(run);
			const running = run.nodeAsync(workflow, "checks", { FACTORY_CHECK: checkCommand("ambient", run.checkLog), ...scopedCheckEnv(workflow, checkCommand("scoped", run.checkLog)) });
			const ranWithoutSlot = await settledWithin(running.done, 10_000);

			if (!ranWithoutSlot) {
				holder.release();
				await running.done;
				assert.fail(`${workflow}'s scoped checks node waited for a slot a scoped check never takes`);
			}

			const result = await running.done;
			assert.equal(result.status, 0, `${workflow}'s checks: ${result.stderr}`);
			assert.equal(run.ran(), "scoped", `${workflow}'s scoped checks node ran the scoped check`);
			const holderState = await Promise.race([holder.done.then(() => "done"), Promise.resolve("holding")]);
			assert.equal(holderState, "holding", "the scoped check ran while the holder still held the slot, so it never waited for it");
		} finally {
			holder?.release();
			await holder?.done;
			run.remove();
		}
	});
}

/** A stand-in check that fails early, on both streams, and then prints fifty more lines: the failing line stands long before the last forty. */
const failingCheck = `printf 'FAILURE the early failing test\\n'; printf 'FAILURE a stderr line\\n' >&2; i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' "$i"; i=$((i+1)); done; exit 1`;

/** What a failed check step's saved whole output must hold, read back from the Run's artifacts. */
const assertWholeOutputSaved = (run: Run, outputName: string, where: string): void => {
	const saved = readFileSync(join(run.artifacts, outputName), "utf8");
	assert.match(saved, /FAILURE the early failing test/, `${where}: the saved file holds the failure the check printed first`);
	assert.match(saved, /FAILURE a stderr line/, `${where}: the saved file holds the check's error output too`);
	assert.match(saved, /output line 50\n/, `${where}: the saved file holds the last line the check printed`);
};

/** What a failed check step must not show, and must name, in the output its node prints. */
const assertStepShowsOnlyTheLastLines = (run: Run, outputName: string, stdout: string, where: string): void => {
	assert.doesNotMatch(stdout, /early failing test/, `${where}: the failure printed first is not among the lines shown`);
	assert.match(stdout, /output line 50/, `${where}: the last line the check printed is shown`);
	assert.ok(stdout.includes(`whole output is saved at ${join(run.artifacts, outputName)}`), `${where}: the step output names the file holding the whole output`);
	assert.ok(stdout.split("\n").filter(Boolean).length <= 44, `${where}: the step output stays short, at the last forty lines plus the line naming the saved file`);
};

for (const workflow of ["factory-build"]) {
	void test(`${workflow}'s scoped checks step saves the scoped check's whole output and shows only its last forty lines, naming the saved file`, () => {
		const run = makeRun();

		try {
			const result = run.node(workflow, "checks", { FACTORY_CHECK: checkCommand("ambient", run.checkLog), ...scopedCheckEnv(workflow, failingCheck) });
			assert.equal(result.status, 0, `${workflow}'s checks: ${result.stderr}`);
			assert.equal(run.ran(), "", `${workflow}'s checks ran the scoped check, not the ambient FACTORY_CHECK the saved output came from`);
			assert.match(result.stdout, /CHECKS FAILED/, `${workflow}'s checks says the scoped check failed`);
			assertStepShowsOnlyTheLastLines(run, "checks-output", result.stdout, `${workflow}'s scoped checks`);
			assertWholeOutputSaved(run, "checks-output", `${workflow}'s scoped checks`);
		} finally {
			run.remove();
		}
	});
}

/**
 * Every step that runs a Run's full check through bin/full-check: the builds' checks
 * (given no scoped check) and recheck, factory-epic-review's recheck,
 * factory-task's checks, and factory-resolver's checks. The checks step of a build
 * reports a failure and still succeeds, so the review reads it; factory-epic-review's
 * recheck likewise succeeds on a failed check, because the verdict step after it
 * settles that failure as a refusal (fac-as77.206.3) -- a stopped check alone fails
 * its node there. A build's recheck, factory-task's checks and the resolver's checks
 * fail their node.
 */
const fullCheckOutputSites = [
	{ workflow: "factory-build", node: "checks", output: "checks-output", nodeFails: false },
	{ workflow: "factory-build", node: "recheck", output: "recheck-output", nodeFails: true },
	{ workflow: "factory-epic-review", node: "recheck", output: "recheck-output", nodeFails: false },
	{ workflow: "factory-task", node: "checks", output: "checks-output", nodeFails: true },
	{ workflow: "factory-resolver", node: "checks", output: "checks-output", nodeFails: true },
];

for (const site of fullCheckOutputSites) {
	void test(`${site.workflow}'s ${site.node} step saves the check's whole output in the Run's artifacts and shows only its last forty lines, naming the saved file`, () => {
		const run = makeRun();

		try {
			const result = run.node(site.workflow, site.node, { FACTORY_CHECK: failingCheck, INPUTS_CHECK_COMMAND: "" });
			const where = `${site.workflow}'s ${site.node}`;

			if (site.nodeFails) {
				assert.notEqual(result.status, 0, `${where} fails when the check fails`);
			} else {
				assert.equal(result.status, 0, `${where}: ${result.stderr}`);

				if (site.workflow === "factory-build") {
					assert.match(result.stdout, /CHECKS FAILED/, `${where} says the check failed`);
				}
			}

			assertStepShowsOnlyTheLastLines(run, site.output, result.stdout, where);
			assertWholeOutputSaved(run, site.output, where);
		} finally {
			run.remove();
		}
	});
}

void test("factory-epic-review's recheck stopped with SIGTERM while its full check waits for a held slot says the check was stopped, saves its stopped result, and names the saved output", async () => {
	const run = makeRun();
	let holder: SlotHolder | undefined;

	try {
		holder = await holdTheSlot(run);
		const running = run.nodeAsync("factory-epic-review", "recheck", { FACTORY_CHECK: "printf ran", INPUTS_CHECK_COMMAND: "" });
		await untilCheckWaitsAtSlot(run);
		const record = readFileSync(join(run.artifacts, "full-check-events"), "utf8");
		assert.match(record, /"event": "waiting"/, "the recheck's full check wrote its waiting line while it waited");

		running.stop();
		const settled = await settledWithin(running.done, 10_000);
		assert.equal(settled, true, "the recheck ends once its full check is stopped");
		const result = await running.done;

		assert.notEqual(result.status, 0, "the recheck fails its node on a stopped check, though a failed check ends no node there");
		assert.match(result.stdout, /stopped/, "the recheck says the check was stopped, not that it failed");
		assert.equal(readFileSync(join(run.artifacts, "check-result"), "utf8"), "STOPPED\n", "the saved check result says the check was stopped, not that it failed");
		assert.equal(readFileSync(join(run.artifacts, "recheck-result"), "utf8"), "STOPPED\n", "the saved recheck result says the check was stopped");
		assert.equal(existsSync(join(run.artifacts, "recheck-output")), true, "the step's output file exists");
		const [ended] = fullCheckEvents(run.artifacts).filter((event) => event.event === "ended");
		assert.equal(ended.result, "stopped", "the full-check ended line says the check was stopped");
	} finally {
		holder?.release();
		await holder?.done;
		run.remove();
	}
});

void test("a full check a signal killed of its own reads as failed, not stopped: a check's 128-plus status is no sign of a stop", () => {
	const run = makeRun();

	try {
		// A check can exit with the same numbers a stopped helper does (128 plus a signal, or any
		// other nonzero status): only the helper's own stopped line says a stop, never the status.
		for (const [check, ended] of [["kill -9 $$", "SIGKILL"], ["exit 255", "255"]] as const) {
			const result = run.node("factory-build", "checks", { FACTORY_CHECK: check, INPUTS_CHECK_COMMAND: "" });

			assert.match(result.stdout, /CHECKS FAILED/, `a check ended by ${ended} reads as failed: ${result.stdout}`);
			assert.doesNotMatch(result.stdout, /CHECKS STOPPED/, `a check ended by ${ended} does not read as stopped`);
		}
	} finally {
		run.remove();
	}
});

void test("a scoped check can trap SIGTERM: the checks node ignores the termination signals only around its full-check call", () => {
	const run = makeRun();
	const ending = join(dirname(run.checkLog), "scoped-ending");

	try {
		// A shell that inherits an ignored signal cannot trap it, so a check that traps its own
		// SIGTERM and records which path it took reads the node shell's disposition exactly:
		// `term` when the signal is the shell's own to handle, `loop` when it was ignored on entry.
		const scoped = `trap 'printf term > "${ending}"; exit 7' TERM; kill -TERM $$; printf loop > "${ending}"`;
		const result = run.node("factory-build", "checks", { INPUTS_CHECK_COMMAND: scoped, FACTORY_CHECK: "" });

		assert.equal(result.status, 0, `factory-build's checks: ${result.stderr}`);
		assert.equal(readFileSync(ending, "utf8"), "term", "the scoped check traps SIGTERM, rather than inheriting an ignored one from the node shell");
	} finally {
		run.remove();
	}
});

void test("a Run given no check_command runs the ambient FACTORY_CHECK at every check and landing site, as before", () => {
	for (const [workflow, nodes] of Object.entries(buildScopedCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}

	for (const [workflow, nodes] of Object.entries(buildFullCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}

	for (const [workflow, nodes] of Object.entries(scopedCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}

	for (const [workflow, nodes] of Object.entries(buildLandingNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}

	for (const [workflow, nodes] of Object.entries(taskLandingNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
});

/** What a Run gets in a project that names both checks: each writes its word, and so does a command given to the Run, if any. */
const bothChecks = (run: Run, given = "") => {
	const stubs = join(run.dir, "beads-stub");
	mkdirSync(stubs, { recursive: true });
	git(run.repo, ["branch", "-f", "fac-9-epic", "main"]);
	git(run.repo, ["push", "-q", "origin", "fac-9-epic"]);
	// Beads, at the edge: the one open Epic, whose branch is the one this Run lands on.
	writeFileSync(join(stubs, "bd"), `#!/bin/sh\nprintf '%s\\n' '[{"id":"fac-9","issue_type":"epic","status":"open","labels":["epic-branch:fac-9-epic"]}]'\n`, { mode: 0o755 });

	return {
		PATH: `${stubs}:${process.env.PATH ?? ""}`,
		BASE_BRANCH: "fac-9-epic",
		FACTORY_CHECK: checkCommand("full,", run.checkLog),
		FACTORY_BEAD_CHECK: checkCommand("bead,", run.checkLog),
		INPUTS_CHECK_COMMAND: given && checkCommand(given, run.checkLog),
	};
};

/** Moves the Epic's branch a Run lands on, so its squash is a tree no check has seen. */
const moveTheBase = (run: Run): void => {
	git(run.repo, ["checkout", "-q", "fac-9-epic"]);
	writeFileSync(join(run.repo, "three.txt"), "three\n");
	git(run.repo, ["add", "three.txt"]);
	git(run.repo, ["commit", "-q", "-m", "three"]);
	git(run.repo, ["push", "-q", "origin", "fac-9-epic"]);
	git(run.repo, ["checkout", "-q", "pm/work"]);
};

/** Runs one step that must pass. */
const passes = (run: Run, workflow: string, node: string, given: Record<string, string>): void => {
	const result = run.node(workflow, node, given);
	assert.equal(result.status, 0, `${workflow}'s ${node}: ${result.stdout}${result.stderr}`);
};

for (const [workflow, node] of Object.entries(markerNodes)) {
	for (const [given, expected] of [["given,", "given,"], ["", "bead,"]]) {
		void test(`where the project names a Bead check, ${workflow}'s finish and its checks step each run ${given ? "the command given to the Run" : "the Bead check"}`, () => {
			const finish = makeRun();
			const checks = makeRun();

			try {
				assert.equal(finishingCheck(finish, workflow, node, bothChecks(finish, given)).status, 0);
				assert.equal(finish.ran(), expected);
				passes(checks, workflow, "checks", bothChecks(checks, given));
				assert.equal(checks.ran(), expected);
			} finally {
				finish.remove();
				checks.remove();
			}
		});
	}
}

for (const given of ["given,", ""]) {
	void test(`the Bead check judges a build after its reviews and, on an Epic's branch that has moved, its landing${given ? ", also when the Run was given a command" : ""}`, () => {
		const run = makeRun();

		try {
			const env = bothChecks(run, given);
			passes(run, "factory-build", "recheck", env);
			assert.equal(run.ran(), "bead,");
			moveTheBase(run);
			passes(run, "factory-build", "land", env);
			assert.equal(run.ran(), "bead,bead,");
		} finally {
			run.remove();
		}
	});
}

void test("factory-task's landing runs the command given to its Run, else the Bead check", () => {
	for (const [given, expected] of [["given,", "given,given,"], ["", "bead,bead,"]]) {
		const run = makeRun();

		try {
			const env = bothChecks(run, given);
			passes(run, "factory-task", "checks", env);
			moveTheBase(run);
			passes(run, "factory-task", "land", env);
			assert.equal(run.ran(), expected);
		} finally {
			run.remove();
		}
	}
});

void test("with nothing changed between them, a finish, every check and the landing run each command once", () => {
	const sites = [
		["factory-build", "", "bead,"],
		["factory-build", "given,", "given,bead,"],
		["factory-task", "", "bead,"],
		["factory-task", "given,", "given,"],
	] as const;

	for (const [workflow, given, expected] of sites) {
		const run = makeRun();

		try {
			const env = bothChecks(run, given);
			assert.equal(finishingCheck(run, workflow, markerNodes[workflow], env).status, 0);

			for (const node of workflow === "factory-build" ? ["checks", "recheck", "land"] : ["checks", "land"]) {passes(run, workflow, node, env);}

			assert.equal(run.ran(), expected, `${workflow}, given '${given}'`);
			assert.match(readFileSync(join(run.artifacts, "landing"), "utf8"), /pushed it, skipping the check because this tree and check command already passed/);
		} finally {
			run.remove();
		}
	}
});

void test("a landing on a branch that is no open Epic's runs the full check, though the project names a Bead check", () => {
	const run = makeRun();

	try {
		const env = bothChecks(run);
		writeFileSync(join(run.dir, "beads-stub", "bd"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
		passes(run, "factory-build", "land", env);
		assert.equal(run.ran(), "full,");
	} finally {
		run.remove();
	}
});

void test("an Epic's final review and the resolver run the full check, though the project names a Bead check", () => {
	for (const [workflow, node] of [["factory-epic-review", "recheck"], ["factory-resolver", "checks"]]) {
		const run = makeRun();

		try {
			passes(run, workflow, node, bothChecks(run));
			assert.equal(run.ran(), "full,", `${workflow}'s ${node}`);
		} finally {
			run.remove();
		}
	}
});

void test("a Bead check takes no full-check slot at any step or landing: it runs while a full check holds the slot", async () => {
	for (const [workflow, node] of [["factory-build", "checks"], ["factory-build", "recheck"], ["factory-build", "land"], ["factory-task", "checks"], ["factory-task", "land"]]) {
		const run = makeRun();
		const holder = await holdTheSlot(run);

		try {
			const running = run.nodeAsync(workflow, node, bothChecks(run));
			const ranWithoutSlot = await settledWithin(running.done, 10_000);
			holder.release();
			const result = await running.done;
			assert.ok(ranWithoutSlot, `${workflow}'s ${node} waited for the slot`);
			assert.equal(result.status, 0, result.stderr);
			assert.equal(run.ran(), "bead,");
		} finally {
			holder.release();
			await holder.done;
			run.remove();
		}
	}
});

void test("a Bead check that fails keeps the Bead from landing", () => {
	const run = makeRun();

	try {
		const env = bothChecks(run);
		const before = git(run.repo, ["ls-remote", "origin", "fac-9-epic"]);
		const failed = run.node("factory-build", "land", { ...env, FACTORY_BEAD_CHECK: failingCheck });
		assert.notEqual(failed.status, 0);
		assert.match(failed.stderr, /the check failed on the squashed tree/);
		assertWholeOutputSaved(run, "squash-check-output", "the landing");
		assert.equal(git(run.repo, ["ls-remote", "origin", "fac-9-epic"]), before, "nothing landed");
	} finally {
		run.remove();
	}
});

void test("a Bead check stopped with its Run keeps the Bead from landing, and the landing says it was stopped", async () => {
	const run = makeRun();

	try {
		const env = bothChecks(run);
		const before = git(run.repo, ["ls-remote", "origin", "fac-9-epic"]);
		const started = join(run.dir, "bead-check-started");
		const running = run.nodeAsync("factory-build", "land", { ...env, FACTORY_BEAD_CHECK: `touch '${started}'; sleep 30` });
		assert.ok(await waitUntil(() => existsSync(started), 10_000), "the Bead check started");
		running.stop();
		assert.ok(await settledWithin(running.done, 10_000), "the landing ends with its check");
		const stopped = await running.done;
		assert.notEqual(stopped.status, 0);
		assert.match(readFileSync(join(run.artifacts, "landing"), "utf8"), /the check was stopped before it finished/);
		assert.equal(git(run.repo, ["ls-remote", "origin", "fac-9-epic"]), before, "nothing landed");
	} finally {
		run.remove();
	}
});
