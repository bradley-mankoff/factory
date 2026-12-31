/**
 * One copy of the assistant door's packages for a test file, kept on this Mac between checks.
 *
 * The kept packages stand in `~/.cache/factory/door-kit/<key>`, where the key is a hash of the
 * script header of `bin/assistant-door`, which holds the pins, so a changed pin finds nothing kept
 * and downloads afresh. A test never runs a door on the kept folder itself: this helper takes a
 * copy-on-write copy (`cp -cR`) of it into a scratch folder, proves that copy offline with
 * `uv sync --script <the door's program>` (its exit code alone decides), and hands back the uv
 * environment that names the copy with `UV_OFFLINE=1`. It never starts the door, so a broken
 * door is found by the tests that start it, in the door's own words. A copy that fails its
 * proof is made once more, because another check may just have been replacing the kept folder;
 * a copy that fails again, and nothing kept at all, leads to a download. The download fills a
 * temporary folder beside the kept one, proves a copy of it offline and publishes it by rename,
 * with the environments uv made while filling left out of what is kept, each copy making its own. Two
 * checks that find nothing kept may both download: the first to publish wins, and the other goes
 * on with the copy it proved from its own download. A download is tried again when it stalls or
 * fails, bounded by a time limit each try; when every try fails the error says the door's packages
 * could not be downloaded, remembered for the rest of this test file so later calls fail at once
 * with the same words. Kept packages older than a day are fetched afresh before they are used,
 * with one try of at most 60 seconds; when that try fails, the kept ones are used as they are and
 * nothing fails. A download also removes kept folders of other pins older than thirty days, and
 * fill folders a killed check left behind once they are a day old.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { scratchDir } from "./scratch.ts";

const doorProgram = join(import.meta.dirname, "..", "..", "bin", "assistant-door");

const DAY_MS = 86_400_000;
const PRUNE_AGE_MS = 30 * DAY_MS;
const PROOF_TIMEOUT_MS = 60_000;
const REFRESH_TIMEOUT_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const DOWNLOAD_ATTEMPTS = 2;

export type DoorKitOptions = {
	/** The folder holding the kept kits, one folder per pin key inside it. Left out, `~/.cache/factory/door-kit`. */
	cacheHome?: string;
	/** Bounds every run of uv this helper makes: each download try, the one fresh try for stale packages and each offline proof. Left out, a download try gets 180 seconds and a fresh try or a proof 60. */
	timeoutMs?: number;
};

export type DoorKitEnv = {
	UV_CACHE_DIR: string;
	UV_PYTHON_INSTALL_DIR: string;
	UV_OFFLINE: string;
};

type Place = {
	cacheHome: string;
	kept: string;
	key: string;
};

/** Which folder stands at the kept path, by the identity a rename to that path changes. */
type KeptIdentity = {
	dev: number;
	ino: number;
	mtimeMs: number;
};

/** The identity of the folder standing at `folder`, or nothing where nothing stands or can be read. */
const identityOf = (folder: string): KeptIdentity | undefined => {
	try {
		const info = statSync(folder);

		return { dev: info.dev, ino: info.ino, mtimeMs: info.mtimeMs };
	} catch {
		return undefined;
	}
};

/** Whether two identities name the same standing folder. */
const sameIdentity = (a: KeptIdentity | undefined, b: KeptIdentity | undefined): boolean =>
	a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino && a.mtimeMs === b.mtimeMs;

/** The script header of the door: the lines between its `/// script` markers, which hold the pins. */
const scriptHeader = (door: string): string => {
	const lines = readFileSync(door, "utf8").split("\n");
	const start = lines.findIndex((line) => line.trim() === "# /// script");

	if (start < 0) {return lines.join("\n");}

	const end = lines.findIndex((line, index) => index > start && line.trim() === "# ///");

	return lines.slice(start + 1, end < 0 ? undefined : end).join("\n");
};

/** The kept folder's key: a hash of the door's script header, so changed pins find nothing kept. */
const kitKey = (): string => createHash("sha256").update(scriptHeader(doorProgram)).digest("hex");

/** The uv environment naming one kit folder (kept, filled or copied), both its folders inside it. */
const envFor = (folder: string): DoorKitEnv => ({
	UV_CACHE_DIR: join(folder, "cache"),
	UV_PYTHON_INSTALL_DIR: join(folder, "python"),
	UV_OFFLINE: "1",
});

/** The line naming a timed-out run where one stands, else the first line said: a progress line must not hide that the try was cut off. */
const failureLine = (said: string): string => {
	const lines = said.split("\n");

	const timedOut = lines.find((line) => {
		const lower = line.toLowerCase();

		return lower.includes("timed out") || lower.includes("etimedout");
	});

	return (timedOut ?? lines.find((line) => line.trim()))?.trim().slice(0, 200) ?? "";
};

/**
 * Runs `uv sync --script <the door's program>` under `uvEnv`, bounded by `timeoutMs`, and says
 * whether uv succeeded, by its exit code alone. The sync installs what the program's header names
 * and runs nothing, so the door itself is never started here. `--quiet` keeps uv's errors and
 * drops its progress line, so a failure names uv's reason, not a path. Offline, a missing
 * package fails at once with uv's words instead of waiting on a download.
 */
const runUvSync = (uvEnv: DoorKitEnv, offline: boolean, timeoutMs: number) => {
	const env: NodeJS.ProcessEnv = { ...process.env, ...uvEnv };

	if (offline) {env.UV_OFFLINE = "1";} else {delete env.UV_OFFLINE;}

	// Detached, so a cut-off run is killed as its whole group, as tests/fixtures/door-server.ts
	// kills its doors: killing uv alone would leave anything uv started running behind.
	const done = spawnSync("uv", ["sync", "--script", doorProgram, "--quiet"], { env, encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", detached: true, maxBuffer: 16_777_216 });

	if (done.error?.code === "ETIMEDOUT" && done.pid !== undefined) {
		try {process.kill(-done.pid, "SIGKILL");} catch { /* the group is already gone */ }
	}

	const said = `${done.stdout ?? ""}\n${done.stderr ?? ""}\n${done.error?.message ?? ""}`;

	return { ok: done.status === 0, said };
};

/** A copy-on-write copy of `source` in a scratch folder of its own, both uv folders made inside it. */
const copyFrom = (source: string): string => {
	const copy = join(scratchDir("door-kit-"), "kit");

	try {
		execFileSync("cp", ["-cR", source, copy], { stdio: "pipe" });
	} catch {
		// A disk copy-on-write cannot clone to gets the plain copy, as cloneFolder copies.
		rmSync(copy, { recursive: true, force: true });
		execFileSync("cp", ["-R", source, copy], { stdio: "pipe" });
	}

	mkdirSync(join(copy, "cache"), { recursive: true });
	mkdirSync(join(copy, "python"), { recursive: true });

	return copy;
};

/** A proved copy of `source`, or nothing where neither of two copies synced offline: the second copy covers another check just replacing the kept folder under the first. */
const provedCopy = (source: string, timeoutMs: number): DoorKitEnv | undefined => {
	for (let attempt = 0; attempt < 2; attempt++) {
		let copy: string;

		try {
			copy = copyFrom(source);
		} catch {
			continue;
		}

		if (runUvSync(envFor(copy), true, timeoutMs).ok) {return envFor(copy);}

		rmSync(dirname(copy), { recursive: true, force: true });
	}

	return undefined;
};

/** Takes the environments uv made inside a cache folder out of it, so what is kept has none. */
const stripEnvironments = (cacheDir: string): void => {
	for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
		if (entry.isDirectory() && entry.name.startsWith("environments-")) {
			rmSync(join(cacheDir, entry.name), { recursive: true, force: true });
		}
	}
};

/**
 * Publishes a filled folder as the kept one by rename, replacing only the folder `replaceIdentity`
 * names (the one this caller found stale or unusable), moved aside first. Where another folder
 * stands there — a rival's, or any where this caller found nothing kept — nothing is replaced:
 * the rival's stands, and this caller's proved copy is its own download.
 */
const publish = (filled: string, place: Place, replaceIdentity: KeptIdentity | undefined): void => {
	const current = identityOf(place.kept);

	if (current && !sameIdentity(current, replaceIdentity)) {return;}

	let aside: string | undefined;

	if (current) {
		aside = join(place.cacheHome, `.old-${place.key.slice(0, 12)}-${process.pid}-${randomInt(1_000_000_000)}`);

		try {
			renameSync(place.kept, aside);
		} catch {
			aside = undefined;
		}
	}

	try {
		renameSync(filled, place.kept);
	} catch {
		if (existsSync(place.kept)) {
			// A rival published first and wins: the aside folder goes, and the caller's proved copy stands.
			if (aside) {rmSync(aside, { recursive: true, force: true });}
		} else if (aside) {
			try {renameSync(aside, place.kept);} catch { /* the aside folder is already gone, and the caller's proved copy stands */ }
		}

		return;
	}

	if (aside) {rmSync(aside, { recursive: true, force: true });}

	const now = new Date();

	utimesSync(place.kept, now, now);
};

/** Removes kept folders of other pins older than thirty days from the cache home, and fill or aside folders a killed check left behind once they are a day old. */
const pruneOldKits = (place: Place): void => {
	let entries;

	try {
		entries = readdirSync(place.cacheHome, { withFileTypes: true });
	} catch {
		return;
	}

	for (const entry of entries) {
		if (entry.name === place.key || !entry.isDirectory()) {continue;}

		const folder = join(place.cacheHome, entry.name);

		const limit = entry.name.startsWith(".fill-") || entry.name.startsWith(".old-") ? DAY_MS : PRUNE_AGE_MS;

		try {
			if (Date.now() - statSync(folder).mtimeMs > limit) {
				rmSync(folder, { recursive: true, force: true });
			}
		} catch {
			// Gone since the listing, or unreadable: the next download looks again.
		}
	}
};

/** One download into a temporary folder beside the kept one, proved on a copy offline and published by rename, naming what uv said where it stalls, fails or does not prove. */
const attemptDownload = (place: Place, replaceIdentity: KeptIdentity | undefined, fillTimeoutMs: number, proofTimeoutMs: number): DoorKitEnv => {
	const filled = mkdtempSync(join(place.cacheHome, `.fill-${place.key.slice(0, 12)}-`));

	try {
		mkdirSync(join(filled, "cache"), { recursive: true });
		mkdirSync(join(filled, "python"), { recursive: true });

		const downloaded = runUvSync(envFor(filled), false, fillTimeoutMs);

		if (!downloaded.ok) {
			throw new Error(failureLine(downloaded.said) || "uv sync did not succeed");
		}

		stripEnvironments(join(filled, "cache"));

		const env = provedCopy(filled, proofTimeoutMs);

		if (!env) {throw new Error("the downloaded packages did not work offline");}

		publish(filled, place, replaceIdentity);
		pruneOldKits(place);

		return env;
	} finally {
		rmSync(filled, { recursive: true, force: true });
	}
};

/** Failures this process already had, by cache folder and in their first words, so a later call in the same test file fails at once instead of downloading again. */
const failedDownloads = new Map<string, string>();

/**
 * The uv environment of a test file's own proved copy of the door's kept packages, downloading
 * and keeping them first where nothing usable is kept, as the header at the top of this file says.
 * Each call takes a fresh copy, so a test file calls once and keeps the environment it is given.
 */
export const doorKitEnv = (options: DoorKitOptions = {}): DoorKitEnv => {
	const cacheHome = resolve(options.cacheHome ?? join(homedir(), ".cache", "factory", "door-kit"));
	const remembered = failedDownloads.get(cacheHome);

	if (remembered) {throw new Error(remembered);}

	const key = kitKey();
	const place: Place = { cacheHome, kept: join(cacheHome, key), key };
	const proofTimeoutMs = options.timeoutMs ?? PROOF_TIMEOUT_MS;
	const refreshTimeoutMs = options.timeoutMs ?? REFRESH_TIMEOUT_MS;
	const downloadTimeoutMs = options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;

	mkdirSync(cacheHome, { recursive: true });

	const replaceIdentity = identityOf(place.kept);

	let lastSaid = "";

	if (existsSync(place.kept)) {
		const stale = ((): boolean => {
			try {
				return Date.now() - statSync(place.kept).mtimeMs > DAY_MS;
			} catch {
				return false;
			}
		})();

		if (stale) {
			try {
				return attemptDownload(place, replaceIdentity, refreshTimeoutMs, proofTimeoutMs);
			} catch (error) {
				lastSaid = error instanceof Error ? error.message : "";
			}
		}

		const env = provedCopy(place.kept, proofTimeoutMs);

		if (env) {return env;}
	}

	for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS; attempt++) {
		try {
			return attemptDownload(place, replaceIdentity, downloadTimeoutMs, proofTimeoutMs);
		} catch (error) {
			lastSaid = error instanceof Error ? error.message : "";
		}
	}

	const message = `the door's packages could not be downloaded${lastSaid ? `: ${lastSaid}` : ""}`;

	failedDownloads.set(cacheHome, message);
	throw new Error(message);
};
