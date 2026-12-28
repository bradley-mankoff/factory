/**
 * What the first step of factory-build and factory-task lets start (fac-as77.185.3): a Bead under an
 * open Epic, on that Epic's branch. The seam is the step's own shell, read from each Workflow and run
 * in a scratch project with the real bin/ programs; only bd and Archon are stand-ins.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, root } from "./fixtures/factory-home.ts";
import type { Answer } from "./fixtures/factory-home.ts";
import { nodeBody, nodeField } from "./fixtures/workflow.ts";

const yamlOf = (workflow: string) => join(root, "workflows", "factory", workflow, `${workflow}.yaml`);

type Start = Answer & {
	/** The Notice the Run's last step then leaves for the Manager that started it. */
	notice: () => string;
};

const epic = (id: string, status: string) => ({ id, status, issue_type: "epic", parent: "app-root", labels: [`epic-branch:${id}-work`] });

/** A Run in Archon's record, started to land on a branch. */
const landsOn = (id: string, branch: string, adopted?: string) => ({ id, status: "completed", adopted_from_run_id: adopted, metadata: { dispatch: { base_branch: branch } } });

/** Runs a Workflow's first step for a Bead, in a project with two open Epics, a closed one and a Bead under none. */
const start = (workflow: string, bead: string, options: { base?: string; broken?: boolean; adopts?: string } = {}): Start => {
	const mac = factoryHome();

	const cwd = mac.project("app", {
		beads: [
			epic("app-1", "in_progress"), { id: "app-1.1", title: "Drafts save", parent: "app-1" },
			epic("app-2", "closed"), { id: "app-2.1", parent: "app-2" },
			epic("app-3", "open"),
			{ id: "app-9", title: "On its own" },
		],
	});

	// The chain's first Run was started from the Epic's branch; one that adopts records the default branch.
	mac.runs([landsOn("first", "app-1-work"), landsOn("second", "main", "first"), landsOn("elsewhere", "develop")]);

	if (options.broken === true) {writeFileSync(join(cwd, ".beads", "broken"), "");}

	const artifacts = join(mac.home, "artifacts");
	mkdirSync(artifacts);
	symlinkSync(join(root, "bin"), join(mac.factory, "bin"));

	const env = {
		ARGUMENTS: `em-app-app-1 · ${bead}`, ARTIFACTS_DIR: artifacts, WORKFLOW_ID: "run-1", BASE_BRANCH: options.base ?? "app-1-work",
		ADOPTED_RUN_DIR: options.adopts === undefined ? "" : join(mac.home, "runs", options.adopts),
	};

	const shell = (script: string) => {
		writeFileSync(join(mac.home, "step.sh"), script);

		const done = spawnSync("/bin/bash", [join(mac.home, "step.sh")], { cwd, env: { ...mac.env, ...env }, encoding: "utf8" });

		return { status: done.status, stdout: done.stdout, stderr: done.stderr };
	};

	return {
		...shell(nodeBody(yamlOf(workflow), "bead", "bash")),
		notice: () => {
			shell(nodeField(yamlOf(workflow), "tell-project-manager", "bash").scalar.slice(1, -1));

			return readFileSync(join(mac.factory, "notices", "em-app-app-1.md"), "utf8");
		},
	};
};

const toDo = (bead: string) => new RegExp(`put ${bead} under an Epic and start it from that Epic's branch`);

for (const workflow of ["factory-build", "factory-task"]) {
	void test(`${workflow} starts a Bead on its open Epic's branch, and prints it`, () => {
		const started = start(workflow, "app-1.1");
		assert.equal(started.status, 0, started.stderr);
		assert.match(started.stdout, /Drafts save/);
	});

	void test(`${workflow} ends at once for a Bead under no Epic, and its Manager reads why`, () => {
		const refused = start(workflow, "app-9");
		assert.equal(refused.status, 1);
		assert.match(refused.stderr.trim(), toDo("app-9"));
		assert.equal(refused.stderr.trim().split("\n").length, 1, "one sentence");
		assert.match(refused.notice(), toDo("app-9"));
	});

	void test(`${workflow} ends at once where the landing branch is not that of an open Epic that holds the Bead`, () => {
		for (const [bead, base] of [["app-1.1", "develop"], ["app-1.1", "stray-work"], ["app-1.1", "app-3-work"], ["app-2.1", "app-2-work"]]) {
			const refused = start(workflow, bead, { base });
			assert.equal(refused.status, 1, `${bead} on ${base}`);
			assert.match(refused.stderr, toDo(bead));
			assert.ok(refused.stderr.includes(base), "the branch is named");
		}
	});

	void test(`${workflow} says so where the Beads cannot be read`, () => {
		const refused = start(workflow, "app-1.1", { broken: true });
		assert.equal(refused.status, 1);
		assert.match(refused.notice(), /Beads could not be read/);
		assert.doesNotMatch(refused.stderr, /under an Epic|no open Epic/);
	});

	void test(`${workflow} judges a Run that adopts another by the branch the chain's first Run lands on`, () => {
		const started = start(workflow, "app-1.1", { base: "main", adopts: "second" });
		assert.equal(started.status, 0, started.stderr);
		assert.match(start(workflow, "app-1.1", { adopts: "elsewhere" }).stderr, toDo("app-1.1"));
	});

	void test(`${workflow} says so where the landing branch cannot be told`, () => {
		assert.match(start(workflow, "app-1.1", { adopts: "unknown" }).notice(), /branch .* could not be told/);
	});
}
