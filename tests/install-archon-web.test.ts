/**
 * Archon's web page runs at login where the Profile names the archon-web add-on
 * (fac-mre8.16), so a Bead's link to a Run opens the page on a newcomer's Mac.
 * The seam is installation: scripts/install.sh runs on a temporary Mac with
 * stand-ins at the system's edges, and the test reads back the launchd job it
 * wrote, runs that job the way launchd would through the Factory's archon
 * wrapper, and reads what the Archon stand-in was asked for. Nothing here looks
 * inside install.sh.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, shippedProfile, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

type Job = {
	Label: string;
	RunAtLoad: boolean;
	ProgramArguments: Array<string>;
	EnvironmentVariables: Record<string, string>;
};

/** squashProfile names both outside add-ons; this names only the ones the test lists. */
const addonsProfile = (addons: string): string => squashProfile.replace(/^FACTORY_ADDONS=.*$/m, `FACTORY_ADDONS="${addons}"`);

/** The archon-web login job as install leaves it. */
const jobPath = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents", "factory.archon-web.plist");

/** The Factory's archon wrapper, which points Archon at the Profile's home. */
const wrapper = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "commands", "archon");

/** The port Archon's web page listens on: the one place it lives is the pin at the top of install.sh. */
const webPort = pinnedValue("archon_web_port");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the launchd job before the test reads its program. */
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
		throw new Error("plutil did not print the archon-web job");
	}

	return parsed;
};

/** The bootstrap and bootout calls for this job: what tells a second install from the first. */
const bootCalls = (mac: Mac): Array<string> =>
	logOf(mac.logs.launchctl)
		.split("\n")
		.filter((line) => (line.startsWith("bootstrap ") || line.startsWith("bootout ")) && line.includes("factory.archon-web"));

void test("with archon-web named, install writes a login job that runs Archon's web server through the Factory's wrapper", () => {
	const mac = makeMac({ profile: addonsProfile("archon-web") });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = jobAt(mac);
		assert.equal(job.Label, "factory.archon-web");
		assert.equal(job.RunAtLoad, true, "Archon's web page starts at login");
		assert.deepEqual(
			job.ProgramArguments,
			[wrapper(mac), "serve", "--port", webPort],
			"the job runs Archon's web server through the Factory's archon wrapper at the pinned port",
		);
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.archon-web\.plist/, "install loads the job now");

		// Run the job the way launchd would: the wrapper hands Archon the Profile's home.
		const [program, ...args] = job.ProgramArguments;
		const run = spawnSync(program, args, { encoding: "utf8", env: { ...mac.env, PATH: job.EnvironmentVariables.PATH } });
		assert.equal(run.status, 0, run.stderr || run.stdout);
		const archonHome = join(mac.home, "factory-local", ".archon");
		assert.ok(
			logOf(mac.logs.archon).includes(`ARCHON_HOME=${archonHome} LIBRARY=${join(archonHome, "workflows")} args=serve --port ${webPort}`),
			`the wrapper runs Archon from the Profile's home with the web server asked for:\n${logOf(mac.logs.archon)}`,
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install changes nothing for the archon-web job", () => {
	const mac = makeMac({ profile: addonsProfile("archon-web") });

	try {
		assert.equal(mac.install().status, 0);
		const before = { job: readFileSync(jobPath(mac), "utf8"), bootCalls: bootCalls(mac) };

		const again = mac.install();
		assert.equal(again.status, 0, again.stderr || again.stdout);

		assert.equal(readFileSync(jobPath(mac), "utf8"), before.job, "the job file is the one already there");
		assert.deepEqual(bootCalls(mac), before.bootCalls, "the job is left running, not started again");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with archon-web unnamed, install writes no archon-web job", () => {
	// login-jobs alone still writes the herdr and board jobs; archon-web is its own tick,
	// because a Mac such as the other Mac, whose Profile does not name it, gets nothing.
	const mac = makeMac({ profile: addonsProfile("login-jobs") });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(jobPath(mac)), false, "no archon-web login job is written");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /factory\.archon-web/, "no archon-web job is loaded");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install pins Archon's web port at 3090, Archon's default, in the one place the login job reads", () => {
	assert.equal(pinnedValue("archon_web_port"), "3090");
});

void test("the shipped Profile explains the archon-web add-on beside FACTORY_ADDONS", () => {
	const profile = shippedProfile();
	const addonsAt = profile.indexOf("FACTORY_ADDONS=");
	assert.notEqual(addonsAt, -1, "the shipped Profile names FACTORY_ADDONS");
	const explanation = profile.slice(Math.max(0, addonsAt - 2000), addonsAt);
	assert.match(explanation, /archon-web/, "the add-ons explanation in the shipped Profile names archon-web");
});
