/**
 * A newcomer's install brings the Beads board (fac-mre8.7): with the login-jobs part
 * ticked and no bdui on the Mac, install brings beads-ui with npm at the pinned version
 * and writes the board's login job instead of skipping it, and the one-command installer
 * names the Beads board in what it will install where the Profile ticks login-jobs.
 * The seam is installation: scripts/install.sh and scripts/install-command run on a
 * temporary Mac with stand-ins at the system's edges, and the test reads back what
 * install left and what the command printed. Nothing here looks inside either script.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, profileWithParts, repoRoot, squashProfile } from "./fixtures/install-mac.ts";

/** The board's login job as install leaves it. */
const boardJob = (home: string): string => join(home, "Library", "LaunchAgents", "factory.bdui.plist");

void test("with login-jobs ticked and no bdui, install brings beads-ui at the pinned version and writes the board's login job", () => {
	const mac = makeMac({ profile: profileWithParts("login-jobs") });

	// The installing shell finds no bdui: the stand-in is removed and every PATH folder
	// holding a real one is dropped, so `command -v bdui` fails the way it does on a
	// newcomer's Mac (fac-mre8.7).
	rmSync(join(dirname(mac.home), "bin", "bdui"), { force: true });
	const keep = new Set([join(dirname(mac.home), "bin"), join(mac.home, ".homebrew", "bin")]);
	mac.env.PATH = (mac.env.PATH ?? "")
		.split(":")
		.filter(Boolean)
		.filter((dir) => {
			if (keep.has(dir) || dir.startsWith(`${mac.home}/`)) {return true;}

			try {
				return !existsSync(join(dir, "bdui"));
			} catch {
				return true;
			}
		})
		.join(":");

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const pinned = pinnedValue("bdui_version");
		assert.ok(
			logOf(mac.logs.npm).includes(`beads-ui@${pinned}`),
			`install brings beads-ui at the pinned version ${pinned}:\n${logOf(mac.logs.npm)}`,
		);
		assert.ok(existsSync(boardJob(mac.home)), "the board's login job is written");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.bdui\.plist/, "install loads the board's job now");
		assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /skipped the board's login job/, "install skips nothing instead of printing the skip");

		const reported = execFileSync("bdui", ["--version"], { encoding: "utf8", env: mac.env }).trim();
		assert.equal(reported, pinned, "the bdui on PATH after install is the pinned version");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The one-command installer the person pipes into sh. */
const command = join(repoRoot, "scripts", "install-command");

/** The script's bytes, as the person's pipe feeds them to sh, answering its one question with no. */
const listRun = (home: string, env: NodeJS.ProcessEnv) => {
	const tty = join(dirname(home), "tty-answer");
	writeFileSync(tty, "no\n");

	return spawnSync("sh", [], { cwd: home, encoding: "utf8", env: { ...env, FACTORY_TTY: tty }, input: readFileSync(command, "utf8") });
};

void test("the one command names the Beads board where login-jobs is ticked and not where it is unticked", () => {
	const ticked = makeMac({ profile: profileWithParts("login-jobs") });
	const unticked = makeMac({ profile: profileWithParts("commands") });

	try {
		const listed = listRun(ticked.home, ticked.env);
		assert.match(listed.stdout, /^- beads-ui \(the Beads board, started at login\)$/m, "the list names the Beads board when login-jobs is ticked");

		const plain = listRun(unticked.home, unticked.env);
		assert.doesNotMatch(`${plain.stdout}${plain.stderr}`, /Beads board/, "the list names no board when login-jobs is unticked");
	} finally {
		rmSync(dirname(ticked.home), { recursive: true, force: true });
		rmSync(dirname(unticked.home), { recursive: true, force: true });
	}
});

void test("on a Profile from before PARTS, the one command says the Beads board depends on login-jobs", () => {
	const mac = makeMac({ profile: squashProfile.replace(/^PARTS=/m, "FACTORY_ADDONS=") });

	try {
		assert.match(listRun(mac.home, mac.env).stdout, /^- beads-ui .*if this Mac's Profile names login-jobs/m);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
