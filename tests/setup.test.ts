/**
 * The core tools setup still installs (fac-amz.1): the command the one-command installer
 * ran, kept here for repair. SETUP.md no longer guides them: after the one command
 * installs the core, the guide keeps only the person's own choices (fac-y6zb.3). The seam
 * is setup's command, `scripts/setup <step>`, run on a temporary Mac with stand-ins at
 * the system's edges (brew, npm, pi, the release's curl and the rest of the install
 * fixture), and SETUP.md read the way a newcomer's agent reads it. The test checks the
 * Mac each step leaves behind and the log of the command it ran; it misses what real
 * Homebrew and a real login do, which the Bead's live run proves.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, repoRoot } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The one-line reasons SETUP.md gives, in the order setup walks the steps. */
const reasons = {
	archon: "Archon runs each Workflow in its own worktree, one Run at a time.",
	beads: "Beads records the work a project has and what blocks what.",
	gh: "The GitHub command line tool connects your account and makes a project's repo.",
	herdr: "herdr gives each Project Manager a pane to run in.",
	factory: "The Factory itself runs the Workflows that turn an Idea into merged code.",
} as const;

/** The root install puts the Factory under on a Mac. */
const factoryRoot = (home: string): string => join(home, ".local", "share", "factory");

/** The Factory's own pinned pi, which setup puts in the Factory root. */
const factoryPi = (home: string): string => join(factoryRoot(home), "pi", "node_modules", ".bin", "pi");

/** One setup step, as the agent runs it. */
const setup = (mac: Mac, ...args: Array<string>) =>
	spawnSync(join(repoRoot, "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env: mac.env });

/** One step with the person's yes, which must succeed; a test reads what it printed. */
const setupWithYes = (mac: Mac, step: string): string => {
	const result = setup(mac, step, "--yes");
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** The whole first run in SETUP.md's order: the four core tools, then the Factory itself. */
const firstRun = (mac: Mac): void => {
	setupWithYes(mac, "archon");
	setupWithYes(mac, "beads");
	setupWithYes(mac, "gh");
	setupWithYes(mac, "herdr");
	setupWithYes(mac, "factory");
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

for (const [step, reason] of Object.entries(reasons)) {
	void test(`the ${step} step prints its one-line reason, then installs`, () => {
		onMac(makeMac({ bare: true }), (mac) => {
			assert.ok(setupWithYes(mac, step).includes(reason), `${step} prints its one-line reason before installing`);
		});
	});
}

void test("the archon step installs the Archon release the Factory pins", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "archon");

		const archon = execFileSync(join(factoryRoot(mac.home), "archon", "bin", "archon"), ["--version"], {
			encoding: "utf8",
			env: mac.env,
		});

		assert.match(archon, new RegExp(`archon v${pinnedValue("archon_version").replaceAll(".", String.raw`\.`)}`), "the Archon install is the pinned release");
	});
});

void test("the beads, gh and herdr steps install their formulae with Homebrew", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "beads");
		setupWithYes(mac, "gh");
		setupWithYes(mac, "herdr");
		assert.deepEqual(
			logOf(mac.logs.brew).trim().split("\n"),
			["install beads", "install gh", "install herdr"],
			"Homebrew installed the three core tools, one per step",
		);
	});
});

void test("the factory step installs the Factory core the four tools are for", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "factory");
		assert.ok(existsSync(join(factoryRoot(mac.home), "bin", "factory")), "the Factory's commands are installed");
		assert.ok(existsSync(join(factoryRoot(mac.home), "project-manager", "start")), "the Project Manager is installed");
	});
});

void test("the beads step without the person's yes installs nothing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "beads");
		assert.notEqual(result.status, 0, "setup stops when there is no yes");
		assert.ok(result.stdout.includes(reasons.beads), "the person is told what Beads is for");
		assert.match(result.stdout, /nothing was installed/i, "setup says it did not install on no answer");
		assert.equal(logOf(mac.logs.brew), "", "Homebrew ran though the person gave no yes");
	});
});

void test("the first run leaves the person's own pi and its folder as they were", () => {
	onMac(makeMac({ bare: true, personalPiVersion: "1.2.0" }), (mac) => {
		const personalSettings = join(mac.home, ".pi", "agent", "settings.json");
		writeFileSync(personalSettings, '{"packages":["npm:their-own"]}\n');
		firstRun(mac);
		const personal = execFileSync("pi", ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(personal, "1.2.0\n", "the pi the person already runs keeps its version");
		assert.equal(
			readFileSync(personalSettings, "utf8"),
			'{"packages":["npm:their-own"]}\n',
			"the person's pi folder is unchanged",
		);

		const installs = logOf(mac.logs.npm)
			.split("\n")
			.filter((line) => line.startsWith("install "))
			.join("\n");

		assert.doesNotMatch(installs, /(^|\s)(-g|--global)(\s|$)/m, "npm never installs a pi the person's PATH finds");
	});
});

void test("the first run pins the Factory's own pi in the Factory root", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		firstRun(mac);
		assert.equal(
			execFileSync(factoryPi(mac.home), ["--version"], { encoding: "utf8", env: mac.env }),
			`${pinnedValue("manager_pi_version")}\n`,
			"the Factory's own pi is pinned",
		);
		assert.ok(
			logOf(mac.logs.npm).includes(
				`install --prefix ${join(factoryRoot(mac.home), "pi")} --silent @earendil-works/pi-coding-agent@${pinnedValue("manager_pi_version")}`,
			),
			"npm installs the pinned pi into the Factory's own folder",
		);
	});
});

for (const step of ["github", "models", "projects", "addons", "phone"]) {
	void test(`SETUP.md guides the ${step} choice the person makes`, () => {
		const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
		assert.ok(guide.includes(`scripts/setup ${step}`), `SETUP.md guides the ${step} choice`);
	});
}

void test("SETUP.md installs nothing the one command installed and asks no yes per core tool", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");

	for (const step of ["archon", "beads", "herdr", "factory"]) {
		assert.equal(
			guide.includes(`scripts/setup ${step} --yes`),
			false,
			`SETUP.md names no ${step} install`,
		);
	}

	assert.equal(guide.includes("scripts/setup gh --yes"), false, "SETUP.md names no GitHub tool install");

	for (const reason of Object.values(reasons)) {
		assert.equal(guide.includes(reason), false, "SETUP.md gives no core tool's one-line install reason");
	}
});

void test("SETUP.md starts with the model's sign-in when the Factory's pi has none", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /`\/login`/, "SETUP.md names pi's own sign-in");
	assert.ok(
		guide.indexOf("/login") < guide.indexOf("Connect GitHub"),
		"the sign-in comes before the first choice",
	);
});
