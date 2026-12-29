/**
 * bin/node-prompts puts a Flows marker in each checked node's prompt (fac-qpv.3.1). The
 * marker is the line the pi-flows package reads when an agent tries to finish (fac-qpv.8.1).
 * Its fields are the node, the folders and the optional check: nothing ever read the Bead the
 * marker once carried, and the package's parser no longer knows it (fac-s4s).
 * The seam is the script's output for a Workflow folder; nothing here looks inside it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { commitHome, nodeBody, spliceVerdict } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");

/** The prompt key of a node, which spells the node's dashes as underscores. */
const markerKey = (node: string) => `marker_${node.replaceAll("-", "_")}`;

/** A guard that checks a text value before the test reads it. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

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

/** The prompts a build's first step prints, for a Run that adopts another or, as Archon says it, an empty one. */
const buildPrompts = (adoptedDir: string): Record<string, string> => {
	const result = spawnSync(join(root, "bin", "node-prompts"), [join(root, "workflows", "factory", "factory-build")], { encoding: "utf8", env: { ...process.env, ADOPTED_RUN_DIR: adoptedDir } });
	assert.equal(result.status, 0, result.stderr);
	const prompts: unknown = JSON.parse(result.stdout);

	if (!isStringRecord(prompts)) {throw new Error("node-prompts did not print a prompt map");}

	return prompts;
};

const promptFile = (name: string): string => readFileSync(join(root, "prompts", `${name}.md`), "utf8").trim();

void test("each kind of agent gets its own convention and then what every agent in a Run is told", () => {
	const prompts = buildPrompts("");

	for (const kind of ["work", "task", "review_spec", "review_standards", "resolve"]) {
		assert.ok(prompts[kind]?.startsWith(`${promptFile(kind)}\n\n`), `${kind} opens with its own convention`);
		assert.ok(prompts[kind]?.endsWith(`\n\n${promptFile("every-agent")}\n`), `${kind} closes with what every agent is told`);
	}

	assert.deepEqual(["every-agent", "second-pass", "good-work"].filter((name) => name in prompts), [], "none of these is a kind of agent");
});

/** What stands in a printed prompt from the shared page's heading to what every agent is told. */
const sharedPageIn = (prompt: string): string => prompt.slice(prompt.indexOf("# What good work is\n"), prompt.lastIndexOf(promptFile("every-agent")));

void test("the builder, the agent of a small task and the reviewers get the same page of what good work is, letter for letter (fac-as77.193.1)", () => {
	const prompts = buildPrompts("");
	const page = `${promptFile("good-work")}\n\n`;

	assert.deepEqual(
		["work", "task", "review_spec", "review_standards"].map((kind) => sharedPageIn(prompts[kind] ?? "")),
		[page, page, page, page],
	);
	assert.ok(!(prompts.resolve ?? "").includes("# What good work is"), "the agent that settles a clash is no builder and no reviewer");
});

void test("the printed work prompt names all four playbooks in one line each, saying when to open which, and holds none of their text (fac-as77.195.1, fac-as77.195.2)", () => {
	const prompts = buildPrompts("");
	const work = prompts.work ?? "";
	const kinds = ["fault", "tidy", "instructions", "data"];

	for (const [file, kind] of [
		["playbook-fault.md", "fault"],
		["playbook-tidy-up.md", "tidy"],
		["playbook-agent-instructions.md", "instructions"],
		["playbook-data.md", "data"],
	] as const) {
		const naming = work.split("\n").filter((line) => line.includes(`~/.local/share/factory/prompts/guides/${file}`));
		assert.equal(naming.length, 1, `${file} is named in one line of the work prompt`);

		// The path itself holds the file's name, so take it out before looking for the kind the line names.
		const rest = (naming[0] ?? "").replace(`~/.local/share/factory/prompts/guides/${file}`, "").toLowerCase();
		assert.ok(rest.includes(kind), `${file}'s line says when to open it: it names a ${kind}`);

		for (const other of kinds.filter((otherKind) => otherKind !== kind)) {
			assert.ok(!rest.includes(other), `${file}'s line does not name the other kind ${other}`);
		}

		// A single line may rightly stand in both a playbook and the work prompt, such as "Delete before adding.",
		// so look for the playbook's heading and its whole text, not for each of its lines (fac-as77.195.2).
		const playbook = readFileSync(join(root, "prompts", "guides", file), "utf8").trim();
		const heading = playbook.split("\n")[0] ?? "";
		assert.ok(!work.includes(heading), `the work prompt holds none of ${file}'s text`);
		assert.ok(!work.includes(playbook), `the work prompt holds none of ${file}'s text`);
	}

	for (const kind of ["task", "review_spec", "review_standards", "resolve"]) {
		assert.ok(!(prompts[kind] ?? "").includes("prompts/guides/playbook-"), `${kind} names no playbook`);
	}
});

void test("only the work agent of a Run that adopts another is told that an earlier attempt stands", () => {
	const first = buildPrompts("");
	const second = buildPrompts("/tmp/an-adopted-runs-artifacts");
	assert.equal(second.work, `${promptFile("work")}\n\n${promptFile("second-pass")}\n\n${promptFile("good-work")}\n\n${promptFile("every-agent")}\n`);
	assert.deepEqual({ ...second, work: "" }, { ...first, work: "" });
});

const buildYaml = join(root, "workflows", "factory", "factory-build", "factory-build.yaml");

type Briefs = { rework_brief: string; earlier_findings: string };

/** factory-build's work and spec prompts as a round gets them: what the prompts step prints, and the briefs of the round before. */
const roundPrompts = (briefs: Briefs) => {
	const printed: unknown = JSON.parse(spawnSync(join(root, "bin", "node-prompts"), [join(root, "workflows", "factory", "factory-build")], {
		encoding: "utf8",
		env: { ...process.env, FACTORY_BASE_BRANCH: undefined, FACTORY_BASE_COMMIT: undefined, ADOPTED_RUN_DIR: "", FACTORY_CHECK: "project-check" },
	}).stdout);

	assert.ok(isStringRecord(printed), "node-prompts prints a prompt map");

	const render = (id: string): string => nodeBody(buildYaml, id, "prompt")
		.replaceAll("$prompts.output.marker_work", printed.marker_work ?? "")
		.replaceAll("$prompts.output.work", printed.work ?? "")
		.replaceAll("$prompts.output.review_spec", printed.review_spec ?? "")
		.replaceAll("$LOOP_PREV.verdict.output.rework_brief", briefs.rework_brief)
		.replaceAll("$LOOP_PREV.verdict.output.earlier_findings", briefs.earlier_findings);

	return { work: render("work"), spec: render("spec") };
};

void test("in the first round neither the work prompt nor the review prompt says anything of an earlier review (fac-as77.45.1)", () => {
	// Archon gives $LOOP_PREV nothing in the first round.
	const prompts = roundPrompts({ rework_brief: "", earlier_findings: "" });

	assert.doesNotMatch(prompts.work, /withheld approval of your last round/);
	assert.doesNotMatch(prompts.spec, /This is a later round|Carry forward/);
});

void test("in a second round the work prompt holds the findings and the narrow check's command, and the review prompt the earlier findings with the later-round rule (fac-as77.45.1)", () => {
	const dir = scratchDir("factory-node-prompts-rounds-");

	try {
		const home = join(dir, "home");
		const stubBin = join(dir, "bin");
		const artifacts = join(dir, "artifacts");
		mkdirSync(join(home, ".local", "share", "factory"), { recursive: true });
		mkdirSync(stubBin, { recursive: true });
		mkdirSync(artifacts, { recursive: true });
		mkdirSync(join(dir, ".beads"));
		symlinkSync(join(root, "bin"), join(home, ".local", "share", "factory", "bin"), "dir");
		copyFileSync(join(import.meta.dirname, "fixtures", "stand-in-bd.py"), join(stubBin, "bd"));
		chmodSync(join(stubBin, "bd"), 0o755);
		writeFileSync(join(dir, ".beads", "stand-in.json"), JSON.stringify([{ id: "fac-1" }]));

		// The verdict records the commit its review judged, as it does in a Run's worktree, so
		// the folder it runs in is a git repo with one commit.
		commitHome(dir);

		// The verdict step a refusal round ends with, run as Archon runs it: its output's
		// briefs are what the next round's prompts hold.
		const findingText = "No test at the module's interface, which the Bead asks for.";
		const findings = [{ class: "unmet_criterion", needs_manager: false, text: findingText }];

		const verdictScript = spliceVerdict(nodeBody(buildYaml, "verdict", "bash"), false, "No test at the module's interface.", findings);

		const verdictResult = spawnSync("bash", ["-c", verdictScript], {
			cwd: dir,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: home,
				PATH: `${stubBin}:${process.env.PATH ?? ""}`,
				ARTIFACTS_DIR: artifacts,
				WORKFLOW_ID: "run-123",
				ARGUMENTS: "pm-calc · fac-1",
				INPUTS_CHECK_COMMAND: "npm run narrow-check",
			},
		});

		assert.equal(verdictResult.status, 0, verdictResult.stderr);
		const verdict: unknown = JSON.parse(verdictResult.stdout);
		assert.ok(isStringRecord(verdict) && isString(verdict.rework_brief) && isString(verdict.earlier_findings), "the verdict step prints its briefs");

		const prompts = roundPrompts({ rework_brief: verdict.rework_brief, earlier_findings: verdict.earlier_findings });
		const findingLine = `- unmet_criterion (needs_manager=false): ${findingText}`;

		assert.match(prompts.work, /withheld approval of your last round/, "the second round's work prompt names the refusal it reworks");
		assert.ok(prompts.work.includes(findingLine), "the second round's work prompt holds the finding as a readable line");
		assert.ok(prompts.work.includes("npm run narrow-check"), "the second round's work prompt holds the narrow check's command");
		assert.match(prompts.spec, /This is a later round/, "the second round's review prompt names the later round");
		assert.ok(prompts.spec.includes(findingLine), "the second round's review prompt holds the earlier finding");
		assert.ok(prompts.spec.includes("Refuse for a new finding only when it is a reachable_error"), "the second round's review prompt holds the later-round rule");
		assert.ok(prompts.spec.includes("Carry forward"), "the second round's review prompt carries the still-standing findings forward");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

void test("every core Workflow's marker names the node Archon runs", () => {
	// The checked nodes of each core Workflow, as its YAML declares them (fac-wtw).
	const checkedNodes = {
		"factory-build": ["mend", "work"],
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
