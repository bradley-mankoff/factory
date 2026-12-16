/**
 * A build Run can be given a check scoped to its Bead with `--input check_command='<command>'`:
 * the work node's `check-passes` Flow check (named in its marker) and the checks node then run
 * that scoped command, while recheck and the landing through bin/land always run the project's
 * full ambient `FACTORY_CHECK`, never the scoped one (fac-as77.44.1). A build Run given no
 * `check_command` runs the full check at every site, as it did before. `factory-task` keeps its
 * one check, as does `factory-epic-review` for now: at every site the scoped command replaces
 * `FACTORY_CHECK` there (fac-1tw). The seam is the Run's shell nodes as the Workflow file writes
 * them: the test reads each node's `bash:` out of the real YAML, passes the Run the inputs
 * that YAML's `inputs:` block declares, the way Archon does, and runs the node in a real
 * repository with the real bin/land. The marker is not enough on its own: a Workflow that
 * drops the input fails this file even when node-prompts' marker test passes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

const yamlOf = (workflow: string) => join(root, "workflows", "factory", workflow, `${workflow}.yaml`);

/**
 * The shell Archon runs for one node of a core Workflow, dedented from its YAML: a
 * `bash: |` block runs to the next line the Workflow writes at its own level, and a
 * one-line `bash:` is a single-quoted scalar.
 */
const nodeBash = (workflow: string, id: string): string => {
	const lines = readFileSync(yamlOf(workflow), "utf8").split("\n");
	const start = lines.indexOf(`  - id: ${id}`);
	assert.ok(start >= 0, `${workflow} has a ${id} node`);
	let bash = start + 1;

	while (bash < lines.length && !lines[bash].startsWith("  - id: ") && !lines[bash].startsWith("    bash:")) {bash++;}
	assert.ok(lines[bash]?.startsWith("    bash:"), `${workflow}'s ${id} node runs a bash command`);
	const scalar = lines[bash].slice("    bash:".length).trim();

	if (scalar !== "|") {return scalar.replace(/^'/, "").replace(/'$/, "");}
	const body: Array<string> = [];

	// A block's blank lines are empty rather than indented, so only a line with text at or
	// left of the Workflow's own level ends it.
	for (const line of lines.slice(bash + 1)) {
		if (line.trim() !== "" && !line.startsWith("      ")) {break;}
		body.push(line.slice(6));
	}

	return body.join("\n");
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

type Run = {
	checkLog: string;
	/** The temporary HOME whose Profile and slot folder a node's full check takes its slot from. */
	home: string;
	/** Run one shell node of a core Workflow the way Archon does: its own bash, in the Run's repo. */
	node: (workflow: string, id: string, env: Record<string, string>) => { status: number | null; stdout: string; stderr: string };
	/** Which check command ran, one word per run. */
	ran: () => string;
	remove: () => void;
};

/**
 * One Run: a temporary home with the Factory's helpers where a Workflow finds them, a
 * Profile that lands by squash, and a real repository whose branch has a commit to check
 * and land. The check commands write their word to `checkLog`, so a test reads which one
 * a node ran without looking inside the node or bin/land.
 */
const makeRun = (): Run => {
	const dir = realpathSync(scratchDir("factory-check-command-"));
	const home = join(dir, "home");
	const repo = join(dir, "calc");
	const remote = join(dir, "remote.git");
	const artifacts = join(dir, "artifacts");
	const checkLog = join(dir, "check.log");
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

	return {
		checkLog,
		home,
		node: (workflow, id, given) => {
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
			// The Run this test shapes adopts nothing, so it must not inherit the folder of
			// whatever Run started the shell the tests run in (fac-02k).
			delete env.ADOPTED_RUN_DIR;
			const result = spawnSync("bash", ["-c", nodeBash(workflow, id)], { cwd: repo, encoding: "utf8", env: { ...env, ...given } });

			return { status: result.status, stdout: result.stdout, stderr: result.stderr };
		},
		ran: () => (existsSync(checkLog) ? readFileSync(checkLog, "utf8") : ""),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

/** A build's checks node, which runs the Run's scoped check when one is given. */
const buildScopedCheckNodes = {
	"factory-build": ["checks"],
	"factory-build-gated": ["checks"],
} satisfies Record<string, Array<string>>;

/** A build's recheck node, which always runs the project's full check. */
const buildFullCheckNodes = {
	"factory-build": ["recheck"],
	"factory-build-gated": ["recheck"],
} satisfies Record<string, Array<string>>;

/**
 * The check sites of the Workflows that keep their one check: `factory-task`, and
 * `factory-epic-review` until its own Bead scopes it. At each, a scoped `check_command`
 * stands in for `FACTORY_CHECK`.
 */
const scopedCheckNodes = {
	"factory-task": ["checks"],
	"factory-epic-review": ["checks", "recheck"],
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
		} else {
			assert.doesNotMatch(output, /check_command/, `${workflow}'s ${node} does not name check_command: a scoped check never fills the full check there`);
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
const markerNodes = { "factory-task": "task", "factory-build": "work", "factory-build-gated": "work" } satisfies Record<string, string>;

void test("every core Workflow's prompts node names the command --input check_command gives it in the checked node's marker", () => {
	for (const [workflow, node] of Object.entries(markerNodes)) {
		const run = makeRun();

		try {
			const result = run.node(workflow, "prompts", { FACTORY_CHECK: "printf ambient", ...scopedCheckEnv(workflow, "printf scoped") });
			assert.equal(result.status, 0, `${workflow}'s prompts node: ${result.stderr}`);
			const parsed: unknown = JSON.parse(result.stdout);

			if (!isStringRecord(parsed)) {
				throw new Error(`${workflow}'s prompts did not print a prompt map`);
			}

			const prompts = parsed;
			assert.equal(markerCheck(prompts, node), "printf scoped", `${workflow}'s marker names the scoped check`);
		} finally {
			run.remove();
		}
	}
});

/** A build's landing nodes: `land`, and the gated build's held landing before its gate. Each runs bin/land. */
const buildLandingNodes = {
	"factory-build": ["land"],
	"factory-build-gated": ["land-hold", "land"],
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

void test("a Run given no check_command names the ambient FACTORY_CHECK in its checked node's marker", () => {
	for (const [workflow, node] of Object.entries(markerNodes)) {
		const run = makeRun();

		try {
			const result = run.node(workflow, "prompts", { FACTORY_CHECK: "printf ambient", INPUTS_CHECK_COMMAND: "" });
			assert.equal(result.status, 0, `${workflow}'s prompts: ${result.stderr}`);
			const parsed: unknown = JSON.parse(result.stdout);

			if (!isStringRecord(parsed)) {
				throw new Error(`${workflow}'s prompts did not print a prompt map`);
			}

			const prompts = parsed;
			assert.equal(markerCheck(prompts, node), "printf ambient", `${workflow}'s marker names the ambient check when no input scopes it`);
		} finally {
			run.remove();
		}
	}
});

/**
 * Hold this Run's one full-check slot (its Profile names FULL_CHECKS=1) with a stub full
 * check, resolving once a node run beside it can only proceed by waiting for the slot.
 * The hold ends when the stub's sleep does, a couple of seconds on.
 */
const holdTheSlot = async (run: Run): Promise<{ done: Promise<number | null> }> => {
	const started = join(dirname(run.checkLog), "holder-started");
	const done = new Promise<number | null>((resolve, reject) => {
		const child = spawn(join(root, "bin", "full-check"), ["holder check", `touch '${started}'; sleep 2`], {
			cwd: run.home,
			env: { ...process.env, HOME: run.home, WORKFLOW_ID: "holder-run" },
		});
		child.on("error", reject);
		child.on("close", (status) => resolve(status));
	});
	for (let waited = 0; waited < 5000 && !existsSync(started); waited += 25) {
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	assert.ok(existsSync(started), "the holder took the slot");

	return { done };
};

/** The env for a site given no scoped check: the ambient FACTORY_CHECK alone. */
const ambientOnly = (log: string): Record<string, string> => ({ FACTORY_CHECK: checkCommand("ambient", log), INPUTS_CHECK_COMMAND: "" });

/** The env for a site of a Workflow given a scoped check: the ambient FACTORY_CHECK beside the scoped one it must never run. */
const ambientWithScoped = (workflow: string) => (log: string): Record<string, string> => ({ FACTORY_CHECK: checkCommand("ambient", log), ...scopedCheckEnv(workflow, checkCommand("scoped", log)) });

/**
 * Every site that runs a project's full check (fac-as77.44.2): a build's checks node given
 * no scoped check, recheck in both builds, factory-epic-review's checks and recheck,
 * factory-task's checks, and bin/land's squash check through a build's land node. Each
 * runs the ambient FACTORY_CHECK — never a scoped check_command a build was given.
 */
const fullCheckSites = [
	{ workflow: "factory-build", node: "checks", given: ambientOnly },
	{ workflow: "factory-build", node: "recheck", given: ambientWithScoped("factory-build") },
	{ workflow: "factory-build-gated", node: "checks", given: ambientOnly },
	{ workflow: "factory-build-gated", node: "recheck", given: ambientWithScoped("factory-build-gated") },
	{ workflow: "factory-epic-review", node: "checks", given: ambientOnly },
	{ workflow: "factory-epic-review", node: "recheck", given: ambientOnly },
	{ workflow: "factory-task", node: "checks", given: ambientOnly },
	{ workflow: "factory-build", node: "land", given: ambientWithScoped("factory-build") },
];

void test("every full-check site waits for the Mac's full-check slot while another full check holds it, then runs the full check", async () => {
	for (const site of fullCheckSites) {
		const run = makeRun();

		try {
			const holder = await holdTheSlot(run);
			const began = Date.now();
			const result = run.node(site.workflow, site.node, site.given(run.checkLog));
			const elapsed = Date.now() - began;
			await holder.done;
			assert.equal(result.status, 0, `${site.workflow}'s ${site.node}: ${result.stderr}`);
			assert.ok(elapsed >= 1000, `${site.workflow}'s ${site.node} waited for the held slot instead of running at once (${elapsed}ms)`);
			assert.equal(run.ran(), "ambient", `${site.workflow}'s ${site.node} ran the full check once the slot freed`);
		} finally {
			run.remove();
		}
	}
});

void test("a build's scoped check takes no full-check slot: it runs at once while another full check holds the slot", async () => {
	for (const workflow of ["factory-build", "factory-build-gated"]) {
		const run = makeRun();

		try {
			const holder = await holdTheSlot(run);
			const began = Date.now();
			const result = run.node(workflow, "checks", { FACTORY_CHECK: checkCommand("ambient", run.checkLog), ...scopedCheckEnv(workflow, checkCommand("scoped", run.checkLog)) });
			const elapsed = Date.now() - began;
			await holder.done;
			assert.equal(result.status, 0, `${workflow}'s checks: ${result.stderr}`);
			assert.ok(elapsed < 1000, `${workflow}'s scoped checks node did not wait for the slot (${elapsed}ms)`);
			assert.equal(run.ran(), "scoped", `${workflow}'s scoped checks node ran the scoped check`);
		} finally {
			run.remove();
		}
	}
});

void test("a Run given no check_command runs the ambient FACTORY_CHECK at every check and landing site, as before", () => {
	for (const [workflow, nodes] of Object.entries(buildScopedCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
	for (const [workflow, nodes] of Object.entries(buildFullCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
	for (const [workflow, nodes] of Object.entries(scopedCheckNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
	for (const [workflow, nodes] of Object.entries(buildLandingNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
	for (const [workflow, nodes] of Object.entries(taskLandingNodes)) {for (const node of nodes) {assertAmbientCheckRunsWithNoInput(workflow, node);}}
});
