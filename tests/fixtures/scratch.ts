/**
 * The suite's one scratch-folder helper (fac-hotw): every folder a test makes through
 * here is registered, and an `after` hook registered when this module is imported removes
 * each registered folder when the test file ends, pass or fail. A test that removes its
 * folder earlier, as many already do, loses nothing: removal is forced, so the file-end
 * pass over a folder already gone is a no-op. Registering at file end, rather than
 * threading a test context through every helper that makes a folder, is what lets callers
 * keep their signatures: a folder's maker never learns about cleanup.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

const made: Array<string> = [];

const removeMade = (): void => {
	for (const path of made.splice(0)) {
		rmSync(path, { recursive: true, force: true });
	}
};

after(removeMade);

/**
 * A fresh scratch folder under tmpdir() whose name starts with `prefix`, removed when
 * the test file ends. This replaces the `mkdtempSync(join(tmpdir(), "<prefix>"))` a test
 * would otherwise write and remember to undo.
 */
export const scratchDir = (prefix: string): string => {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	made.push(dir);

	return dir;
};

/**
 * Register a scratch path a test made some other way — a release archive file, say — for
 * the same file-end removal, returning the path so the call can sit where the path is made.
 */
export const trackScratch = (scratchPath: string): string => {
	made.push(scratchPath);

	return scratchPath;
};
