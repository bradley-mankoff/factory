/**
 * bin/node-prompts puts a Flows marker in each checked node's prompt (fac-qpv.3.1). The
 * marker is the line the pi-flows package reads when an agent tries to finish (fac-qpv.8.1).
 * Its fields are the node, the folders and the optional check: nothing ever read the Bead the
 * marker once carried, and the package's parser no longer knows it (fac-s4s).
 * The seam is the script's output for a Workflow folder; nothing here looks inside it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** The prompt key of a node, which spells the node's dashes as underscores. */
const markerKey = (node: string) => `marker_${node.replaceAll("-", "_")}`;

/** A guard that checks parsed prompts before the test reads their markers. */
function isStringRecord(value: unknown): value is Record<string, string> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A marker read back out of the script's output. */
const marker = (prompts: Record<string, string>, node: string): Record<string, string> => {
	const parsed: unknown = JSON.parse(prompts[markerKey(node)].slice("FLOWS ".length));

	if (!isStringRecord(parsed)) {
		throw new Error("node-prompts did not print a marker map");
	}

	return parsed;
};

void test("bin/node-prompts puts a marker naming the node, folders and check in each checked node's prompt, and no Bead", () => {
	const dir = scratchDir("factory-node-prompts-");

	try {
		const workflow = join(dir, "workflows", "factory", "build");
		const flows = join(workflow, "flows");
		const artifacts = join(dir, "artifacts");
		mkdirSync(flows, { recursive: true });
		mkdirSync(artifacts, { recursive: true });
		writeFileSync(join(workflow, "build.yaml"), "nodes:\n  - id: work\n  - id: spec\n");
		writeFileSync(join(flows, "work"), "changed-files\n");
		writeFileSync(join(flows, "spec"), "check-passes\n");

		const result = spawnSync(join(root, "bin", "node-prompts"), [workflow], {
			encoding: "utf8",
			env: {
				...process.env,
				ARGUMENTS: "pm-factory · fac-qpv.3.1",
				ARTIFACTS_DIR: artifacts,
				FACTORY_CHECK: "python3 -m unittest",
				FACTORY_BASE_BRANCH: "",
				FACTORY_BASE_COMMIT: "",
			},
		});

		assert.equal(result.status, 0, result.stderr);
		const parsedPrompts: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsedPrompts)) {
			throw new Error("node-prompts did not print a prompt map");
		}

		const prompts = parsedPrompts;
		assert.deepEqual(
			{
				marker_work: marker(prompts, "work"),
				marker_spec: marker(prompts, "spec"),
			},
			{
				// The Run's message names a Bead, and the marker still carries none: the parser
				// dropped the field, and a marker is shorter for it (fac-s4s).
				marker_work: {
					node: "work",
					flows: realpathSync(flows),
					artifacts,
					check: "python3 -m unittest",
				},
				marker_spec: {
					node: "spec",
					flows: realpathSync(flows),
					artifacts,
					check: "python3 -m unittest",
				},
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

void test("bin/node-prompts prefixes the marker's check with the base variables its Run names, so the Flow check sees them", () => {
	const folder = makeWorkflow("nodes:\n  - id: work\n", { work: "check-passes\n" });

	try {
		const result = runNodePrompts(folder.workflow, {
			FACTORY_CHECK: "python3 -m unittest",
			FACTORY_BASE_BRANCH: "main",
			FACTORY_BASE_COMMIT: "abc123",
		});

		assert.equal(result.status, 0, result.stderr);
		const parsedPrompts: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsedPrompts)) {
			throw new Error("node-prompts did not print a prompt map");
		}

		assert.equal(
			marker(parsedPrompts, "work").check,
			"export FACTORY_BASE_BRANCH=main FACTORY_BASE_COMMIT=abc123; python3 -m unittest",
			"the marker's check carries the base the Run named for it (fac-as77.58)",
		);
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

/** A temporary Workflow folder: its YAML, its flows files, and nothing else. */
const makeWorkflow = (yaml: string, flowsFiles: Record<string, string>) => {
	const dir = realpathSync(scratchDir("factory-node-prompts-"));
	const workflow = join(dir, "workflows", "factory", "build");
	const flows = join(workflow, "flows");
	mkdirSync(flows, { recursive: true });
	writeFileSync(join(workflow, "build.yaml"), yaml);

	for (const [name, checks] of Object.entries(flowsFiles)) {writeFileSync(join(flows, name), checks);}

	return { dir, workflow };
};

/** The script's answer for a Workflow, with a Run's artifacts folder unless the test says otherwise. */
const runNodePrompts = (workflow: string, env: NodeJS.ProcessEnv = {}) =>
	spawnSync(join(root, "bin", "node-prompts"), [workflow], {
		encoding: "utf8",
		// A Run that started these tests names its own base for its checks (fac-as77.58);
		// spawn leaves an undefined variable out, so only `env` names one here.
		env: { ...process.env, FACTORY_BASE_BRANCH: undefined, FACTORY_BASE_COMMIT: undefined, ARTIFACTS_DIR: join(workflow, "artifacts"), ...env },
	});

/** The marker prompt keys the script printed, which a session outside a Run gets none of. */
const markersOf = (prompts: Record<string, string>) => Object.keys(prompts).filter((key) => key.startsWith("marker_"));

void test("a call outside a Run prints no marker and says why, so the package leaves the session alone", () => {
	// A Run names its artifacts folder in the environment, always as an absolute path. Without
	// one this is not a Run's prompt, and a marker would keep a start tree in a folder outside
	// any Run, or run a node's checks against nothing (fac-3xv).
	const folder = makeWorkflow("nodes:\n  - id: work\n  - id: spec\n", { work: "changed-files\n", spec: "check-passes\n" });

	try {
		const result = runNodePrompts(folder.workflow, { ARTIFACTS_DIR: "" });
		assert.equal(result.status, 0, result.stderr);
		const parsedPrompts: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsedPrompts)) {
			throw new Error("node-prompts did not print a prompt map");
		}

		const prompts = parsedPrompts;
		assert.deepEqual(markersOf(prompts), [], "no node outside a Run carries a marker");
		assert.match(result.stderr, /no marker/, "the node says why it printed none");
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

void test("a relative artifacts folder fails the prompts node, naming it, rather than print a marker naming a folder outside the Run", () => {
	// The bug's own input: a session that read a placeholder marker took `...` for the Run's
	// artifacts folder and kept a start tree in a folder named `...` (fac-3xv).
	const folder = makeWorkflow("nodes:\n  - id: work\n", { work: "changed-files\n" });

	try {
		const result = runNodePrompts(folder.workflow, { ARTIFACTS_DIR: "..." });
		assert.notEqual(result.status, 0, "the node fails rather than print a marker naming a folder outside the Run");
		assert.match(result.stderr, /ARTIFACTS_DIR is \.\.\./, "the node names the folder it was given");
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

void test("bin/node-prompts fails, naming the flows file, when a flows file names no node", () => {
	const folder = makeWorkflow("nodes:\n  - id: look-a\n", { looks: "changed-files\n" });

	try {
		const result = runNodePrompts(folder.workflow);
		assert.notEqual(result.status, 0, "the prompts node fails rather than let the node run with no checks");
		assert.match(result.stderr, /flows\/looks names no node/);
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

void test("bin/node-prompts fails, naming the Workflow file, when a prompt asks for a marker no flows file produces", () => {
	const folder = makeWorkflow("nodes:\n  - id: work\n    prompt: |\n      $prompts.output.marker_works\n", {
		work: "changed-files\n",
	});

	try {
		const result = runNodePrompts(folder.workflow);
		assert.notEqual(result.status, 0, "the prompts node fails rather than leave the prompt's marker empty");
		assert.match(result.stderr, /build\.yaml asks for \$prompts\.output\.marker_works/);
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

void test("bin/node-prompts fails when a prompt names its marker with a dash", () => {
	const folder = makeWorkflow("nodes:\n  - id: work\n  - id: look-a\n    prompt: |\n      $prompts.output.marker_look-a\n", {
		work: "changed-files\n",
		"look-a": "changed-files\n",
	});

	try {
		const result = runNodePrompts(folder.workflow);
		assert.notEqual(result.status, 0, "a dash-spelled marker key does not exist, so the prompts node fails");
		assert.match(result.stderr, /marker_look-a/);
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

void test("bin/node-prompts matches a flows file to a node spelled with an underscore", () => {
	const folder = makeWorkflow("nodes:\n  - id: look-a\n    prompt: |\n      $prompts.output.marker_look_a\n", {
		look_a: "changed-files\n",
	});

	try {
		const result = runNodePrompts(folder.workflow);
		assert.equal(result.status, 0, result.stderr);
		const parsedPrompts: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsedPrompts)) {
			throw new Error("node-prompts did not print a prompt map");
		}

		const prompts = parsedPrompts;
		assert.equal(marker(prompts, "look-a").node, "look_a");
	} finally {
		rmSync(folder.dir, { recursive: true, force: true });
	}
});

/** The two core builds, which carry the work node an adopting Run continues. */
const builds = ["factory-build", "factory-build-gated"];

/** The ADOPTED_RUN_DIR of a Run that adopts one; bin/node-prompts asks only whether it is set. */
const adoptedRunDir = "/tmp/an-adopted-runs-artifacts";

/**
 * A build Workflow's prompts as its Run's prompts node prints them. Archon gives a Run that
 * adopts nothing an empty ADOPTED_RUN_DIR, so every call states the Run the test means.
 */
const corePrompts = (name: string, adoptedDir = ""): Record<string, string> => {
	const env: NodeJS.ProcessEnv = { ...process.env, ADOPTED_RUN_DIR: adoptedDir };
	const result = spawnSync(join(root, "bin", "node-prompts"), [join(root, "workflows", "factory", name)], { encoding: "utf8", env });
	assert.equal(result.status, 0, result.stderr);

	const parsedPrompts: unknown = JSON.parse(result.stdout);

	if (!isStringRecord(parsedPrompts)) {
		throw new Error("node-prompts did not print a prompt map");
	}

	return parsedPrompts;
};

/** An adopting Run's work prompt as one line: a prompt wraps its lines, so a sentence may break. */
const adoptedWork = (name: string): string => corePrompts(name, adoptedRunDir).work.replaceAll(/\s+/g, " ");

void test("an adopting build Run's work prompt says it is a second pass and sends the agent to the withholding review on the Bead", () => {
	for (const name of builds) {
		const work = adoptedWork(name);
		assert.match(work, /This is a second pass/, `${name}'s work prompt names the pass`);
		assert.match(work, /a review withheld approval of it/, `${name}'s work prompt names the withholding review`);
		assert.match(work, /read that review in the comments on the Bead below/, `${name}'s work prompt sends the agent to the review first`);
		assert.match(work, /Do not redo work that already stands/, `${name}'s work prompt keeps the work that stands`);
	}
});

void test("an adopting build Run's work prompt sends a finding it judges wrong to a Bead comment and the final message, not a commit message", () => {
	for (const name of builds) {
		const work = adoptedWork(name);
		// A pass that changes no file makes no commit, so a reason kept for a commit message is lost.
		assert.match(work, /on a second pass there may be no commit to carry it/, `${name}'s work prompt says why a commit message will not hold a wrong finding`);
		assert.match(
			work,
			/say why in a comment on the Bead \(`bd comments add <bead id>`\) and in your final message/,
			`${name}'s work prompt names where a wrong finding's reason goes`,
		);
	}
});

void test("an adopting build Run's work prompt says a pass whose findings are all wrong changes no files and ends at work-finished", () => {
	for (const name of builds) {
		const work = adoptedWork(name);
		assert.match(work, /When every finding is wrong, change no files and say so/, `${name}'s work prompt lets an all-wrong pass change nothing`);
		assert.match(work, /the changed-files check then fails,\s*the Run ends at work-finished/, `${name}'s work prompt says where an all-wrong pass ends`);
		assert.match(work, /that ending goes to its Epic Owner to judge/, `${name}'s work prompt says who judges that ending (fac-as77.81.7)`);
	}
});

void test("an adopting build Run's work prompt says a pass whose work on the branch was never reviewed changes nothing and its reviews run on the work that stands (fac-as77.103)", () => {
	for (const name of builds) {
		const work = adoptedWork(name);
		assert.match(work, /When the work standing on the branch was never reviewed/, `${name}'s work prompt names work no review judged`);
		assert.match(work, /there is no review of that work to read: change no files, say the work stands\s*as committed/, `${name}'s work prompt lets that pass change nothing`);
		assert.match(work, /the changed-files failure is spent at work-finished because the branch\s*already differs from its base, so the reviews run on that work/, `${name}'s work prompt says the reviews run on the work that stands (fac-as77.103)`);
	}
});

void test("a build Run without --adopt gets the work prompt as it was before, the work convention alone", () => {
	const convention = readFileSync(join(root, "prompts", "work.md"), "utf8");

	for (const name of builds) {
		assert.equal(corePrompts(name).work, convention, `${name}'s work prompt carries no second-pass words`);
	}
});

void test("both build Workflows' work nodes take their prompt from the prompts node, so an adopting Run's second-pass words reach the agent", () => {
	for (const name of builds) {
		const yaml = readFileSync(join(root, "workflows", "factory", name, `${name}.yaml`), "utf8");
		const work = yaml.split(/\n(?= {2}- id: )/).find((node) => node.startsWith("  - id: work\n"));
		assert.ok(work, `${name} has a work node`);
		assert.match(work, /\$prompts\.output\.work/, `${name}'s work node prompt starts from the work convention`);
	}
});

void test("every core Workflow's marker names the node Archon runs", () => {
	// The checked nodes of each core Workflow, as its YAML declares them (fac-wtw).
	const checkedNodes = {
		"factory-build": ["work"],
		"factory-build-gated": ["work"],
		"factory-research": ["combine", "look-a", "look-b"],
		"factory-task": ["task"],
	} satisfies Record<string, Array<string>>;

	for (const [name, nodes] of Object.entries(checkedNodes)) {
		const result = runNodePrompts(join(root, "workflows", "factory", name));
		assert.equal(result.status, 0, `${name}: ${result.stderr}`);
		const parsedPrompts: unknown = JSON.parse(result.stdout);

		if (!isStringRecord(parsedPrompts)) {
			throw new Error("node-prompts did not print a prompt map");
		}

		const prompts = parsedPrompts;
		assert.deepEqual(markersOf(prompts).sort(), nodes.map(markerKey).sort(), `${name}'s markers`);

		for (const node of nodes) {
			assert.equal(marker(prompts, node).node, node, `${name}'s marker names the node Archon runs`);
		}
	}
});

void test("the work and task prompts teach sizing a call cheaply before running it and querying a stored result by matched lines, and never teach delegation to a Scout (fac-as77.130.3)", () => {
	const prompts: Array<[string, string]> = [
		["factory-build work", corePrompts("factory-build").work.replaceAll(/\s+/g, " ")],
		["factory-task task", corePrompts("factory-task").task.replaceAll(/\s+/g, " ")],
	];

	for (const [name, prompt] of prompts) {
		assert.match(prompt, /Before a call whose output may exceed the 4KB tool-result cap, size it cheaply first/, `${name} sizes a call cheaply before running it when its output may exceed 4KB`);
		assert.match(prompt, /a byte count, a line count, or a diff summary/, `${name} sizes cheaply with a byte count, a line count, or a diff summary`);
		assert.match(prompt, /query the stored file by matched lines, counts, and first or last lines/, `${name} queries the stored file by matched lines, counts, and first or last lines`);
		assert.doesNotMatch(prompt, /scout/i, `${name} never teaches delegation to a Scout: Run agents never delegate`);
		assert.doesNotMatch(prompt, /stated question and[^.]*report shape|synthesis over the whole result/i, `${name} never teaches sending a whole-result synthesis to a Scout`);
	}
});
