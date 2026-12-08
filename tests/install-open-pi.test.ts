/**
 * After the core installs, the one command opens the Factory's own pi with the setup
 * guide (fac-y6zb.3). The seam is the command on the stand-in Mac: the test runs the
 * script as a person would, piped into sh with a temporary HOME and stand-ins at the
 * system's edges, and reads back what the Factory's own pi was asked. The person's own
 * pi is a decoy logging elsewhere, so a command that opened the wrong pi would leave
 * the Factory's log empty and mark the decoy's. Nothing here reads the script's
 * insides, and no test reaches past this Mac.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, releaseArchive, repoRoot } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The one-command installer the person pipes into sh. */
const command = join(repoRoot, "scripts", "install-command");

/** The Factory root on the stand-in Mac, which the installer fills. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** Run the test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** The script's bytes, as the person's pipe feeds them to sh. */
const piped = (): string => readFileSync(command, "utf8");

/** Run the installer as the person does, piped into sh. */
const pipedRun = (mac: Mac, env: NodeJS.ProcessEnv, args: Array<string> = []) =>
	spawnSync("sh", args, { cwd: mac.home, encoding: "utf8", env, input: piped() });

/** What the Factory's own pi got as its standard input, beside its call log. The stand-in
 * writes it only when the run sets PI_CAPTURE_STDIN (see tests/fixtures/install-mac.ts).
 */
const stdinOf = (mac: Mac): string => logOf(`${mac.logs.pi}.stdin`);

void test("after a yes, it opens the Factory's own pi with the setup guide, never the person's", () => {
	onMac(makeMac({ blank: true, personalPiVersion: "1.2.0" }), (mac) => {
		// The person's own pi, as a decoy logging elsewhere: any guide call through it
		// lands here, never in the Factory pi's log. It still answers --version as the
		// person sees it, so the install leaves their setup alone.
		const personalLog = join(dirname(mac.home), "personal-pi.log");
		const personalPi = mac.env.PATH.split(":")
			.map((dir) => join(dir, "pi"))
			.find((candidate) => existsSync(candidate));
		assert.ok(personalPi, "the stand-in Mac starts with a personal pi on PATH");
		writeFileSync(
			personalPi,
			`#!/bin/sh\nprintf '%s\\n' "$*" >> "${personalLog}"\nif [ "$1" = "--version" ]; then printf '1.2.0\\n'; fi\nexit 0\n`,
		);
		chmodSync(personalPi, 0o755);

		const release = releaseArchive();
		const tty = join(dirname(mac.home), "tty-answer");
		writeFileSync(tty, "yes\n");
		const env = {
			...mac.env,
			PI_CAPTURE_STDIN: "1",
			FACTORY_TTY: tty,
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const result = pipedRun(mac, env);
			assert.equal(result.status, 0, result.stderr || result.stdout);

			const factoryPi = join(factoryRoot(mac), "commands", "pi");
			assert.equal(existsSync(factoryPi), true, "the Factory's own pi is installed");
			const guide = join(factoryRoot(mac), "release", "SETUP.md");
			assert.equal(existsSync(guide), true, "the installed release holds the setup guide");

			const opened = logOf(mac.logs.pi);
			assert.ok(
				opened.includes("SETUP.md"),
				`the Factory's own pi was started with the setup guide:\n${opened}`,
			);
			assert.ok(
				opened.includes(join(factoryRoot(mac), "release", "SETUP.md")),
				`the guide it opened is the installed release's, never a clone's:\n${opened}`,
			);
			assert.ok(
				opened.includes(join(factoryRoot(mac), "pm-agent")),
				`it ran as the Factory's own pi folder:\n${opened}`,
			);
			assert.equal(
				logOf(personalLog).includes("SETUP.md"),
				false,
				"the person's own pi was never opened with the guide",
			);
			const stdinSeen = stdinOf(mac);
			assert.ok(
				stdinSeen.includes("yes"),
				`the Factory's pi read its standard input from the terminal, not the pipe:\n${stdinSeen}`,
			);
			assert.equal(
				stdinSeen.includes("#!/bin/sh") || stdinSeen.includes("This will install"),
				false,
				`the Factory's pi was not fed the pipe the command arrived through:\n${stdinSeen}`,
			);
			assert.equal(
				spawnSync("pi", ["--version"], { encoding: "utf8", env }).stdout,
				"1.2.0\n",
				"the pi the person already runs keeps its version",
			);
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("a no opens no pi at all", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		const tty = join(dirname(mac.home), "tty-answer");
		writeFileSync(tty, "no\n");
		const env = {
			...mac.env,
			FACTORY_TTY: tty,
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const result = pipedRun(mac, env);
			assert.notEqual(result.status, 0, "a no stops the install");
			assert.equal(logOf(mac.logs.pi), "", "no pi was started on a no");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("an unattended run installs and prints the line that opens the Factory's pi, opening none itself", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		const env = {
			...mac.env,
			PI_CAPTURE_STDIN: "1",
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const result = pipedRun(mac, env, ["-s", "--", "--yes"]);
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.equal(logOf(mac.logs.pi).includes("SETUP.md"), false, "an unattended run opens no pi itself");
			assert.equal(stdinOf(mac), "", "an unattended run starts no pi to read standard input");
			assert.equal(existsSync(join(factoryRoot(mac), "bin", "factory")), true, "the unattended run still installs the Factory");
			const output = `${result.stdout}${result.stderr}`;
			assert.ok(output.includes("Factory's own pi"), `the run names the Factory's own pi:\n${output}`);
			assert.ok(output.includes("SETUP.md"), `the printed line opens the setup guide:\n${output}`);
			assert.ok(
				output.includes(join(factoryRoot(mac), "release", "SETUP.md")),
				`the printed line names the installed release's guide:\n${output}`,
			);
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("with no terminal to read, it stops at the question and installs nothing", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		const env = {
			...mac.env,
			PI_CAPTURE_STDIN: "1",
			FACTORY_TTY: join(dirname(mac.home), "no-such-terminal"),
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const result = pipedRun(mac, env);
			assert.notEqual(result.status, 0, "with no terminal the install asks nothing and stops");
			assert.equal(logOf(mac.logs.pi).includes("SETUP.md"), false, "no pi was started with no terminal to read");
			assert.equal(stdinOf(mac), "", "no pi started to read standard input");
			assert.equal(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), false, "nothing was installed with no terminal");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("a guided step runs from the unpacked release with no clone", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		const env = {
			...mac.env,
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const installed = pipedRun(mac, env, ["-s", "--", "--yes"]);
			assert.equal(installed.status, 0, installed.stderr || installed.stdout);
			const setup = join(factoryRoot(mac), "release", "scripts", "setup");
			assert.equal(existsSync(setup), true, "the unpacked release holds the setup step");
			const result = spawnSync(setup, ["projects", "--yes"], { cwd: mac.home, encoding: "utf8", env: mac.env });
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.equal(existsSync(join(mac.home, "Projects")), true, "the projects step made the folder from the release copy");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("the README tells a newcomer to paste the one command, and names nothing else to clone or keep", () => {
	const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
	const install = readme.slice(readme.indexOf("## Install"), readme.indexOf("## Set up a project"));
	assert.ok(
		install.includes("curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh"),
		"the Install section gives the one pasted command",
	);
	assert.equal(install.includes("git clone"), false, "the Install section names no clone");
	assert.match(install, /keeps? no folder/i, "the Install section says it keeps no folder");
	assert.equal(install.includes("scripts/install.sh"), false, "the Install section names no script a clone would run");
});

void test("every guided step the guide names is a choice that runs with no clone", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	const steps = [...guide.matchAll(/scripts\/setup ([a-z]+)/g)].map((match) => match[1]);
	assert.ok(steps.length > 0, "the guide names guided steps");
	for (const step of steps) {
		assert.ok(
			["github", "models", "projects", "addons", "phone"].includes(step),
			`the guided ${step} step is a choice that runs from the installed copy, never a core install`,
		);
	}
	assert.ok(guide.includes("release/scripts/setup"), "the guide runs each step from the installed release");
});
