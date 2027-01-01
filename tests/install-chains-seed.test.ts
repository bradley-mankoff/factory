/**
 * A new role's first models at install (fac-as77.92.12), and the Epic agent's models moving
 * from eo to em at install (fac-as77.189.9). The seam is installation:
 * scripts/install.sh runs on a stand-in Mac holding a Chains file written before landing and
 * spec-check existed, and the test reads back the file install leaves. What the seeding leaves
 * alone is tested at bin/archon-roles' own seam in tests/archon-roles.test.ts.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, profileValue, repoRoot, shippedProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Chains file at the path the shipped Profile names. */
const chainsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "chains.json");

/** The Profile at the path install reads it from. */
const profilePath = (mac: Mac): string => join(mac.home, ".config", "factory", "profile");

/** One entry in a role's Chain in a Chains file a test writes. */
type ChainsEntry = { model: string; thinking: string };

/** Write a Chains file holding the object, and return its text. */
const writeChains = (mac: Mac, chains: Record<string, Array<ChainsEntry>>): string => {
	const text = `${JSON.stringify(chains, null, 2)}\n`;
	const path = chainsFile(mac);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);

	return text;
};

/** Run install on the stand-in Mac and fail the test when install itself fails. */
const installOk = (mac: Mac): void => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** A guard that checks a parsed value holds the strings a row of the Managers record names. */
function isManagerRow(value: unknown): value is { label: string; role: string; ended_at: string } {
	return typeof value === "object" && value !== null && "label" in value && typeof value.label === "string" && "role" in value && typeof value.role === "string" && "ended_at" in value && typeof value.ended_at === "string";
}

/** A guard that checks a parsed value holds the label and Epic `factory managers --json` prints. */
function isListedManager(value: unknown): value is { label: string; epic: string } {
	return typeof value === "object" && value !== null && "label" in value && typeof value.label === "string" && "epic" in value && typeof value.epic === "string";
}

/** The Managers record rows on the stand-in Mac, oldest first, as install leaves them. */
const managerRows = (mac: Mac): Array<{ label: string; role: string; ended_at: string }> => {
	const database = join(mac.home, ".local", "share", "factory", "record.db");
	const listed = spawnSync("sqlite3", ["-json", database, "SELECT label, role, ended_at FROM managers ORDER BY rowid"], { encoding: "utf8" });

	assert.equal(listed.status, 0, listed.stderr);
	const parsed: unknown = JSON.parse(listed.stdout || "[]");

	assert.ok(Array.isArray(parsed), "sqlite3 printed the rows as a list");
	const rows = parsed.filter(isManagerRow);

	assert.equal(rows.length, parsed.length, "every row holds label, role and ended_at as strings");

	return rows;
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: Mac): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

/** Every line of a Chains file written before landing, review, work-advisor and spec-check were roles, each on its own test model. */
const rolesBefore = {
	pm: [{ model: "test/pm", thinking: "high" }],
	em: [{ model: "test/em", thinking: "high" }],
	eo: [{ model: "test/eo", thinking: "high" }],
	gm: [{ model: "test/gm", thinking: "high" }],
	work: [
		{ model: "test/work", thinking: "medium" },
		{ model: "test/work-fallback", thinking: "low" },
	],
	"spec-review": [{ model: "test/spec-review", thinking: "high" }],
	"standards-review": [{ model: "test/standards", thinking: "high" }],
	demo: [{ model: "test/demo", thinking: "low" }],
	scout: [{ model: "test/scout", thinking: "low" }],
	mine: [{ model: "test/mine", thinking: "max" }],
};

void test("install --versions before the full install leaves EO_MODEL for the full install to move, and the planner's model kept", () => {
	// --versions installs only Archon and pi, beside the Factory version still in use, so it
	// moves no setting. The full install then moves EO_MODEL's value to EM_MODEL whole: had
	// --versions moved it first while eo still stood in the Chains file, the full install
	// would take the moved value for the old role's EM_MODEL line and throw the planner's
	// model away for chain/em.
	const mac = makeMac({ bare: true, profile: shippedProfile().replace("EM_MODEL=chain/em", "EO_MODEL=cheap-login/my-planner") });

	try {
		writeChains(mac, rolesBefore);

		const versions = mac.install(["--versions"]);

		assert.equal(versions.status, 0, versions.stderr || versions.stdout);
		assert.equal(profileValue(mac.home, profilePath(mac), "EO_MODEL"), "cheap-login/my-planner", "--versions left the old key standing");
		assert.equal(profileValue(mac.home, profilePath(mac), "EM_MODEL"), "", "and wrote no EM_MODEL");

		installOk(mac);

		assert.equal(profileValue(mac.home, profilePath(mac), "EM_MODEL"), "cheap-login/my-planner", "the full install kept the planner's model under the new key");
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")).em, [{ model: "test/eo", thinking: "high" }], "and em holds eo's Chain models");
		const profileAfterFirst = readFileSync(profilePath(mac), "utf8");

		installOk(mac);

		assert.equal(readFileSync(profilePath(mac), "utf8"), profileAfterFirst, "a second full install changes nothing in the Profile");
	} finally {
		removeMac(mac);
	}
});

void test("install over a Profile holding only the old role's EM_MODEL puts the agent on chain/em, and a second install changes nothing", () => {
	// EM_MODEL was the retired role's setting until fac-as77.189.8 took it from the settings
	// list, leaving any line a person set in the Profile. While eo still stands in the
	// Chains file that line is the old role's model, never the renamed agent's.
	const mac = makeMac({ bare: true, profile: shippedProfile().replace("EM_MODEL=chain/em", "EM_MODEL=cheap-login/old-role-model") });

	try {
		writeChains(mac, rolesBefore);
		assert.equal(profileValue(mac.home, profilePath(mac), "EM_MODEL"), "cheap-login/old-role-model", "the Profile names only the old role's setting");

		installOk(mac);

		assert.equal(profileValue(mac.home, profilePath(mac), "EM_MODEL"), "chain/em", "the agent starts on its Chain, which now holds eo's models");
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")).em, [{ model: "test/eo", thinking: "high" }], "and that Chain holds what eo held");
		const profileAfterFirst = readFileSync(profilePath(mac), "utf8");

		installOk(mac);

		assert.equal(readFileSync(profilePath(mac), "utf8"), profileAfterFirst, "a second install changes nothing in the Profile");
	} finally {
		removeMac(mac);
	}
});

void test("install leaves a still-open eo agent its models in its pane's own Chains file as it takes eo out of the Mac-wide file", async () => {
	// The agent open under eo runs on chain/eo, and pi-chains re-reads its pane's Chains
	// file at each request. The seed below takes eo out of the Mac-wide file, so install
	// first writes the models it held into the pane's own file, where its next request
	// still finds them until it restarts itself under em.
	const mac = makeMac({ bare: true });

	const stands = spawn("sleep", ["600"], { stdio: "ignore" });

	try {
		const recorded = spawnSync(join(repoRoot, "bin", "record"), ["manager-started", "eo-app-app-1", "eo", "app-1", "app-1-work", mac.home, String(stands.pid)], {
			encoding: "utf8",
			env: { ...mac.env, HERDR_PANE_ID: "p5" },
		});

		assert.equal(recorded.status, 0, recorded.stderr);
		writeChains(mac, rolesBefore);

		installOk(mac);

		const paneFile = join(mac.home, ".local", "share", "factory", "pm-agent", "chains", "eo-app-app-1.json");
		assert.deepEqual(JSON.parse(readFileSync(paneFile, "utf8")).eo, [{ model: "test/eo", thinking: "high" }], "the pane's file keeps the models its open agent runs on");
		assert.deepEqual(JSON.parse(readFileSync(paneFile, "utf8")).landing, JSON.parse(readFileSync(chainsFile(mac), "utf8")).landing, "and holds the roles the seed adds for its open agent too, though the file before install lacked one");
		const wide = JSON.parse(readFileSync(chainsFile(mac), "utf8"));
		assert.equal("eo" in wide, false, "the Mac-wide file no longer holds eo");
		assert.deepEqual(wide.em, [{ model: "test/eo", thinking: "high" }], "and em holds them there");
		const paneAfterFirst = readFileSync(paneFile, "utf8");

		installOk(mac);

		assert.equal(readFileSync(paneFile, "utf8"), paneAfterFirst, "a second install changes nothing in the pane's file either");
	} finally {
		stands.kill("SIGKILL");
		removeMac(mac);
	}
});

void test("install moves eo's Chain and model setting to em over each other, seeds the newer roles, and a second install changes nothing after they are changed", () => {
	const mac = makeMac({ bare: true, profile: shippedProfile().replace("EM_MODEL=chain/em", "EO_MODEL=test-provider/eo-model") });

	try {
		writeChains(mac, rolesBefore);
		assert.equal(profileValue(mac.home, profilePath(mac), "EO_MODEL"), "test-provider/eo-model", "the Mac's Profile names eo, with a model of its own");

		installOk(mac);

		const { eo: _moved, ...rolesWithoutEo } = rolesBefore;
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {
			...rolesWithoutEo,
			em: [{ model: "test/eo", thinking: "high" }],
			landing: [
				{ model: "test/work", thinking: "medium" },
				{ model: "test/work-fallback", thinking: "low" },
			],
			review: [{ model: "test/spec-review", thinking: "high" }],
			"work-advisor": [{ model: "test/spec-review", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		}, "em holds the models eo held, though em held others, and eo's line is gone; landing holds what work holds, review holds what the old spec-review line holds, and work-advisor and spec-check hold what review holds; every other key is unchanged");
		assert.equal(profileValue(mac.home, profilePath(mac), "EM_MODEL"), "test-provider/eo-model", "the model setting eo held stands under EM_MODEL");
		assert.doesNotMatch(readFileSync(profilePath(mac), "utf8"), /^EO_MODEL=/m, "no live EO_MODEL line stands");
		const profileAfterFirst = readFileSync(profilePath(mac), "utf8");

		const missing = spawnSync(join(repoRoot, "bin", "missing-model-roles"), [chainsFile(mac)], { encoding: "utf8" });
		assert.equal(missing.status, 0, "no role is reported missing after the seeding");
		assert.equal(missing.stdout, "", "no role is named as missing");

		const changed = writeChains(mac, {
			...rolesWithoutEo,
			em: [{ model: "test/new-em", thinking: "low" }],
			work: [{ model: "test/new-work", thinking: "low" }],
			landing: [{ model: "test/new-landing", thinking: "high" }],
			review: [{ model: "test/new-review", thinking: "low" }],
			"work-advisor": [{ model: "test/new-work-advisor", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		});

		installOk(mac);

		assert.equal(readFileSync(chainsFile(mac), "utf8"), changed, "a second install changes nothing, though em, landing, review, work-advisor and work were changed");
		assert.equal(readFileSync(profilePath(mac), "utf8"), profileAfterFirst, "and a second install changes nothing in the Profile either");
	} finally {
		removeMac(mac);
	}
});

void test("install with both former agents open ends the retired one, closes its pane and sets its records aside, leaves the planning agent, and a second install ends no agent and changes no record", async () => {
	// The switch to the new name, while the Chains file still holds eo: every em record is
	// the retired agent's, so install sets those rows aside under a label and role no
	// program looks for, ends each such agent still running (by the process its row names),
	// marks it ended and closes its pane, before anything takes the new name. The planning
	// agent open under eo- keeps running; afterwards every em row is its own.
	const mac = makeMac();
	const planning = spawn("sleep", ["600"], { stdio: "ignore" });
	const retired = spawn("sleep", ["600"], { stdio: "ignore" });
	const retiredEarlier = spawn("sleep", ["600"], { stdio: "ignore" });

	try {
		const record = (label: string, role: string, pid: number, pane: string) => {
			const started = spawnSync(join(repoRoot, "bin", "record"), ["manager-started", label, role, "app-1", "app-1-work", mac.home, String(pid)], {
				encoding: "utf8",
				env: { ...mac.env, HERDR_PANE_ID: pane },
			});

			assert.equal(started.status, 0, started.stderr);
		};

		record("eo-app-app-1", "eo", planning.pid!, "p5");
		record("em-app-app-1", "em", retiredEarlier.pid!, "p6");
		const earlierEnded = spawnSync(join(repoRoot, "bin", "record"), ["manager-ended", String(retiredEarlier.pid!)], { encoding: "utf8", env: mac.env });

		assert.equal(earlierEnded.status, 0, earlierEnded.stderr);
		retiredEarlier.kill("SIGKILL");
		record("em-app-app-1", "em", retired.pid!, "p6");
		writeChains(mac, rolesBefore);

		installOk(mac);

		for (let attempt = 0; attempt < 50 && retired.exitCode === null && retired.signalCode === null; attempt++) {
			await new Promise((resolve) => {setTimeout(resolve, 100);});
		}

		assert.ok(retired.exitCode !== null || retired.signalCode !== null, "the retired agent's process ended");
		assert.doesNotThrow(() => process.kill(planning.pid!, 0), "the planning agent still runs");
		const herdrLog = readFileSync(mac.logs.herdr, "utf8");
		assert.match(herdrLog, /^pane close p6$/m, "the retired agent's pane was closed");
		assert.doesNotMatch(herdrLog, /^pane close p5$/m, "the planning agent's pane was not closed");

		const rows = managerRows(mac);
		assert.deepEqual(rows.map(({ label, role }) => [label, role]), [
			["eo-app-app-1", "eo"],
			["retired-em-app-app-1", "retired-em"],
			["retired-em-app-app-1", "retired-em"],
		], "both retired records stand aside under a label and role no program looks for, and the planning record keeps its name");
		assert.deepEqual(rows.map((row) => row.ended_at === ""), [true, false, false], "the retired rows are marked ended and the planning row is not");

		const listed = spawnSync(join(mac.home, ".local", "share", "factory", "bin", "factory"), ["managers", "--json"], { encoding: "utf8", env: mac.env });

		assert.equal(listed.status, 0, listed.stderr);
		const parsedManagers: unknown = JSON.parse(listed.stdout);

		assert.ok(Array.isArray(parsedManagers), "`factory managers --json` printed a list");
		const runningManagers = parsedManagers.filter(isListedManager);

		assert.equal(runningManagers.length, parsedManagers.length, "every listed Manager holds a label and an Epic as strings");

		assert.deepEqual(runningManagers.filter((manager) => manager.epic === "app-1").map((manager) => manager.label), ["eo-app-app-1"], "one agent is listed for the Epic, the planning agent");

		const rowsAfterFirst = managerRows(mac);
		const closesAfterFirst = readFileSync(mac.logs.herdr, "utf8").split("\n").filter((line) => line.startsWith("pane close"));

		installOk(mac);

		assert.deepEqual(managerRows(mac), rowsAfterFirst, "a second install changes no record");
		assert.deepEqual(readFileSync(mac.logs.herdr, "utf8").split("\n").filter((line) => line.startsWith("pane close")), closesAfterFirst, "and ends no agent: no pane was closed again");
		assert.doesNotThrow(() => process.kill(planning.pid!, 0), "and the planning agent still runs after it");
	} finally {
		planning.kill("SIGKILL");
		retired.kill("SIGKILL");
		retiredEarlier.kill("SIGKILL");
		removeMac(mac);
	}
});

void test("an install that fails after the Chains file changed puts the Profile and the Chains file back", () => {
	// The rename moves the Profile key and the Chains line before the seed, and a failure
	// after them (here the package that is gone from npm, installed after the seed) rolls
	// both files back byte for byte, so the earlier version still reads EO_MODEL and eo.
	const mac = makeMac({
		bare: true,
		profile: shippedProfile().replace("EM_MODEL=chain/em", "EO_MODEL=test-provider/eo-model").replace(/^ADDONS=$/m, "ADDONS='npm:gone-from-npm runs'"),
	});

	try {
		const chainsBefore = writeChains(mac, rolesBefore);
		const profileBefore = readFileSync(profilePath(mac), "utf8");

		const failed = mac.install();

		assert.notEqual(failed.status, 0, "the install fails");
		assert.match(failed.stderr, /404 gone-from-npm/);
		assert.equal(readFileSync(profilePath(mac), "utf8"), profileBefore, "the Profile is put back");
		assert.equal(readFileSync(chainsFile(mac), "utf8"), chainsBefore, "the Chains file is put back, eo standing in it again");
	} finally {
		removeMac(mac);
	}
});
