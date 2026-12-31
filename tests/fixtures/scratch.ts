/**
 * The suite's one scratch-folder helper (fac-hotw, fac-as77.53): every folder a test makes
 * through here is registered, and an `after` hook registered when this module is imported
 * removes each registered folder when the test file ends, pass or fail. A test that removes
 * its folder earlier, as many already do, loses nothing: removal is forced, so the file-end
 * pass over a folder already gone is a no-op. Registering at file end, rather than threading
 * a test context through every helper that makes a folder, is what lets callers keep their
 * signatures: a folder's maker never learns about cleanup.
 *
 * A file-end pass cannot run when the check is killed outright, which is how a day of Runs
 * still left factory-* folders in $TMPDIR after fac-hotw. So every folder here sits under
 * one parent per check, `factory-check-<pid>-<rand>` in $TMPDIR: scripts/check makes the
 * parent for a whole run and exports it as $TMPDIR, and a bare `node --test` run — a scoped
 * check that never passes through scripts/check — gets one per test file process instead,
 * exported the same way so the helpers and the commands tests spawn inherit it. Importing
 * this module sweeps parents no longer in use, by the rule scripts/check states at its top.
 * For a bare run the group is the test runner's, so the parent's `pgid` file, not the pid in
 * its name, says which it is. The file-end pass removes this process's parent after its folders, so a
 * day of Runs leaves nothing either way. A parent whose pid a later, unrelated process has
 * reused reads as still running and is left for a later sweep, never removed under a live
 * check. Removal is as scripts/check states at its top (fac-as77.225.3). A direct
 * factory-* folder carries no pid to judge that way — the folders checks
 * before one-parent-per-check left when they were killed outright — so one untouched for
 * six hours is swept as a leftover, while a fresh one, a test still writing to it, stands.
 * Neither sweep looks inside a live check's parent (fac-as77.139.1): a folder there is
 * that check's in-flight scratch however old its stamp looks, so importing this module
 * looks at $TMPDIR and every folder above it and steps out beside the outermost live
 * check's parent among them, exactly as scripts/check does — a nested check's parent
 * sits inside the outer live check's, and an ordinary folder or a dead check's folder
 * between two live ones does not end the walk out.
 * That six-hour sweep is not limited to test folders: it also takes the Factory's own
 * production scratch in $TMPDIR (factory-land-*, factory-promote-* holding a git worktree,
 * factory-em-merge.*, factory-runs*) once one has stood untouched for six hours. Those
 * folders are short-lived, so a folder that old is a leftover either way.
 *
 * Importing this module also gives the test file a clean start (fac-as77.158.4): it strikes
 * the Manager launch variables a Manager's pane exports, the Run variables a Run exports and
 * the base a Run names for its check, each of which `project-manager/who.ts` and the launchers
 * read to decide whose pi a test started — a Manager's helper, a Run's step, or the person's
 * own — and points git at a global config of this helper's own, with a test identity and no
 * excludes file. A test that wants one of those variables, or another identity, sets it itself
 * in the environment it hands a child; scripts/check does the same for files that never import
 * this helper. The alternative, every test striking the lists itself, is how the same variables
 * kept reaching the pi sessions some tests start.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after } from "node:test";

/** A check parent's name and the pid of the process that owns it: scripts/check names its
 * parent for the check shell, a bare run names its own for the test file process. */
const checkParent = /^factory-check-(\d+)-[A-Za-z0-9]+$/;

// As scripts/check does: bd's writer of usage statistics outlives its command, and would write into a
// folder a test is removing.
process.env.DO_NOT_TRACK = "1";

const made: Array<string> = [];

/** How long a direct factory-* folder may stand untouched before the sweep takes it as a
 * leftover of a killed check from before check parents, or of a helper killed outright
 * since: six hours, where a folder a test is writing to is minutes old. */
const staleDirectMs = 6 * 3_600_000;

/** Whether `target` — a pid, or a process group's id made negative — still runs. Only a
 * definite no-such-process counts as gone: an id another person's process or group now
 * carries (EPERM) is still running, with a parent that is not this check's to take. Node's
 * process.kill failure is an error carrying the reason as its code, and only EPERM counts
 * as still running here; an error with no code is simply not EPERM. */
export const alive = (target: number): boolean => {
	try {
		process.kill(target, 0);

		return true;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "EPERM";
	}
};

/** The process group recorded in `folder`'s `pgid` file when the folder was made, or
 * nothing for a folder made by an older branch, which holds no such file. */
const recordedGroup = (folder: string): number | undefined => {
	let text: string;

	try {
		text = readFileSync(join(folder, "pgid"), "utf8").trim();
	} catch {
		return undefined;
	}

	return /^[1-9]\d*$/.test(text) ? Number(text) : undefined;
};

/** Whether the check parent at `folder`, named for `pid`, is still in use. */
const inUse = (pid: number, folder: string): boolean => alive(pid) || alive(-(recordedGroup(folder) ?? pid));

const giveOwnerAccess = (path: string): void => {
	let entries: Array<string>;

	try {
		const info = lstatSync(path);

		if (info.isSymbolicLink() || !info.isDirectory()) {return;}

		chmodSync(path, (info.mode & 0o7777) | 0o700);
		entries = readdirSync(path);
	} catch {
		return;
	}

	for (const entry of entries) {giveOwnerAccess(join(path, entry));}
};

const removeTree = (path: string): void => {
	try {
		rmSync(path, { recursive: true, force: true });

		return;
	} catch {
		// Could not empty it.
	}

	giveOwnerAccess(path);

	try {
		rmSync(path, { recursive: true, force: true });
	} catch {
		// Left for the next sweep, in silence, as scripts/check leaves it.
	}
};

/** Remove the check parents in `folder` that are no longer in use,
 * as a killed check or test file left them, and the direct factory-* folders that have stood
 * untouched for six hours, as a check from before check parents left them. A failed removal
 * leaves the folder for the next sweep, never a test file that cannot start. */
const sweepCheckParents = (folder: string): void => {
	let entries: Array<string>;

	try {
		entries = readdirSync(folder);
	} catch {
		return;
	}

	// Left for the next sweep where removal still fails: the folder is the next check's
	// problem, not this import's.
	const remove = (entry: string): void => removeTree(join(folder, entry));

	for (const entry of entries) {
		const owner = checkParent.exec(entry);

		if (owner) {
			const pid = Number(owner[1]);

			if (pid === process.pid || inUse(pid, join(folder, entry))) {continue;}

			remove(entry);
			continue;
		}

		if (!entry.startsWith("factory-")) {continue;}

		try {
			if (Date.now() - statSync(join(folder, entry)).mtimeMs > staleDirectMs) {remove(entry);}
		} catch {
			// Gone since the listing, or unreadable: the next sweep reads the folder afresh.
		}
	}
};

// $TMPDIR may carry a trailing slash, which basename and dirname read past the name they
// should see, so the folder is taken without it before either is asked.
const tmpFolder = tmpdir().replace(/\/$/, "") || "/";

/** The outermost live check's parent at or above `folder`, or none. The walk goes on past
 * ordinary folders and dead checks' folders, because a live check may stand above them. */
const outermostLiveCheckParent = (folder: string): string | undefined => {
	let outermost: string | undefined;
	let current = folder;

	while (true) {
		const owner = checkParent.exec(basename(current));

		if (owner && inUse(Number(owner[1]), current)) {outermost = current;}

		const above = dirname(current);

		if (above === current) {return outermost;}

		current = above;
	}
};

// The sweep never looks inside a live check's parent, the same rule scripts/check keeps:
// a folder there is that check's in-flight scratch however old its stamp looks
// (fac-as77.139.1), so the sweep steps out beside the outermost one.
const liveParent = outermostLiveCheckParent(tmpFolder);

sweepCheckParents(liveParent ? dirname(liveParent) : tmpFolder);

/** This process's own check parent, made only when no live check already made one above it:
 * the folder every helper and spawned command inherits, removed at file end after the
 * folders in it. */
const ownParent = liveParent ? undefined : mkdtempSync(join(tmpFolder, `factory-check-${process.pid}-`));

if (ownParent) {
	process.env.TMPDIR = ownParent;

	// Node has no call for its own group, so ps is asked, now, because nobody can ask it of a dead process.
	try {
		writeFileSync(join(ownParent, "pgid"), execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)]));
	} catch {
		// Without the record the parent is judged by its pid, as an older branch's is.
	}
}

/** What `pattern` finds in scripts/check, where the clean start is written down once: a check strikes
 * these names and gives git this config itself, for the test files that never import this helper. */
const inCheck = (pattern: RegExp): string => {
	const found = pattern.exec(readFileSync(join(import.meta.dirname, "..", "..", "scripts", "check"), "utf8"))?.[1];

	if (!found) {throw new Error(`scripts/check holds nothing like ${pattern}`);}

	return found;
};

/** `project-manager/who.ts`'s Manager and Run marks, the Epic and branch a Manager leads, the
 * base a Run names for its check, and the git identity and config a shell may inject. */
const inheritedEnv = new Set(inCheck(/^unset (WORKFLOW_ID .*)$/m).split(" "));

/** The global git config read in place of the person's. */
const gitConfig = join(tmpdir(), `factory-gitconfig-${process.pid}`);

writeFileSync(gitConfig, inCheck(/<<'GITCONFIG'\n(.*?\n)GITCONFIG$/ms));

made.push(gitConfig);

/** Give `env` a clean start, in place: strike what it inherited and point git at the helper's
 * global config and no system config. For a harness that builds a child's environment after
 * a test has filled this process's own again. */
export const cleanStart = (env: NodeJS.ProcessEnv): void => {
	for (const key of Object.keys(env)) {
		if (inheritedEnv.has(key) || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key)) {delete env[key];}
	}

	env.GIT_CONFIG_GLOBAL = gitConfig;
	env.GIT_CONFIG_SYSTEM = "/dev/null";
};

cleanStart(process.env);

const removeMade = (): void => {
	for (const path of made.splice(0)) {removeTree(path);}

	if (ownParent) {removeTree(ownParent);}
};

after(removeMade);

/**
 * A fresh scratch folder under the check parent whose name starts with `prefix`, removed
 * when the test file ends. This replaces the `mkdtempSync(join(tmpdir(), "<prefix>"))` a
 * test would otherwise write and remember to undo.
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
