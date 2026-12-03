/**
 * A landed Run's own cleanup is direct (fac-dpn): bin/land proved its content into the
 * destination seconds earlier, so the Project Manager checks the landing record and runs
 * the named command, with no worktrees invocation and no DEAD vocabulary. The full
 * report stays for worktrees whose provenance is unknown. The seam is the text of step 10
 * in project-manager/instructions.md.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const instructions = readFileSync(join(root, "project-manager", "instructions.md"), "utf8");

/** Step 10's text, from its heading to the next heading or bold step. */
function step10(): string {
	const start = instructions.indexOf("10. **Clean up the Run.**");
	assert.ok(start >= 0, "the instructions hold step 10");
	const rest = instructions.slice(start);
	const next = rest.slice("10. **Clean up the Run.**".length).search(/\n(?:## |[0-9]+\. \*\*)/);
	return next < 0 ? rest : rest.slice(0, "10. **Clean up the Run.**".length + next);
}

test("step 10 removes a landed Run's worktree directly, citing the landing as proof", () => {
	const step = step10();
	assert.match(step, /archon complete --force <branch>/);
	assert.match(step, /landing/i);
	assert.match(step, /proof/i);
});

test("step 10 never routes a landed Run's own cleanup through the worktrees report", () => {
	const step = step10();
	assert.match(step, /Never run `bin\/worktrees` for a landed Run/);
	for (const sentence of step.split(/(?<=[.!])\s+/)) {
		if (/^Never run/.test(sentence)) continue;
		assert.doesNotMatch(sentence, /with the command .*bin\/worktrees gives for/);
		assert.doesNotMatch(sentence, /only a DEAD row's command removes/);
		if (/landed Run/.test(sentence)) {
			assert.doesNotMatch(sentence, /run `[^`]*worktrees[^`]*` in this repo and run the command it gives/);
		}
	}
});

test("step 10 keeps the full report for worktrees whose provenance is unknown", () => {
	const step = step10();
	assert.match(step, /bin\/worktrees --all/);
	assert.match(step, /DEAD row/);
});

test("step 10 keeps the withheld rule to adopt first and never force", () => {
	const step = step10();
	assert.match(step, /adopt it first/);
});

test("step 10 names a direct removal only for the Run's own cleanup, never for unknown worktrees", () => {
	// The direct `archon complete --force <branch>` belongs to the Run's own cleanup:
	// a landed Run whose landing is the proof, or an unlanded Run the Manager has
	// already inspected. A worktree of unknown provenance goes through the report,
	// so its sentence names only the DEAD row's command, never the direct one.
	const step = step10();
	for (const sentence of step.split(/(?<=[.!])\s+/)) {
		if (/provenance is unknown/.test(sentence)) {
			assert.doesNotMatch(sentence, /archon complete --force/);
		assert.match(sentence, /DEAD row/);
		}
	}
	assert.match(step, /For a landed Run.*archon complete --force <branch>/);
});
