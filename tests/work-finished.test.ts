/**
 * bin/work-finished is the node a build Workflow runs after its work node: it reads the
 * failed checks the Flows extension left in the Run's artifacts, comments them on the Bead
 * and exits 1, so the reviews do not run (GLOSSARY.md, `Flow`; fac-qpv.3.3). These tests
 * run it against a temporary artifacts folder, alone or after the Workflow's own opening
 * step of a round, with a stand-in for the Beads
 * CLI at the edge, where `bd comments add` goes.
 *
 * When a Run adopts an earlier one and its work node changed no file, the node must still
 * know whether a review judged the work standing on the branch. Since fac-as77.45.5 that
 * answer is the reviewed-commit file the verdict step left in the adopted Run's artifacts
 * folder: the commit its latest finished review judged. The tests below write that file
 * the way the verdict step does, in folders named for their Runs, and a stand-in Archon
 * names the chain's links. The branch the work stands past comes from $BASE_BRANCH, as
 * Archon gives it. One record also carries the Run's steps, as a real one does, because
 * there the answer once worked out from the steps was wrong.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { nodeBlock, nodeBody, nodeField } from "./fixtures/workflow.ts";

const workFinished = join(import.meta.dirname, "..", "bin", "work-finished");
const gitConfigGuard = join(import.meta.dirname, "..", "bin", "git-config-guard");
const buildWorkflow = join(import.meta.dirname, "..", "workflows", "factory", "factory-build", "factory-build.yaml");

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
 * A stand-in `archon` at the edge, answering `workflow get <run id>` with the records the
 * test names. The node reads the chain's links from them: the Run each one adopted.
 * Only the record of the Run stopped twice after a refusal carries
 * steps, to show that they no longer decide whether its work was reviewed.
 */
const writeArchon = (workspace: Workspace, records: Record<string, string>): void => {
	const answers = Object.entries(records)
		.map(([runId, record]) => `${runId}) printf '%s\\n' '${record}' ;;`)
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

/** A step as Archon's record of a Run carries it, in a node's own spelling or a loop round's. */
type StepRecord = { nodeId?: string; node_id?: string; state?: string; execution?: { invocation: { checkoutStart: { commit: string } } } };

/**
 * One adopted Run in a chain, in the order this pass walks them, the adopted Run first:
 * the Run it adopted, the commit its latest finished review judged when it left one in
 * reviewed-commit, and any extra fields its Archon record carries. The folder is named for
 * its Run, as Archon's artifacts folders are, because the node reads the Run's id from
 * its last part and walks on from there.
 */
type ChainRun = {
	id: string;
	adoptedFrom: string | null;
	reviewedCommit?: string;
	record?: { nodes?: Array<StepRecord>; loop_rounds?: Array<{ nodes: Array<StepRecord> }> };
};

const adopting = (workspace: Workspace, chain: Array<ChainRun>) => {
	const records: Record<string, string> = {};

	for (const link of chain) {
		const dir = join(workspace.dir, "adopted", link.id);
		mkdirSync(dir, { recursive: true });

		if (link.reviewedCommit !== undefined) {
			writeFileSync(join(dir, "reviewed-commit"), `${link.reviewedCommit}\n`);
		}

		records[link.id] = JSON.stringify({
			id: link.id,
			adopted_from_run_id: link.adoptedFrom,
			...link.record,
		});
	}

	writeArchon(workspace, records);

	return { ADOPTED_RUN_DIR: join(workspace.dir, "adopted", chain[0].id) };
};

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
		// The earlier Run timed out in its work node (fac-as77.95), so no verdict ever left a
		// reviewed-commit in its folder: no review judged the work standing on the branch.
		const env = adopting(workspace, [{ id: "run-early", adoptedFrom: null }]);

		const result = run(workspace, "fac-as77.103", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.match(result.stdout, /no review judged as it stands/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("round one was refused, round two committed work and was stopped before its review, and stopped again after a resume: an adopting pass that changes no file reaches its review (fac-as77.45.5)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files; an empty commit does not count.\n");
		// Round one's verdict recorded the base commit it judged. Round two committed the work
		// standing on the branch and the Run stopped before its review, so no verdict replaced
		// that record, and it stopped again after a resume. Archon's record still shows round
		// two's work starting on HEAD, which the old working-out read as the judged commit and
		// took the work for reviewed; the file the verdict left says otherwise.
		const head = commitOf(workspace);

		const env = adopting(workspace, [
			{
				id: "run-loop-refused",
				adoptedFrom: null,
				reviewedCommit: commitOf(workspace, "main"),
				record: {
					nodes: [
						{ nodeId: "rounds.work", state: "failed", execution: { invocation: { checkoutStart: { commit: head } } } },
						{ nodeId: "rounds.spec", state: "skipped" },
					],
					loop_rounds: [
						{ nodes: [{ node_id: "rounds.work", state: "completed" }, { node_id: "rounds.spec", state: "completed" }, { node_id: "rounds.verdict", state: "completed" }] },
						{ nodes: [{ node_id: "rounds.work", state: "failed" }, { node_id: "rounds.spec", state: "skipped" }] },
					],
				},
			},
		]);

		const result = run(workspace, "fac-as77.45.5", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass that changes nothing still ends at work-finished when the last review judged exactly the commit that stands (fac-as77.103)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files; an empty commit does not count.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);

		// The adopted Run's last finished review judged the very commit standing on the branch,
		// and its verdict left that commit in reviewed-commit.
		const env = adopting(workspace, [{ id: "run-withheld", adoptedFrom: null, reviewedCommit: commitOf(workspace) }]);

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

void test("an adopting pass that changes nothing still ends at work-finished when the review that judged the standing commit was two adopted Runs back (fac-as77.45.5)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files; an empty commit does not count.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);

		// Neither adopted Run in between reached a review, so neither left a reviewed-commit;
		// the Run before them judged the commit that stands.
		const env = adopting(workspace, [
			{ id: "run-timed-out", adoptedFrom: "run-rework" },
			{ id: "run-rework", adoptedFrom: "run-withheld" },
			{ id: "run-withheld", adoptedFrom: null, reviewedCommit: commitOf(workspace) },
		]);

		const result = run(workspace, "fac-as77.45.5", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.5",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failures}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass reviews again a Run that was approved, had small things mended and then failed its last check, saying no review judged the mended commit (fac-as77.45.5)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files; an empty commit does not count.\n");
		// The adopted Run's review approved the base commit and recorded it; its mending pass
		// then committed the work standing on the branch, and its last check failed. No review
		// judged that commit, so the adopting pass reviews it, and says why.
		const env = adopting(workspace, [{ id: "run-mended", adoptedFrom: null, reviewedCommit: commitOf(workspace, "main") }]);

		const result = run(workspace, "fac-as77.45.5", env);
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.stdout, /changed-files/);
		assert.match(result.stdout, /no review judged as it stands, so the reviews run on it/);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("an adopting pass reaching a review that judged an earlier commit, through adopted Runs that reached no review, still reaches its review (fac-as77.45.5)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: changed-files: the work changed no files from the tree the node started on.\n");

		// The oldest Run's review judged the base commit; commits past it stand on the branch
		// today, added by Runs that reached no review and left no reviewed-commit.
		const env = adopting(workspace, [
			{ id: "run-timed-out", adoptedFrom: "run-loop-refused" },
			{ id: "run-loop-refused", adoptedFrom: null, reviewedCommit: commitOf(workspace, "main") },
		]);

		const result = run(workspace, "fac-as77.45.5", env);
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
		const env = adopting(workspace, [{ id: "run-early", adoptedFrom: null }]);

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

void test("an adopting pass whose chain cannot be read still ends at work-finished, excusing nothing (fac-as77.45.5)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files; an empty commit does not count.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		const env = adopting(workspace, [{ id: "run-early", adoptedFrom: null }]);
		// Archon cannot answer for the adopted Run at all, so the chain's links cannot be
		// walked to the reviewed-commit that would excuse the failure: it stands, and the
		// Manager judges it from the comment.
		writeFileSync(join(workspace.dir, "bin", "archon"), "#!/bin/sh\necho 'archon: unavailable' >&2\nexit 1\n", { mode: 0o755 });

		const result = run(workspace, "fac-as77.45.5", env);
		assert.equal(result.status, 1, result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.45.5",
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
		const env = adopting(workspace, [{ id: "run-early", adoptedFrom: null, reviewedCommit: commitOf(workspace, "main") }]);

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
		// The verdict step left reviewed-commit when it closed the round before: that round's review ran and refused.
		writeFileSync(join(workspace.artifacts, "reviewed-commit"), "0123456789abcdef0123456789abcdef01234567\n");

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

void test("a rework round in an adopting Run whose first round was excused and reviewed ends at work-finished when it changes no file (fac-as77.45.1)", () => {
	const workspace = makeWorkspace();

	try {
		makeRepo(workspace, true);
		const failures = "work: changed-files: the work changed no files from the tree the node started on.";
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), `${failures}\n`);
		// This Run's first round was excused, its spec review ran and refused, and its verdict
		// left reviewed-commit: the rework changed nothing, so the excuse is spent.
		writeFileSync(join(workspace.artifacts, "reviewed-commit"), `${commitOf(workspace)}\n`);

		const env = adopting(workspace, [{ id: "run-early", adoptedFrom: null }]);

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

/**
 * factory-build's own shell for one node, run as a Run runs it: the scripts where an install
 * puts them under HOME, the Run's message in $ARGUMENTS, and the stand-in `bd`.
 */
const buildStep = (workspace: Workspace, script: string): RunResult => {
	const installed = join(workspace.dir, ".local", "share", "factory");

	if (!existsSync(installed)) {
		mkdirSync(installed, { recursive: true });
		symlinkSync(join(import.meta.dirname, "..", "bin"), join(installed, "bin"));
	}

	const result = spawnSync("bash", ["-c", script], {
		cwd: workspace.dir,
		encoding: "utf8",
		env: {
			...process.env,
			HOME: workspace.dir,
			PATH: `${join(workspace.dir, "bin")}:${process.env.PATH ?? ""}`,
			ARGUMENTS: "em-factory · fac-as77.235.1",
			ARTIFACTS_DIR: workspace.artifacts,
			WORKFLOW_ID: "run-123",
			BD_LOG: workspace.log,
			ADOPTED_RUN_DIR: "",
			BASE_BRANCH: "main",
		},
	});

	return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const openRound = (workspace: Workspace): RunResult => buildStep(workspace, nodeBody(buildWorkflow, "round-open", "bash"));
const finishWork = (workspace: Workspace): RunResult => buildStep(workspace, nodeField(buildWorkflow, "work-finished", "bash").scalar.replace(/^'(.*)'$/, "$1"));

void test("a resumed build whose new pass is good is not stopped by the earlier pass's failed check (fac-as77.235.1)", () => {
	const workspace = makeWorkspace();

	try {
		writeFileSync(join(workspace.artifacts, "flows-failed.txt"), "work: check-passes: the check failed in the first pass.\n");

		const opened = openRound(workspace);
		assert.equal(opened.status, 0, opened.stderr);
		const result = finishWork(workspace);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		assert.deepEqual(beadCall(workspace), []);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("a resumed build whose new pass fails is stopped with only the new failure on the Bead (fac-as77.235.1)", () => {
	const workspace = makeWorkspace();

	try {
		const record = join(workspace.artifacts, "flows-failed.txt");
		writeFileSync(record, "work: check-passes: the check failed in the first pass.\n");

		assert.equal(openRound(workspace).status, 0);
		const failure = "work: closing-account: the final message has no closing account.";
		appendFileSync(record, `${failure}\n`);

		const result = finishWork(workspace);
		assert.equal(result.status, 1, result.stdout + result.stderr);
		assert.deepEqual(beadCall(workspace), [
			"comments",
			"add",
			"fac-as77.235.1",
			`Work finished with failed checks in Run run-123; the reviews did not run, and the commits stay on its branch:\n${failure}`,
		]);
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("opening a round keeps the tree the first pass started on (fac-as77.235.1)", () => {
	const workspace = makeWorkspace();

	try {
		const startTree = join(workspace.artifacts, "flows-start-tree");
		writeFileSync(startTree, "4b825dc642cb6eb9a060e54bf8d69288fbee4904\n");

		assert.equal(openRound(workspace).status, 0);
		assert.equal(readFileSync(startTree, "utf8"), "4b825dc642cb6eb9a060e54bf8d69288fbee4904\n");
	} finally {
		rmSync(workspace.dir, { recursive: true, force: true });
	}
});

void test("the build opens every round before its work agent (fac-as77.235.1)", () => {
	const loop = nodeBlock(buildWorkflow, "rounds");

	assert.match(loop, /^ {8}- id: round-open$/m, "the opening step is one of the round's own steps");
	assert.equal(nodeField(buildWorkflow, "work", "depends_on").scalar, "[round-open]");
});
