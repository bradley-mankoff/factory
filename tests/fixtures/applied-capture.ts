/**
 * A successful install's capture, taken and noted through the settings module's
 * shell face as scripts/install.sh does it: `--capture-applied` hands over one
 * `applied_capture` assignment holding the values in use as JSON text, and
 * `--record-applied` notes that text handed back whole at the install's end.
 * The seam is that shell face — the one-line Python bootstrap install runs —
 * so a test stands in for the installer exactly where the installer stands.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const repoRoot = join(import.meta.dirname, "..", "..");
const bootstrap = 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import main; main(sys.argv[2:])';

/** Runs the settings module's shell face under `env`, failing the test when it ends in refusal. */
const shellFace = (env: NodeJS.ProcessEnv, args: Array<string>): string => {
	const result = spawnSync("python3", ["-I", "-S", "-c", bootstrap, join(repoRoot, "bin"), ...args], { encoding: "utf8", env });

	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** The capture one reading hands over, as the JSON text a successful install hands back whole. */
export const captureApplied = (env: NodeJS.ProcessEnv): string => {
	const line = shellFace(env, ["--capture-applied"]).trim();

	assert.ok(line.startsWith("applied_capture='") && line.endsWith("'"), "the capture stands as one shell assignment, as the installer takes it in");

	return line.slice("applied_capture='".length, -1).replaceAll(String.raw`'\''`, "'");
};

/** Notes one capture, handed back whole, as the values a successful install ran with. */
export const recordApplied = (env: NodeJS.ProcessEnv, captured: string): void => {
	shellFace(env, ["--record-applied", captured]);
};

/** A successful install, as scripts/install.sh ends one: capture a reading, note it at the end. */
export const noteApplied = (env: NodeJS.ProcessEnv): void => {
	recordApplied(env, captureApplied(env));
};
