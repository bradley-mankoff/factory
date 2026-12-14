/**
 * A Run can be given a check scoped to its Bead with `--input check_command='<command>'`,
 * and every check site then runs that command instead of the project's ambient
 * `FACTORY_CHECK` (fac-1tw). The seam is the Run's shell nodes as the Workflow file writes
 * them: the test reads each node's `bash:` out of the real YAML, passes the Run the inputs
 * that YAML's `inputs:` block declares, the way Archon does, and runs the node in a real
 * repository with the real bin/land. The marker is not enough on its own: a Workflow that
 * drops the input fails this file even when node-prompts' marker test passes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
	writeFileSync(join(home, ".config", "factory", "profile"), 'LANDING=squash\nPROTECTED_TARGETS="calc"\n');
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

/** Every core Workflow's shell nodes that run the check: the checks node, and the recheck after the reviews. */
const checkNodes = {
	"factory-task": ["checks"],
	"factory-build": ["checks", "recheck"],
	"factory-build-gated": ["checks", "recheck"],
	"factory-epic-review": ["checks", "recheck"],
} satisfies Record<string, Array<string>>;

/**
 * One check site of one core Workflow, run for a Run given both an ambient check and the
 * scoped input: the scoped command must be the one that ran. Nothing looks inside the node
 * or bin/land: each check command writes its word to the Run's log.
 */
const assertScopedCheckRuns = (workflow: string, node: string) => {
	const run = makeRun();

	try {
		const ambient = checkCommand("ambient", run.checkLog);
		const result = run.node(workflow, node, { FACTORY_CHECK: ambient, ...scopedCheckEnv(workflow, checkCommand("scoped", run.checkLog)) });
		assert.equal(result.status, 0, `${workflow}'s ${node}: ${result.stderr}`);
		assert.equal(run.ran(), "scoped", `${workflow}'s ${node} ran the scoped check, not FACTORY_CHECK`);
	} finally {
		run.remove();
	}
};

void test("every core Workflow's check nodes run the command --input check_command gives it, not FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(checkNodes)) {for (const node of nodes) {assertScopedCheckRuns(workflow, node);}}
});

/**
 * An empty check must fail, not pass: `sh -c ""` exits 0, so a project with no
 * `FACTORY_CHECK` in `.archon/.env` and a Run given no `check_command` would
 * otherwise print a pass for a check that never ran. Every node that runs the
 * check exits nonzero and names the missing `FACTORY_CHECK` (fac-as77.27.1).
 */
/** One check site of one core Workflow, run with FACTORY_CHECK and check_command both empty: it must fail, naming each missing one. */
const assertEmptyCheckFails = (workflow: string, node: string) => {
	const run = makeRun();

	try {
		const result = run.node(workflow, node, { FACTORY_CHECK: "", INPUTS_CHECK_COMMAND: "" });
		const output = result.stdout + result.stderr;
		assert.notEqual(result.status, 0, `${workflow}'s ${node} fails when the check command is empty`);
		assert.match(output, /no FACTORY_CHECK in \.archon\/\.env/, `${workflow}'s ${node} names the missing FACTORY_CHECK`);
		assert.match(output, /check_command/, `${workflow}'s ${node} names the missing check_command input`);
	} finally {
		run.remove();
	}
};

void test("every core Workflow's check nodes fail on an empty check, naming the missing FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(checkNodes)) {for (const node of nodes) {assertEmptyCheckFails(workflow, node);}}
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

/** Every core Workflow's landing nodes, which check the change again before it lands. */
const landingNodes = {
	"factory-task": ["land"],
	"factory-build": ["land"],
	"factory-build-gated": ["land-hold", "land"],
} satisfies Record<string, Array<string>>;

void test("every core Workflow's landing checks the command --input check_command gives it, not FACTORY_CHECK", () => {
	for (const [workflow, nodes] of Object.entries(landingNodes)) {for (const node of nodes) {assertScopedCheckRuns(workflow, node);}}
});

void test("a factory-task Run with no check_command input uses the ambient FACTORY_CHECK at every check site", () => {
	const run = makeRun();

	try {
		const result = run.node("factory-task", "prompts", { FACTORY_CHECK: "printf ambient", INPUTS_CHECK_COMMAND: "" });
		assert.equal(result.status, 0, result.stderr);
		const parsed: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsed)) {
			throw new Error("the prompts did not print a prompt map");
		}

		const prompts = parsed;
		assert.equal(markerCheck(prompts, "task"), "printf ambient", "the marker names the ambient check when no input scopes it");
	} finally {
		run.remove();
	}

	for (const node of ["checks", "land"]) {
		const run = makeRun();

		try {
			const result = run.node("factory-task", node, { FACTORY_CHECK: checkCommand("ambient", run.checkLog), INPUTS_CHECK_COMMAND: "" });
			assert.equal(result.status, 0, `${node}: ${result.stderr}`);
			assert.equal(run.ran(), "ambient", `${node} ran the ambient FACTORY_CHECK when no input scopes it`);
		} finally {
			run.remove();
		}
	}
});
