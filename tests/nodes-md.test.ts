/**
 * workflows/factory/NODES.md is the node library beside the router (fac-60v.20.8): each kind
 * of node in the core Workflows, with a YAML snippet a Project Manager pastes into a Workflow
 * of its own. The seam is the published page and Archon's own check: a node id read from the
 * core Workflows must have a snippet in NODES.md, and pasting that snippet into a Workflow
 * that has its nodes must pass `archon workflow test`. The coverage check reads only the node
 * ids the Workflows declare; the page's words are not generated from the Workflows. That paste
 * is why each review node in the Workflows spells its `output_format` out in full instead of
 * sharing a YAML anchor: a pasted snippet replaces the node the anchor hangs on, and an alias
 * left behind would fail Archon's own check.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseFullCheckEvent } from "./fixtures/full-check-events.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const coreGroup = join(root, "workflows", "factory");
const nodesMd = join(coreGroup, "NODES.md");

// This Mac's Archon, which install.sh puts in the Factory's root: its binary and the
// provider plugins that `archon workflow test` needs.
const macArchon = process.env.ARCHON_HOME ?? join(homedir(), ".local", "share", "factory", "archon");

/** The core Workflows' folder names. */
const workflowNames = (): Array<string> =>
	readdirSync(coreGroup, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();

/** One core Workflow's file. */
const workflowFile = (name: string): string => join(coreGroup, name, `${name}.yaml`);

/** The node ids a Workflow declares, in order. */
const nodeIds = (yaml: string): Array<string> => [...yaml.matchAll(/^\s*- id: (\S+)\s*$/gm)].map((match) => match[1]);

/** The YAML node snippets in NODES.md: fenced blocks that begin with a node. */
const snippets = (): Array<{ ids: Array<string>; yaml: string }> => {
	const out: Array<{ ids: Array<string>; yaml: string }> = [];

	for (const match of readFileSync(nodesMd, "utf8").matchAll(/^```ya?ml\n([\s\S]*?)^```$/gm)) {
		if (!/^ {2}- id: \S+/.test(match[1])) {continue;}

		out.push({ ids: nodeIds(match[1]), yaml: match[1] });
	}

	return out;
};

void test("NODES.md sits beside the router and names every node kind the core Workflows use", () => {
	assert.equal(existsSync(join(coreGroup, "README.md")), true, "the router sits in the core group");
	assert.equal(existsSync(nodesMd), true, "NODES.md is the node library beside it");
	const listed = new Set(snippets().flatMap((snippet) => snippet.ids));

	for (const name of workflowNames()) {
		for (const id of nodeIds(readFileSync(workflowFile(name), "utf8"))) {
			assert.equal(listed.has(id), true, `${name}'s ${id} node has a snippet in NODES.md`);
		}
	}
});

/** A temporary Archon home: links to this Mac's Archon, and an empty Workflow library. */
const makeArchonHome = (): string => {
	const home = scratchDir("factory-nodes-");
	mkdirSync(join(home, "bin"));
	mkdirSync(join(home, "workflows", "nodes"), { recursive: true });
	symlinkSync(join(macArchon, "bin", "archon"), join(home, "bin", "archon"));
	symlinkSync(join(macArchon, "plugins"), join(home, "plugins"));

	return home;
};

/**
 * One snippet pasted into a copy of a Workflow that has its nodes: the first node's block is
 * replaced by the snippet, the other nodes the snippet replaces are dropped, and the copy is
 * named so Archon can report on it alone.
 */
const pasteInto = (workflow: string, name: string, snippet: string, ids: Array<string>): string => {
	const lines = readFileSync(workflowFile(workflow), "utf8").split("\n");

	const startOf = (id: string): number => {
		const at = lines.findIndex((line) => line.trim() === `- id: ${id}`);
		assert.ok(at >= 0, `${workflow} has a ${id} node`);

		return at;
	};

	// A node's block runs to the next line at the list's indent or above; a blank line inside
	// a block scalar is the block's, so only blank lines at the block's end are left out.
	const ranges = ids.map((id) => {
		const start = startOf(id);
		let end = start + 1;

		while (end < lines.length && (lines[end].startsWith("    ") || lines[end].trim() === "")) {end++;}

		while (end > start + 1 && lines[end - 1].trim() === "") {end--;}

		return [start, end] as const;
	});

	const first = Math.min(...ranges.map(([start]) => start));
	const snippetLines = snippet.replace(/\n$/, "").split("\n");
	const out: Array<string> = [];
	lines.forEach((line, at) => {
		const range = ranges.find(([start, end]) => at >= start && at < end);

		if (!range) {out.push(line);}
		else if (at === first) {out.push(...snippetLines);}
	});

	return out.join("\n").replace(/^name: .*$/m, `name: ${name}`);
};

/** The nodes a snippet names as its dependencies, which its Workflow must have too. */
const dependsOn = (yaml: string): Array<string> =>
	[...yaml.matchAll(/^\s*depends_on:\s*\[([^\]]*)\]/gm)].flatMap((match) => match[1].split(",").map((id) => id.trim())).filter(Boolean);

void test("every snippet passes archon workflow test when pasted into a Workflow that has its nodes", () => {
	const home = makeArchonHome();

	try {
		const cases: Array<string> = [];
		snippets().forEach((snippet, index) => {
			const needed = [...snippet.ids, ...dependsOn(snippet.yaml)];

			const workflow = workflowNames().find((name) => {
				const ids = nodeIds(readFileSync(workflowFile(name), "utf8"));

				return needed.every((id) => ids.includes(id));
			});

			assert.ok(workflow, `a core Workflow has the ${needed.join(", ")} nodes`);
			const name = `nodes-${index + 1}`;
			const folder = join(home, "workflows", "nodes", name);
			cpSync(join(coreGroup, workflow), folder, { recursive: true });
			rmSync(join(folder, `${workflow}.yaml`));
			writeFileSync(join(folder, `${name}.yaml`), pasteInto(workflow, name, snippet.yaml, snippet.ids));
			cases.push(name);
		});

		const archonEnv: NodeJS.ProcessEnv = {
			...process.env,
			ARCHON_HOME: home,
			ARCHON_TELEMETRY_DISABLED: "1",
			DO_NOT_TRACK: "1",
			PI_SKIP_VERSION_CHECK: "1",
		};

		// Nor does the Archon under test inherit a node a Run that started these tests
		// happened to name (fac-as77.73.2).
		delete archonEnv.FULL_CHECK_NODE;

		const result = spawnSync(join(home, "bin", "archon"), ["workflow", "test"], {
			cwd: home,
			encoding: "utf8",
			env: archonEnv,
		});

		assert.equal(result.status, 0, result.stdout + result.stderr);

		for (const name of cases) {assert.match(result.stdout, new RegExp(`→ ${name}\\b`), `${name} was tested`);}
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

/** The `model:` a Workflow's node names, read from the node's own block. */
const nodeModel = (workflow: string, id: string): string | undefined => {
	const lines = readFileSync(workflowFile(workflow), "utf8").split("\n");
	const start = lines.findIndex((line) => line.trim() === `- id: ${id}`);
	assert.ok(start >= 0, `${workflow} has a ${id} node`);

	for (let at = start + 1; at < lines.length; at++) {
		if (/^\s*- id: \S+/.test(lines[at])) {break;}

		const model = /^\s*model:\s*(.+)$/.exec(lines[at]);

		if (model) {return model[1];}
	}

	return undefined;
};

void test("the demo node names @demo", () => {
	assert.equal(nodeModel("factory-build-gated", "demo"), '["@demo", medium]');
});

void test("each research node names @scout", () => {
	for (const id of ["look-a", "look-b", "combine"]) {
		assert.equal(nodeModel("factory-research", id), '["@scout", medium]', `factory-research's ${id} node runs on the Scout Chain`);
	}
});

void test("each standards review names @standards-review", () => {
	for (const workflow of ["factory-build", "factory-build-gated", "factory-epic-review"]) {
		assert.equal(nodeModel(workflow, "standards"), '["@standards-review", large]', `${workflow}'s standards node names its own role`);
	}
});

void test("the router and NODES.md describe a build's check_command as the scoped check, with recheck and the landing on the full check", () => {
	const router = readFileSync(join(coreGroup, "README.md"), "utf8").replaceAll(/\s+/g, " ");
	const nodes = readFileSync(nodesMd, "utf8").replaceAll(/\s+/g, " ");

	for (const [where, text] of [["the router", router], ["NODES.md", nodes]] as const) {
		assert.match(text, /check_command/, `${where} names check_command`);
		assert.match(text, /scoped check/, `${where} calls check_command the scoped check`);
		assert.match(text, /recheck[^.]*landing[^.]*FACTORY_CHECK/i, `${where} puts recheck and the landing on the full FACTORY_CHECK`);
		assert.match(text, /shared-deps/, `${where} prepares a Node project's dependencies through bin/shared-deps`);
		assert.match(text, /root `package-lock\.json`/, `${where} scopes the helper to a project with a root lockfile`);
		assert.match(text, /empties the shared install/, `${where} says an installer over the link empties the shared install`);
		assert.match(text, /rekeys[^.]*when the lockfile changes/, `${where} rekeys through the helper when the lockfile changes`);
		assert.match(text, /does not fit[^.]*keeps? (its|the)[^.]*install/, `${where} keeps today's install where the helper does not fit`);
	}
});

/** The prompts node's bash lines in a Workflow or snippet, from its block scalar or its one-line form: a comment above the node naming the helper is not its bash. */
const promptsBash = (yaml: string): Array<string> => {
	const lines = yaml.split("\n");
	const start = lines.findIndex((line) => line.trim() === "- id: prompts");

	assert.ok(start >= 0, "the prompts node is there");
	const blockAt = lines.findIndex((line, at) => at > start && line.trim() === "bash: |");

	if (blockAt < 0) {
		const scalar = lines.slice(start).find((line) => line.includes("bin/node-prompts"));

		assert.ok(scalar, "the prompts node's one-line bash is there");

		return [scalar.trim()];
	}

	const bash: Array<string> = [];

	for (let at = blockAt + 1; at < lines.length && lines[at].startsWith("      "); at++) {bash.push(lines[at].trim());}

	return bash;
};

void test("NODES.md's prompts snippet passes the Run's scoped check to bin/node-prompts, as factory-build's prompts node does", () => {
	const snippet = snippets().find((candidate) => candidate.ids.includes("bead") && candidate.ids.includes("prompts"));

	assert.ok(snippet, "NODES.md has a bead and prompts snippet");
	assert.deepEqual(
		promptsBash(snippet.yaml),
		promptsBash(readFileSync(workflowFile("factory-build"), "utf8")),
		"the snippet's prompts bash is factory-build's, so a Workflow built from it holds the work agent to the same scoped check its checks node runs",
	);
});

void test("NODES.md's full-check-events example shows one waited check's waiting and ended lines", () => {
	const examples = [...readFileSync(nodesMd, "utf8").matchAll(/^```json\n([\s\S]*?)^```$/gm)]
		.flatMap((block) => block[1].split("\n").filter((line) => line.trim()).map((line) => parseFullCheckEvent(line)))
		.filter((example) => example.event === "waiting" || example.event === "ended");

	const waiting = examples.filter((example) => example.event === "waiting");
	const ended = examples.filter((example) => example.event === "ended");

	assert.equal(waiting.length >= 1, true, "the example shows a waiting line");
	assert.equal(ended.length, waiting.length, "every waited check in the example shows its ended line");

	for (const [index, waitingLine] of waiting.entries()) {
		const endedLine = ended[index];

		for (const field of ["node", "label", "run", "project", "wait_began"] as const) {
			assert.equal(endedLine[field], waitingLine[field], `one check's waiting and ended lines name the same ${field}`);
		}
	}
});

void test("the router and the Epic Manager's instructions point to the node library", () => {
	assert.match(readFileSync(join(coreGroup, "README.md"), "utf8"), /NODES\.md/, "the router names NODES.md");
	assert.match(
		readFileSync(join(root, "project-manager", "em.md"), "utf8"),
		/NODES\.md/,
		"the Epic Manager's instructions name NODES.md",
	);
});
