/**
 * bin/work-finished is the node a build Workflow runs after its work node: it reads the
 * failed checks the Flows extension left in the Run's artifacts, comments them on the Bead
 * and exits 1, so the reviews do not run (GLOSSARY.md, `Flow`; fac-qpv.3.3). These tests
 * run it on its own against a temporary artifacts folder, with a stand-in for the Beads
 * CLI at the edge, where `bd comments add` goes.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const workFinished = join(import.meta.dirname, "..", "bin", "work-finished");
const gitConfigGuard = join(import.meta.dirname, "..", "bin", "git-config-guard");

type Workspace = { dir: string; artifacts: string; log: string };

/** What the node reported: its exit code and its output. */
type RunResult = { status: number | null; stdout: string; stderr: string };

/** A temporary Run artifacts folder, and a stand-in `bd` that records what it is asked. */
const makeWorkspace = (): Workspace => {
	const dir = scratchDir("factory-work-finished-");
	const artifacts = join(dir, "artifacts");
	const bin = join(dir, "bin");
	const log = join(dir, "bd-log");
	mkdirSync(artifacts, { recursive: true });
	mkdirSync(bin, { recursive: true });
	writeFileSync(join(bin, "bd"), '#!/bin/sh\nprintf \'%s\\0\' "$@" > "$BD_LOG"\n', { mode: 0o755 });

	return { dir, artifacts, log };
};

const run = (workspace: Workspace, bead: string, env: Record<string, string> = {}): RunResult => {
	const result = spawnSync(workFinished, [bead], {
		cwd: workspace.dir,
		encoding: "utf8",
		env: {
			...process.env,
			PATH: `${join(workspace.dir, "bin")}:${process.env.PATH ?? ""}`,
			ARTIFACTS_DIR: workspace.artifacts,
			WORKFLOW_ID: "run-123",
			BD_LOG: workspace.log,
			// Archon gives a Run that adopts nothing an empty ADOPTED_RUN_DIR, so every call states the Run it means.
			ADOPTED_RUN_DIR: "",
			BASE_BRANCH: "main",
			...env,
		},
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/**
 * One Run node as `archon workflow get --verbose` records it: its id, its state, and, once
 * it ran, the commit its invocation started on (`execution.invocation.checkoutStart.commit`).
 */
type RunNode = { nodeId: string; state: string; checkoutStart?: string };

/**
 * A node Archon records only after it ran has run; a node listed pending never ran. The
 * excuse reads the record, so the two states are different facts, not two spellings of one.
 */
const ran = (nodeId: string, checkoutStart?: string): RunNode => {
	const node: RunNode = { nodeId, state: "completed" };

	if (checkoutStart !== undefined) {
		node.checkoutStart = checkoutStart;
	}

	return node;
};

const pending = (nodeId: string): RunNode => ({ nodeId, state: "pending" });

/** A node Archon records as failed: it ran and did not finish, starting on `checkoutStart` when given. */
const failedNode = (nodeId: string, checkoutStart?: string): RunNode => {
	const node: RunNode = { nodeId, state: "failed" };

	if (checkoutStart !== undefined) {
		node.checkoutStart = checkoutStart;
	}

	return node;
};

/** A node Archon records as skipped: a round that stopped before it, so it never ran in that round. */
const skipped = (nodeId: string): RunNode => ({ nodeId, state: "skipped" });

/** A node as Archon records it in --verbose: the starting commit rides on its invocation. */
type RecordedNode = { nodeId: string; state: string; execution?: { invocation: { checkoutStart: { commit: string } } } };

const recorded = (node: RunNode): RecordedNode => {
	const out: RecordedNode = { nodeId: node.nodeId, state: node.state };

	if (node.checkoutStart !== undefined) {
		out.execution = { invocation: { checkoutStart: { commit: node.checkoutStart } } };
	}

	return out;
};

/**
 * A stand-in `archon` at the edge, answering `workflow get <run id> --json` with the records
 * the test names, the way Archon records a Run (fac-02k, fac-as77.103). `bin/base` reads the
 * chain's base from these records, so the stand-in is the interface this node already trusts.
 */
const writeArchon = (workspace: Workspace, records: Record<string, string>): void => {
	const answers = Object.entries(records)
		.map(([run, record]) => `${run}) printf '%s\\n' '${record}' ;;`)
		.join("\n");

	writeFileSync(
		join(workspace.dir, "bin", "archon"),
		`#!/bin/sh
[ "$1 $2" = "workflow get" ] || exit 2
case $3 in
${answers}
*) echo "no workflow run $3" >&2; exit 1 ;;
esac
`,
		{ mode: 0o755 },
	);
};

/**
 * One Run in a chain, as the stand-in Archon records it: the Run it adopted, its nodes, and
 * the base the first Run of the chain dispatched with. `loopRounds` is the record's
 * loop_rounds: every round of a loop Run, its nodes by node_id and state, which the record
 * keeps even when the last round stopped before its spec review.
 */
type ChainRun = { id: string; adoptedFrom: string | null; nodes: Array<RunNode>; loopRounds?: Array<Array<RunNode>> };

/**
 * The adopting Run's environment, and the stand-in Archon behind it, for a chain of Runs
 * given in the order this pass walks them, the adopted Run first. The adopted Run's artifacts
 * folder is named for its Run, as Archon's folders are, because `bin/base` reads the Run's id
 * from its last part.
 */
const adopting = (workspace: Workspace, chain: Array<ChainRun>) => {
	const adoptedDir = join(workspace.dir, "adopted", chain[0].id);
	mkdirSync(adoptedDir, { recursive: true });

	const records: Record<string, string> = {};

	for (const link of chain) {
		const base = {
			id: link.id,
			adopted_from_run_id: link.adoptedFrom,
			nodes: link.nodes.map(recorded),
			metadata: { dispatch: { base_branch: "main" } },
		};

		const record = link.loopRounds ? { ...base, loop_rounds: link.loopRounds.map((round) => ({ nodes: round.map((node) => ({ node_id: node.nodeId, state: node.state })) })) } : base;

		records[link.id] = JSON.stringify(record);
	}

	writeArchon(workspace, records);

	return { ADOPTED_RUN_DIR: adoptedDir };
};

/** One adopted Run with no Run before it, whose nodes ran to `nodes`. */
const single = (id: string, nodes: Array<RunNode>): ChainRun => ({ id, adoptedFrom: null, nodes });

/** The commit the workspace repo names: HEAD, its branch, or a named branch. */
const commitOf = (workspace: Workspace, ref = "HEAD"): string =>
	execFileSync("git", ["-C", workspace.dir, "rev-parse", ref], { encoding: "utf8" }).trim();

/**
 * The workspace as a git repo on `main`, carrying the earlier Run's committed work on the
 * Run's branch when `withWork` holds, and nothing past `main` when it does not.
 */
const makeRepo = (workspace: Workspace, withWork: boolean): void => {
	const git = (args: Array<string>): void => {
		execFileSync("git", ["-C", workspace.dir, ...args]);
	};

	git(["init", "-q", "-b", "main"]);
	git(["config", "user.name", "Factory Test"]);
	git(["config", "user.email", "factory-test@example.invalid"]);
	writeFileSync(join(workspace.dir, "README.md"), "the starting tree\n");
	git(["add", "README.md"]);
	git(["commit", "-qm", "start"]);

	if (withWork) {
		git(["checkout", "-q", "-b", "archon/run-branch"]);
		writeFileSync(join(workspace.dir, "work.txt"), "committed by the earlier Run\n");
		git(["add", "work.txt"]);
		git(["commit", "-qm", "the earlier Run's work"]);
	}
};

/** What the stand-in `bd` was called with, one entry per argument. */
const beadCall = (workspace: Workspace): Array<string> =>
	existsSync(workspace.log) ? readFileSync(workspace.log, "utf8").split("\0").slice(0, -1) : [];

void test("failed checks are commented on the Bead and the node fails, so the reviews do not run", () => {
	const workspace = makeWorkspace();

	try {
		const failures = [
			"work: changed-files: the work changed no files; an empty commit does not count.",
			"work: closing-account: the final message has no closing account; end it with \"Acceptance criteria:\" and one line per criterion, \"- met: <criterion> — <evidence>\" or \"- unmet: <criterion> — <what is missing>\".",
		].join("\n");

		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);

		const result = run(workspace, "fac-qpv.3.3");
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-qpv.3.3",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
		assert.match(result.stdout, /changed-files: the work changed no files/);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a restored git config change is named in a comment on the Bead even when the work node's checks passed", () => {
	const workspace = makeWorkspace();

	try {
		const changed = 'user.name "bradley-mankoff" -> "Bradley Mankoff"';
		writeFileSync(join(workspace.artifacts, "git-config-changed.txt"), `${changed}\n`);

		const result = run(workspace, "fac-as77.3");
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.3",
			`During Run run-123, these shared git config keys changed and were restored:\n${changed}`,
		]);
		assert.match(result.stdout, /shared git config/);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a restored git config change joins the failed-checks comment and the node still fails", () => {
	const workspace = makeWorkspace();

	try {
		const failures = "work: check-passes: the check failed.";
		const changed = 'user.name "bradley-mankoff" -> "Bradley Mankoff"';
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		writeFileSync(join(workspace.artifacts, "git-config-changed.txt"), `${changed}\n`);

		const result = run(workspace, "fac-as77.3");
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.3",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}\n\nDuring Run run-123, these shared git config keys changed and were restored:\n${changed}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a shared git setting restored in round one is not reported again after round two, judged with the real git-config-guard (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, false);
		const worktree = join(workspace.dir, "run-worktree");
		execFileSync("git", ["-C", workspace.dir, "worktree", "add", "-q", worktree, "-b", "run-branch"]);

		const guard = (mode: string) => {
			return spawnSync(gitConfigGuard, [mode], {
				cwd: worktree,
				encoding: "utf8",
				env: { ...process.env, ARTIFACTS_DIR: workspace.artifacts },
			});
		};

		assert.equal(guard("record").status, 0);

		// Round one: the work node changes a guarded key in the shared config, and the restore puts it back.
		execFileSync("git", ["-C", worktree, "config", "user.name", "bradley-mankoff"]);
		assert.equal(guard("restore").status, 0);

		const first = run(workspace, "fac-as77.45.1");
		assert.equal(first.status, 0, first.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.1",
			'During Run run-123, these shared git config keys changed and were restored:\nuser.name "bradley-mankoff" -> "Factory Test"',
		]);
		rmSync(workspace.log, { force: true });

		// Round two: the restore runs again and finds nothing changed, so this round has nothing of its own to report.
		const secondRestore = guard("restore");
		assert.equal(secondRestore.status, 0, secondRestore.stderr);
		assert.match(secondRestore.stdout, /no guarded shared git config key changed/);

		const second = run(workspace, "fac-as77.45.1");
		assert.equal(second.status, 0, second.stderr);
		assert.deepEqual(beadCall(workspace), [], "round two restored nothing, so round one's restored key is not reported again");
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass that changes nothing still reaches the spec review when the earlier Run committed work and never reached its reviews (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files; an empty commit does not count.\n");
		// The earlier Run timed out in its work node (fac-as77.95): its spec and standards nodes never ran, listed pending.
		const env = adopting(workspace, [single("run-early", [failedNode("work"), pending("spec"), pending("standards")])]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass of a withheld Run that changes nothing still ends at work-finished, as now (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files; an empty commit does not count.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);

		// A withheld Run's reviews ran on the very commit standing on the branch: its spec node
		// started on HEAD, and its standards node never ran after the withhold. The latest review
		// the record shows is therefore the spec, whose starting commit is readable and equals
		// HEAD, so the excuse must fail on that comparison. The work was reviewed as it stands.
		const env = adopting(workspace, [single("run-withheld", [ran("work"), ran("spec", commitOf(workspace)), pending("standards")])]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.103",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass reaching a chain whose first Run's spec review withheld, then a Run added commits and failed at its work node, still reaches the spec review (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files; an empty commit does not count.\n");
		// The first Run's spec review started on the base commit; the work on the branch today is
		// commits that review never judged, added by a later Run that failed at its work node and
		// by the Run timed out after them. HEAD differs from that review's starting commit, so
		// the work standing on the branch was never reviewed (fac-as77.24.7's chain).
		const judgedBefore = commitOf(workspace, "main");

		const env = adopting(workspace, [
			{ id: "run-timed-out", adoptedFrom: "run-rework", nodes: [failedNode("work"), pending("spec"), pending("standards")] },
			{ id: "run-rework", adoptedFrom: "run-withheld", nodes: [failedNode("work"), pending("spec"), pending("standards")] },
			single("run-withheld", [ran("work"), ran("spec", judgedBefore), pending("standards")]),
		]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass whose branch carries no work past its base still ends at work-finished (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, false);
		const failures = "work: changed-files: the work changed no files; an empty commit does not count.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		const env = adopting(workspace, [single("run-early", [failedNode("work")])]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.103",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a second failed check beside changed-files still ends the Run at work-finished, even when the work on the branch was never reviewed (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);

		const failures = [
			"work: changed-files: the work changed no files from the tree the node started on.",
			"work: closing-account: the final message has no closing account.",
		].join("\n");

		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		const env = adopting(workspace, [single("run-early", [failedNode("work"), pending("spec"), pending("standards")])]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.103",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a rework that changes no file says the review of the round before refused the work, not that no review ran (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		const failures = "work: changed-files: the work changed no files from the tree the node started on.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		// The verdict step left spec-reviewed when it closed the round before: that round's review ran and refused.
		writeFileSync(join(workspace.artifacts, "spec-reviewed"), "");

		const result = run(workspace, "fac-as77.45.1");
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.1",
			`Work finished with failed checks in Run run-123; the review of the round before refused the work, so no review ran in this round, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass of a loop Run refused in round one, whose rework then failed, still ends at work-finished (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files from the tree the node started on.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);

		// Round one's spec review refused the very commit standing on the branch, and round
		// two's rework changed no file and failed at its work node, so the record's last
		// round shows rounds.spec skipped: no review among its nodes. loop_rounds keeps
		// round one's spec, and round two's work started on HEAD, the commit it judged.
		const head = commitOf(workspace);

		const env = adopting(workspace, [
			{
				id: "run-loop-refused",
				adoptedFrom: null,
				nodes: [failedNode("rounds.work", head), skipped("rounds.spec"), pending("standards")],
				loopRounds: [
					[ran("rounds.work"), ran("rounds.spec"), ran("rounds.verdict")],
					[failedNode("rounds.work"), skipped("rounds.spec"), skipped("rounds.verdict")],
				],
			},
		]);

		const result = run(workspace, "fac-as77.45.1", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.1",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass of a loop Run that timed out in its first round's work still reaches its reviews, the work never having been reviewed (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files from the tree the node started on.\n");

		const env = adopting(workspace, [
			{
				id: "run-loop-timed-out",
				adoptedFrom: null,
				nodes: [failedNode("rounds.work"), pending("rounds.spec"), pending("standards")],
				loopRounds: [[failedNode("rounds.work"), pending("rounds.spec")]],
			},
		]);

		const result = run(workspace, "fac-as77.45.1", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a rework round in an adopting Run whose first round was excused and reviewed ends at work-finished when it changes no file (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files from the tree the node started on.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		// This Run's first round was excused, its spec review ran and refused, and its verdict
		// left spec-reviewed: the rework changed nothing, so the excuse is spent.
		writeFileSync(join(workspace.artifacts, "spec-reviewed"), "");

		const env = adopting(workspace, [
			{
				id: "run-loop-timed-out",
				adoptedFrom: null,
				nodes: [failedNode("rounds.work"), pending("rounds.spec"), pending("standards")],
				loopRounds: [[failedNode("rounds.work"), pending("rounds.spec")]],
			},
		]);

		const result = run(workspace, "fac-as77.45.1", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.1",
			`Work finished with failed checks in Run run-123; the review of the round before refused the work, so no review ran in this round, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass reaching a loop Run whose round-one refusal judged an earlier commit, then a Run committed past it and timed out, still reaches its reviews (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files from the tree the node started on.\n");
		// The loop Run's round-one spec judged the base commit; its rework failed having
		// changed nothing, and a later Run added the commits on the branch today and timed
		// out in its work. HEAD has moved past the judged commit — read from where the
		// judged round's next round started — so the work standing was never reviewed.
		const judgedBefore = commitOf(workspace, "main");

		const env = adopting(workspace, [
			{
				id: "run-timed-out",
				adoptedFrom: "run-loop-refused",
				nodes: [failedNode("rounds.work"), pending("rounds.spec")],
				loopRounds: [[failedNode("rounds.work"), pending("rounds.spec")]],
			},
			{
				id: "run-loop-refused",
				adoptedFrom: null,
				nodes: [failedNode("rounds.work", judgedBefore), skipped("rounds.spec"), pending("standards")],
				loopRounds: [
					[ran("rounds.work"), ran("rounds.spec"), ran("rounds.verdict")],
					[failedNode("rounds.work"), skipped("rounds.spec"), skipped("rounds.verdict")],
				],
			},
		]);

		const result = run(workspace, "fac-as77.45.1", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("no failed checks in the artifacts folder lets the node pass without touching the Bead", () => {
	const workspace = makeWorkspace();

	try {
		const missing = run(workspace, "fac-qpv.3.3");
		assert.equal(missing.status, 0, missing.stderr);
		assert.deepEqual(beadCall(workspace), []);

		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "");
		const empty = run(workspace, "fac-qpv.3.3");
		assert.equal(empty.status, 0, empty.stderr);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});
