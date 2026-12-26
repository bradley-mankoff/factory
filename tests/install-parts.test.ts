/**
 * What install does beside packages is one setting, PARTS, and every name in it does
 * something (fac-as77.30.5): `commands`, `login-jobs`, `archon-web` and `hub`. The first
 * install carries those names over from the two lines it replaces, and any other name in
 * PARTS stops install before it changes anything.
 *
 * The seam is installation: scripts/install.sh runs on a temporary Mac with stand-ins at the
 * system's edges, and the tests read back that Mac's Profile, links, login jobs and package
 * lists. It misses what real launchd does with a job it is given.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, profileValue, shippedProfile, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** Runs the test's body on a Mac, and removes the Mac whether or not it held. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** An install that must succeed, as all it printed. */
const installed = (mac: Mac): string => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout + result.stderr;
};

/** The names in a folder under the Mac's home, sorted, or none when it is not there. */
const namesIn = (mac: Mac, ...folder: Array<string>): Array<string> => {
	const path = join(mac.home, ...folder);

	return existsSync(path) ? readdirSync(path).sort() : [];
};

/** One Factory pi folder's settings text, which holds its package list. */
const piSettings = (mac: Mac, folder: string): string =>
	readFileSync(join(mac.home, ".local", "share", "factory", folder, "settings.json"), "utf8");

/** Every path under the Mac's home with its size and time of change, so any write shows. */
const everythingIn = (mac: Mac): string =>
	execFileSync("find", [".", "-exec", "stat", "-f", "%N %z %Fm", "{}", "+"], { cwd: mac.home, encoding: "utf8" });

/** The two lines PARTS replaces, as a Mac set up before it holds them. */
const oldLines = [
	'FACTORY_ADDONS="archon-bar commands login-jobs hub"',
	'VETTED_EXTENSIONS="pi-herdr-ding pi-soft-delete herdr-click-open"',
];

/** squashProfile with other lines in place of its own PARTS line. */
const withLines = (...lines: Array<string>): string => squashProfile.replace(/^PARTS=.*$/m, lines.join("\n"));

void test("the first install carries the names that did something into PARTS, does what it did before, and names the rest in one line", () => {
	onMac(makeMac({ profile: withLines(...oldLines) }), (mac) => {
		const printed = installed(mac);

		assert.deepEqual(
			profileValue(mac.home, mac.profile, "PARTS").split(" ").sort(),
			["commands", "hub", "login-jobs"],
			"PARTS holds the three names install acts on",
		);

		const leftOut = printed.split("\n").filter((line) => /archon-bar|pi-herdr-ding|pi-soft-delete|herdr-click-open/.test(line));
		assert.equal(leftOut.length, 1, `one line speaks of the names left out:\n${leftOut.join("\n")}`);

		for (const name of ["archon-bar", "pi-herdr-ding", "pi-soft-delete", "herdr-click-open"]) {
			assert.ok(leftOut[0]?.includes(name), `the line names ${name}`);
		}

		// Recorded from the install before this change, on the same Mac with the same two lines.
		assert.deepEqual(
			namesIn(mac, ".local", "bin").filter((name) => ["archon", "em", "factory", "gm", "pm"].includes(name)),
			["archon", "em", "factory", "gm", "pm"],
			"the same commands",
		);
		assert.deepEqual(
			namesIn(mac, "Library", "LaunchAgents").filter((name) => name.startsWith("factory.")),
			["factory.bdui.plist", "factory.gm.plist", "factory.herdr.plist", "factory.hub.plist", "factory.models.plist", "factory.tmp-sweep.plist", "factory.watchdog.plist"],
			"the same login jobs, the status page's among them, and no Archon web page",
		);

		for (const folder of ["pm-agent", "pi-agent"]) {
			assert.doesNotMatch(piSettings(mac, folder), /ding|soft-delete|click-open|archon-bar/, `${folder} loads no package it did not have`);
		}

		const profile = readFileSync(mac.profile, "utf8");

		for (const line of oldLines) {
			assert.ok(profile.split("\n").includes(`#${line}`), `the old line is left as a comment: ${line}`);
		}

		assert.doesNotMatch(installed(mac), /archon-bar/, "the next install has nothing to say of them");
		assert.equal(readFileSync(mac.profile, "utf8"), profile, "and leaves the Profile as it is");
	});
});

void test("old lines that name nothing carry over to no part, with no word about it", () => {
	onMac(makeMac({ profile: withLines("FACTORY_ADDONS=none", "VETTED_EXTENSIONS=") }), (mac) => {
		assert.doesNotMatch(installed(mac), /PARTS/, "nothing was left out");
		assert.equal(profileValue(mac.home, mac.profile, "PARTS"), "");
		assert.equal(existsSync(join(mac.home, ".local", "bin", "pm")), false, "no command is linked");
	});
});

void test("an unknown name in PARTS stops install, which names it and changes nothing", () => {
	// A Mac with the Factory on it, and one with only its Profile: neither may gain a file.
	const fresh = makeMac({ bare: true, profile: withLines('PARTS="commands archon-bar"', ...oldLines) });
	const running = makeMac({ profile: squashProfile });

	onMac(running, () => {
		onMac(fresh, () => {
			installed(running);
			writeFileSync(running.profile, withLines('PARTS="commands archon-bar"', ...oldLines));

			for (const mac of [running, fresh]) {
				const before = everythingIn(mac);
				const result = mac.install();

				assert.notEqual(result.status, 0, "install stops");
				assert.match(result.stdout + result.stderr, /PARTS.*archon-bar/, "and names the name it does not know");
				assert.equal(everythingIn(mac), before, "nothing in the home folder is changed, the Profile included");
			}
		});
	});
});

void test("a part named in the shell that runs install, and not in the Profile, does nothing", () => {
	onMac(makeMac({ profile: withLines() }), (mac) => {
		mac.env["PARTS"] = "commands";
		installed(mac);
		assert.equal(existsSync(join(mac.home, ".local", "bin", "pm")), false, "no command is linked");
	});
});

/** One run of the setup's add-ons step with the person's yes. */
const chooseAddons = (mac: Mac, ...flags: Array<string>): string =>
	execFileSync(join(mac.home, ".local", "share", "factory", "release", "scripts", "setup"), ["addons", "--yes", ...flags], {
		cwd: mac.home,
		encoding: "utf8",
		env: mac.env,
	});

void test("ticking pi-soft-delete at setup loads it for the Managers and the Runs at the next install, and pi-herdr-ding for the Managers alone", () => {
	onMac(makeMac({ profile: shippedProfile() }), (mac) => {
		installed(mac);
		chooseAddons(mac, "--on", "pi-soft-delete", "--on", "pi-herdr-ding");
		installed(mac);

		assert.match(piSettings(mac, "pm-agent"), /"git:github\.com\/bradley-mankoff\/pi-soft-delete"/, "the Managers load soft delete");
		assert.match(piSettings(mac, "pi-agent"), /"git:github\.com\/bradley-mankoff\/pi-soft-delete"/, "the Runs load it too");
		assert.match(piSettings(mac, "pm-agent"), /"git:github\.com\/bradley-mankoff\/pi-herdr-ding"/, "the Managers load the ding");
		assert.doesNotMatch(piSettings(mac, "pi-agent"), /pi-herdr-ding/, "no Run does");
		assert.ok(existsSync(join(mac.home, ".local", "bin", "pm")), "the ticked parts took effect at the same install");

		chooseAddons(mac, "--off", "pi-soft-delete");
		installed(mac);
		assert.doesNotMatch(piSettings(mac, "pm-agent") + piSettings(mac, "pi-agent"), /pi-soft-delete/, "unticked, neither loads it");
		assert.match(piSettings(mac, "pm-agent"), /pi-herdr-ding/, "and the other tick stands");
	});
});
