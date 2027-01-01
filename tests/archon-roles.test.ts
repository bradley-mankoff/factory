/**
 * The Factory's Archon roles: the tiers and @aliases a Workflow names instead of a model or
 * a seat (fac-qpv.1.4), with every other install-scope alias unset and user-scope aliases
 * kept (fac-qpv.1.7). The seam is Archon's own configuration interface: bin/archon-roles
 * runs against a temporary ARCHON_HOME made from this Mac's Archon, and the test reads back
 * the roles Archon will use with `archon ai alias list --json` and `archon ai tier list
 * --json`, rather than looking inside the YAML Archon wrote.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { once } from "./fixtures/once.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const helper = join(root, "bin", "archon-roles");

// This Mac's Archon, which install.sh puts in the Factory's root: its binary and the
// provider plugins that `archon ai` needs to know the pi provider.
const installed = process.env.ARCHON_HOME ?? join(homedir(), ".local", "share", "factory", "archon");

type Role = { provider: string; model: string; effort?: string };

type Alias = { name: string; install: Role | null; user: Role | null; effective: Role };

/** The JSON values a parsed Archon answer can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed Archon answer, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A temporary Archon home, holding links to this Mac's Archon and its plugins. */
const makeArchonHome = (): string => {
	const home = scratchDir("factory-archon-roles-");
	mkdirSync(join(home, "bin"));
	symlinkSync(join(installed, "bin", "archon"), join(home, "bin", "archon"));
	symlinkSync(join(installed, "plugins"), join(home, "plugins"));

	return home;
};

const runArchon = (home: string, args: Array<string>): string => {
	const result = spawnSync(join(home, "bin", "archon"), args, {
		encoding: "utf8",
		env: { ...process.env, ARCHON_HOME: home },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

const runRoles = (home: string) =>
	spawnSync(helper, [], { encoding: "utf8", env: { ...process.env, ARCHON_HOME: home } });

/** A guard that checks a parsed Archon answer before the test reads its list. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed list before the test reads its entries. */
function isAliasList(value: unknown): value is Array<Alias> {
	return Array.isArray(value);
}

/** A guard that checks a parsed tier list before the test reads its entries. */
function isTierList(value: unknown): value is Array<{ tier: string; effective: Role }> {
	return Array.isArray(value);
}

/** The aliases Archon holds, each with the role it resolves to at install scope and user scope. */
const listAliases = (home: string): Array<Alias> => {
	const parsed: unknown = JSON.parse(runArchon(home, ["ai", "alias", "list", "--json"]));

	if (!isRecord(parsed)) {
		throw new Error("archon did not print an alias map");
	}

	const aliases: unknown = parsed.aliases;

	if (!isAliasList(aliases)) {
		throw new Error("archon did not print an alias list");
	}

	return aliases;
};

/** A Mac's Archon after the roles were set over what that Mac had: aliases naming a model directly, at
 * install scope, from before Chains, and one of the person's own at user scope (fac-qpv.1.7). */
const roledHome = once(() => {
	const home = makeArchonHome();
	runArchon(home, ["ai", "alias", "set", "@worker", "pi", "chain/old", "--scope", "install"]);
	runArchon(home, ["ai", "alias", "set", "@general", "pi", "chain/old", "--scope", "install"]);
	runArchon(home, ["ai", "alias", "set", "@worker", "pi", "chain/mine", "--scope", "user"]);
	const run = runRoles(home);
	assert.equal(run.status, 0, run.stderr || run.stdout);

	return home;
});

void test("every role Archon names runs on a Chain, and a second run changes nothing", () => {
	const home = roledHome();
	const aliases = listAliases(home).filter((alias) => alias.user === null).map((alias): [string, Role] => [alias.name, alias.effective]);
	aliases.sort((a, b) => a[0].localeCompare(b[0]));
	assert.deepEqual(aliases, [
		["@demo", { provider: "pi", model: "chain/demo" }],
		["@landing", { provider: "pi", model: "chain/landing" }],
		["@review", { provider: "pi", model: "chain/review" }],
		["@reviewer", { provider: "pi", model: "chain/work" }],
		["@scout", { provider: "pi", model: "chain/scout" }],
		["@work", { provider: "pi", model: "chain/work" }],
	]);

	const tierParsed: unknown = JSON.parse(runArchon(home, ["ai", "tier", "list", "--json"]));

	if (!isRecord(tierParsed)) {
		throw new Error("archon did not print a tier map");
	}

	const tierValue: unknown = tierParsed.tiers;

	if (!isTierList(tierValue)) {
		throw new Error("archon did not print a tier list");
	}

	const tiers = tierValue.map((tier): [string, Role] => [tier.tier, tier.effective]);

	tiers.sort((a, b) => a[0].localeCompare(b[0]));
	assert.deepEqual(tiers, [
		["large", { provider: "pi", model: "chain/work" }],
		["medium", { provider: "pi", model: "chain/work" }],
		["small", { provider: "pi", model: "chain/work" }],
	]);

	const config = readFileSync(join(home, "config.yaml"), "utf8");
	const second = runRoles(home);
	assert.equal(second.status, 0, second.stderr || second.stdout);
	assert.equal(readFileSync(join(home, "config.yaml"), "utf8"), config);
});

const factoryRoles = ["pm", "em", "gm", "work", "work-advisor", "landing", "review", "spec-check", "demo", "scout"];

void test("--list prints the Factory's roles, one per line", () => {
	const env = { ...process.env };
	delete env.ARCHON_HOME;

	const listed = spawnSync(helper, ["--list"], { encoding: "utf8", env });
	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	assert.deepEqual(listed.stdout.trim().split("\n"), factoryRoles);
});

void test("--chain names each Factory role's own Chain", () => {
	const env = { ...process.env };
	delete env.ARCHON_HOME;

	for (const role of factoryRoles) {
		const chain = spawnSync(helper, ["--chain", role], { encoding: "utf8", env });
		assert.equal(chain.status, 0, chain.stderr || chain.stdout);
		assert.equal(chain.stdout.trim(), `chain/${role}`, `${role} runs on its own Chain`);
	}
});

void test("the gone role has no Chain, and seeding moves its line to em over a Chains file that holds both", () => {
	const env = { ...process.env };
	delete env.ARCHON_HOME;

	const chain = spawnSync(helper, ["--chain", "eo"], { encoding: "utf8", env });
	assert.notEqual(chain.status, 0, "eo is not one of the Factory's roles");
	assert.match(chain.stderr, /eo is not one of the Factory's roles/, "the refusal names it");

	const chains = seedableChains(`${JSON.stringify({ pm: [{ model: "test/pm", thinking: "high" }], em: [{ model: "test/em", thinking: "low" }], eo: [{ model: "test/eo", thinking: "high" }] }, null, 2)}\n`);

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout, "seeding a file that still holds the gone role's line succeeds");
		assert.deepEqual(JSON.parse(chains.text()), { pm: [{ model: "test/pm", thinking: "high" }], em: [{ model: "test/eo", thinking: "high" }] }, "eo's line moves to em, the models its agent had, and every other line stands");
	} finally {
		chains.remove();
	}
});

void test("an install-scope alias the roles do not set is unset", () => {
	const install = listAliases(roledHome())
		.filter((alias) => alias.install !== null)
		.map((alias) => alias.name)
		.sort((a, b) => a.localeCompare(b));

	assert.deepEqual(install, ["@demo", "@landing", "@review", "@reviewer", "@scout", "@work"]);
});

/** A Chains file holding the text, and --seed-chains run on it. What a whole install seeds, and a second one leaves, is in tests/install-chains-seed.test.ts. */
const seedableChains = (text: string) => {
	const dir = scratchDir("factory-seed-chains-");
	const file = join(dir, "chains.json");
	writeFileSync(file, text);

	return {
		file,
		run: () => spawnSync(helper, ["--seed-chains", file], { encoding: "utf8" }),
		text: () => readFileSync(file, "utf8"),
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
};

void test("seeding never touches a landing line already in the Chains file", () => {
	const chains = seedableChains(
		`${JSON.stringify(
			{
				work: [{ model: "test/work", thinking: "medium" }],
				landing: [{ model: "test/my-landing", thinking: "high" }],
				"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			},
			null,
			2,
		)}\n`,
	);

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout);
		assert.deepEqual(JSON.parse(chains.text()), {
			work: [{ model: "test/work", thinking: "medium" }],
			landing: [{ model: "test/my-landing", thinking: "high" }],
			"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			review: [{ model: "test/spec-review", thinking: "high" }],
			"work-advisor": [{ model: "test/spec-review", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		}, "the landing line the person set stands as it was, and only the absent roles are seeded: review from the old spec-review line, work-advisor and spec-check from review");
	} finally {
		chains.remove();
	}
});

void test("seeding never touches a review line already in the Chains file, and seeds work-advisor and spec-check from it", () => {
	const chains = seedableChains(
		`${JSON.stringify(
			{
				review: [{ model: "test/my-review", thinking: "low" }],
				"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			},
			null,
			2,
		)}\n`,
	);

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout);
		assert.deepEqual(JSON.parse(chains.text()), {
			review: [{ model: "test/my-review", thinking: "low" }],
			"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			"work-advisor": [{ model: "test/my-review", thinking: "low" }],
			"spec-check": [{ model: "test/my-review", thinking: "low" }],
		}, "the review line the person set stands as it was, the old spec-review line still stands, and work-advisor and spec-check start from review");
	} finally {
		chains.remove();
	}
});

void test("seeding a blank Chains file leaves it blank", () => {
	const chains = seedableChains("{}\n");

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout);
		assert.equal(chains.text(), "{}\n", "a new Mac still asks its person for every role");
	} finally {
		chains.remove();
	}
});

void test("seeding a Chains file that is not JSON leaves it as it was", () => {
	const chains = seedableChains("{ not json\n");

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout);
		assert.equal(chains.text(), "{ not json\n", "an unreadable file is left exactly as it was");
	} finally {
		chains.remove();
	}
});

void test("seeding gives nothing to a new role whose starting role has no models", () => {
	const chains = seedableChains(
		`${JSON.stringify(
			{
				work: [],
				"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			},
			null,
			2,
		)}\n`,
	);

	try {
		const run = chains.run();
		assert.equal(run.status, 0, run.stderr || run.stdout);
		assert.deepEqual(JSON.parse(chains.text()), {
			work: [],
			"spec-review": [{ model: "test/spec-review", thinking: "high" }],
			review: [{ model: "test/spec-review", thinking: "high" }],
			"work-advisor": [{ model: "test/spec-review", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		}, "landing gets no copy from a work with no models, and review, work-advisor and spec-check still get theirs, the last two through the review just seeded");
	} finally {
		chains.remove();
	}
});

void test("a user-scope alias the roles do not set is kept", () => {
	const worker = listAliases(roledHome()).find((alias) => alias.name === "@worker");
	assert.deepEqual(worker?.user, { provider: "pi", model: "chain/mine" });
});
