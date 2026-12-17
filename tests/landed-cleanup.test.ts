/**
 * A landed Run's own cleanup is direct (fac-dpn): bin/land proved its content into the
 * destination seconds earlier, so the Project Manager checks the landing record and runs
 * the named command, with no worktrees invocation and no DEAD vocabulary. The full
 * report stays for worktrees whose provenance is unknown. The seam is the text of step 10
 * in project-manager/em.md, the Epic Manager file (fac-as77.31.1).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const emInstructions = readFileSync(join(root, "project-manager", "em.md"), "utf8");

/** Step 10's text, from its heading to the next heading or bold step. */
function step10(): string {
	const start = emInstructions.indexOf("10. **Clean up the Run.**");
	assert.ok(start >= 0, "the Epic Manager file holds step 10");
	const rest = emInstructions.slice(start);
	const next = rest.slice("10. **Clean up the Run.**".length).search(/\n(?:## |[0-9]+\. \*\*)/);

	return next < 0 ? rest : rest.slice(0, "10. **Clean up the Run.**".length + next);
}

void test("step 10 removes a landed Run's worktree directly, citing the landing as proof", () => {
	const step = step10();
	assert.match(step, /archon complete --force <branch>/);
	assert.match(step, /landing/i);
	assert.match(step, /proof/i);
});

void test("step 10 never routes a landed Run's own cleanup through the worktrees report", () => {
	const step = step10();
	assert.match(step, /Never run `bin\/worktrees` for a landed Run/);
	assert.match(step, /For a landed Run.*archon complete --force <branch>/);
	assert.doesNotMatch(step, /with the command .*bin\/worktrees gives for/);
	assert.doesNotMatch(step, /only a DEAD row's command removes/);
});

void test("step 10 keeps the full report for worktrees whose provenance is unknown", () => {
	const step = step10();
	assert.match(step, /bin\/worktrees --all/);
	assert.match(step, /DEAD row/);
});

void test("step 10 keeps the withheld rule to adopt first and never force", () => {
	const step = step10();
	assert.match(step, /adopt it first/);
});

/** Step 10's unlanded-Run section, from its opening sentence to the unknown-worktree sentence. */
function unlandedSection(): string {
	const section = step10().match(/For a Run whose work never landed[\s\S]*?(?= For any other worktree)/);
	assert.ok(section, "step 10 names the unlanded Run's cleanup");

	return section[0];
}

void test("step 10 says a refusal on an unlanded branch means an open pull request, unpushed commits, commits found only on that branch, uncommitted changes, or the pull request check itself failed", () => {
	// A bare complete also refuses for unpushed commits, branch-only commits and
	// uncommitted changes, and under Archon 0.19.0 when the pull request check
	// itself fails, so step 10 names every cause, as the Notices do.
	assert.match(unlandedSection(), /refusal means the work still has an open pull request, unpushed commits, commits found only on its branch, or uncommitted changes, or the pull request check itself failed/);
});

void test("step 10 gives the bare command first for a Run that never landed, then --force once its work is dealt with", () => {
	// Every unlanded Run keeps the bare command first, because its branch may hold
	// the only copy of the work and --force would destroy it. A bare complete still
	// refuses such a branch even after the work is pushed or its held pull request
	// is closed, so once the work has been dealt with, step 10 removes the worktree
	// with --force — a withheld Run excepted, which stays on the bare command until
	// it is adopted.
	const section = unlandedSection();
	assert.match(section, /bare `archon complete <branch>` its Notice gives/);
	assert.match(section, /Once an unlanded Run's work has been adopted, landed, carried into a Bead or a pushed branch, or deliberately dropped \(closing any held pull request it will not land\), the Manager removes the worktree with `archon complete --force <branch>`/);
	assert.match(section, /A withheld Run stays on the bare command until it is adopted/);
	assert.match(section, /never clear a withheld Run with `--force`/, "the withheld cleanup still keeps the bare command");
});

void test("step 10 gives --force at once only to a clean research or no-change task Run, and leaves a dirty one on the bare command", () => {
	// A clean research Run and a task that changed nothing carry nothing unlanded,
	// so their removal carries --force at once — but only when the worktree is clean,
	// because a no-commits marker proves an empty git log, not an empty porcelain,
	// and a dirty worktree's uncommitted edits are the only copy.
	const step = step10();
	assert.match(step, /research Run and a task[^.]*finished without changing files and whose worktree is clean, with no uncommitted changes including untracked files[^.]*archon complete --force <branch>/);
	assert.match(step, /a dirty one's Notice gives the bare command instead/);
});

void test("step 10 names a direct removal only for the Run's own cleanup, never for unknown worktrees", () => {
	// The direct `archon complete --force <branch>` belongs to the Run's own cleanup
	// only where nothing unlanded sits on the branch: a landed Run whose landing is
	// the proof, a research Run, or a task that changed nothing. A worktree of
	// unknown provenance goes through the report, so its sentence names only the
	// DEAD row's command, never the direct one.
	const step = step10();
	const unknown = step.match(/For any other worktree[\s\S]*?DEAD row[^;]*;/);
	assert.ok(unknown, "step 10 names the unknown-provenance worktree");
	assert.doesNotMatch(unknown[0], /archon complete --force/);
	assert.match(unknown[0], /DEAD row/);
	assert.match(step, /For a landed Run.*archon complete --force <branch>/);
});
