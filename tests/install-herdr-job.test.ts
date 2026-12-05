/**
 * The herdr login job starts the server the Human's own windows attach to, so FactoryClaw
 * and the Human share one server and one set of Project Managers (fac-6l8). It starts it
 * with the PATH its sidebar needs (fac-0se): herdr-sidebar renders Markdown by running glow
 * by name, so a server launched by launchd with launchd's bare PATH finds no glow and shows
 * Markdown raw. The seam is installation: scripts/install.sh runs on a temporary Mac, and
 * the test reads back the launchd job it wrote, the arguments launchd will run, and the PATH
 * it will hand the server, then asks that PATH where glow is. Nothing here looks inside
 * install.sh or herdr-sidebar.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

type Job = {
	Label: string;
	RunAtLoad: boolean;
	ProgramArguments: Array<string>;
	EnvironmentVariables: Record<string, string>;
};

const jobPath = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents", "factory.herdr.plist");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the launchd job before the test reads its program and PATH. */
function isJob(value: unknown): value is Job {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("Label" in value) || !("RunAtLoad" in value) || !("ProgramArguments" in value) || !("EnvironmentVariables" in value)) {
		return false;
	}

	if (typeof value.Label !== "string" || typeof value.RunAtLoad !== "boolean") {
		return false;
	}

	if (!Array.isArray(value.ProgramArguments)) {
		return false;
	}

	if (!value.ProgramArguments.every(isString)) {
		return false;
	}

	const env: unknown = value.EnvironmentVariables;

	if (typeof env !== "object" || env === null || Array.isArray(env)) {
		return false;
	}

	return Object.values(env).every(isString);
}

/** The launchd job as launchd reads it. */
const jobAt = (mac: Mac): Job => {
	const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", jobPath(mac)], { encoding: "utf8" }));

	if (!isJob(parsed)) {
		throw new Error("plutil did not print the herdr job");
	}

	return parsed;
};

/** Where a PATH names one command, asked of a shell the way the sidebar's own lookup would. */
const which = (command: string, path: string): string =>
	execFileSync("/bin/sh", ["-c", 'command -v "$1"', "sh", command], {
		encoding: "utf8",
		env: { PATH: path },
	}).trim();

void test("the herdr login job runs the default server, naming no session", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// A named server is one the Human's own terminals never attach to, so FactoryClaw
		// could not see a Project Manager he opened and would open a second one (fac-6l8).
		assert.deepEqual(jobAt(mac).ProgramArguments.slice(1), ["server"]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the herdr login job carries a PATH in which herdr-sidebar finds glow", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		// The Human has glow from Homebrew, and the person's own bin folder may hold one too,
		// so the plist names both. The temp Mac has no Homebrew, so this copy in the person's
		// folder is the only one to be found, and the plist still has to name Homebrew's.
		const glow = join(mac.home, ".local", "bin", "glow");
		stub(glow, "exit 0");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = jobAt(mac);
		assert.equal(job.Label, "factory.herdr");
		assert.equal(job.RunAtLoad, true, "the herdr server starts at login");

		const path = job.EnvironmentVariables.PATH;
		// The two folders glow lives in come first, so Homebrew's glow wins over a copy in a
		// standard folder.
		const glowFolders = ["/opt/homebrew/bin", join(mac.home, ".local", "bin")];
		const standardFolders = ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
		const dirs = path.split(":");

		for (const folder of glowFolders) {
			assert.ok(dirs.includes(folder), `the job's PATH names ${folder}: ${path}`);

			for (const standard of standardFolders) {
				assert.ok(dirs.indexOf(folder) < dirs.indexOf(standard), `${folder} comes before ${standard}: ${path}`);
			}
		}

		// The machine running the test may have Homebrew's real glow, so the answer is checked as
		// the folder glow was found in, not as the temp Mac's copy.
		const found = which("glow", path);
		assert.ok(glowFolders.includes(dirname(found)), `the job's PATH finds glow, at ${found}: ${path}`);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
