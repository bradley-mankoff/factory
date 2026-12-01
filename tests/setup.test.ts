/**
 * The guided first run (fac-amz.1): a newcomer's agent follows SETUP.md, which asks a yes
 * after one line on why the Factory needs each core tool. The seam is setup's command,
 * `scripts/setup <step>`, run on a temporary Mac with stand-ins at the system's edges (brew,
 * npm, pi, the release's curl and the rest of the install fixture), and SETUP.md read the
 * way a newcomer's agent reads it. The test checks the Mac each step leaves behind and the
 * log of the command it ran; it misses what real Homebrew and a real login do, which the
 * Bead's live run proves.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, repoRoot, type Mac } from "./fixtures/install-mac.ts";

/** The reasons SETUP.md gives, one line each, in the order setup walks them. */
const reasons = {
	archon: "Archon runs each Workflow in its own worktree, one Run at a time.",
	beads: "Beads records the work a project has and what blocks what.",
	gh: "The GitHub command line tool connects your account and makes a project's repo.",
	herdr: "herdr gives each Project Manager a pane to run in.",
} as const;

/** One setup step, as the agent runs it after the person's yes. */
const setup = (mac: Mac, ...args: string[]) =>
	spawnSync(join(repoRoot, "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env: mac.env });

/** The Factory's own pinned pi, which setup puts in the Factory root. */
const factoryPi = (home: string): string => join(home, ".local", "share", "factory", "pi", "node_modules", ".bin", "pi");

test("a first run installs each core tool and says the one-line reason as it starts", () => {
	const mac = makeMac({ bare: true });
	try {
		for (const [step, reason] of Object.entries(reasons)) {
			const result = setup(mac, step, "--yes");
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.ok(result.stdout.includes(reason), `${step} prints its one-line reason before installing`);
		}

		const archon = execFileSync(join(mac.home, ".local", "share", "factory", "archon", "bin", "archon"), ["--version"], {
			encoding: "utf8",
			env: mac.env,
		});
		assert.match(archon, /archon v0\.14\.0/, "the Archon install is the pinned release");
		assert.deepEqual(logOf(mac.logs.brew).trim().split("\n"), ["install beads", "install gh", "install herdr"]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("the factory step installs the Factory core the four tools are for", () => {
	const mac = makeMac({ bare: true });
	try {
		const result = setup(mac, "factory", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "factory")), "the Factory's commands are installed");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "project-manager", "start")), "the Project Manager is installed");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a step without the person's yes installs nothing", () => {
	const mac = makeMac({ bare: true });
	try {
		const result = setup(mac, "beads");
		assert.notEqual(result.status, 0, "setup stops when there is no yes");
		assert.ok(result.stdout.includes(reasons.beads), "the person is told what Beads is for");
		assert.match(result.stdout, /nothing was installed/i, "setup says it did not install on no answer");
		assert.equal(logOf(mac.logs.brew), "", "brew ran for no install");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("setup leaves the person's own pi alone and pins only the Factory's", () => {
	const mac = makeMac({ bare: true, personalPiVersion: "1.2.0" });
	const personalSettings = join(mac.home, ".pi", "agent", "settings.json");
	writeFileSync(personalSettings, '{"packages":["npm:their-own"]}\n');
	try {
		for (const step of ["archon", "beads", "gh", "herdr", "factory"]) {
			const result = setup(mac, step, "--yes");
			assert.equal(result.status, 0, result.stderr || result.stdout);
		}

		const personal = execFileSync("pi", ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(personal, "1.2.0\n", "the pi the person already runs keeps its version");
		assert.equal(readFileSync(personalSettings, "utf8"), '{"packages":["npm:their-own"]}\n', "the person's pi folder is unchanged");
		assert.equal(execFileSync(factoryPi(mac.home), ["--version"], { encoding: "utf8", env: mac.env }), "1.3.0\n", "the Factory's own pi is pinned");
		assert.ok(
			logOf(mac.logs.npm).includes(
				`install --prefix ${join(mac.home, ".local", "share", "factory", "pi")} --silent @earendil-works/pi-coding-agent@${pinnedValue("pi_version")}`,
			),
			"npm installs the pinned pi into the Factory's own folder",
		);
		const installs = logOf(mac.logs.npm)
			.split("\n")
			.filter((line) => line.startsWith("install "));
		assert.doesNotMatch(installs.join("\n"), /(^|\s)(-g|--global)(\s|$)/m, "npm never installs a pi the person's PATH finds");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("SETUP.md walks the four core tools with a reason and a yes before each install", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	for (const [step, reason] of Object.entries(reasons)) {
		assert.ok(guide.includes(reason), `SETUP.md gives ${step}'s one-line reason`);
		assert.ok(guide.includes(`scripts/setup ${step} --yes`), `SETUP.md runs ${step}'s install only after the yes`);
	}
	assert.ok(guide.includes("scripts/setup factory --yes"), "SETUP.md installs the Factory after the core");
	assert.match(guide, /ask[^\n]*\byes\b/i, "SETUP.md asks the person for a yes before each install");
});
