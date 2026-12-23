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
import { mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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

void test("every role Archon names runs on a Chain, and a second run changes nothing", () => {
	const home = makeArchonHome();

	try {
		const first = runRoles(home);
		assert.equal(first.status, 0, first.stderr || first.stdout);

		const aliases = listAliases(home).map((alias): [string, Role] => [alias.name, alias.effective]);
		aliases.sort((a, b) => a[0].localeCompare(b[0]));
		assert.deepEqual(aliases, [
			["@demo", { provider: "pi", model: "chain/demo" }],
			["@reviewer", { provider: "pi", model: "chain/work" }],
			["@scout", { provider: "pi", model: "chain/scout" }],
			["@spec-review", { provider: "pi", model: "chain/spec-review" }],
			["@standards-review", { provider: "pi", model: "chain/standards-review" }],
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
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

const factoryRoles = ["pm", "em", "eo", "gm", "work", "spec-review", "standards-review", "demo", "scout", "watchdog"];

void test("--list prints the Factory's ten roles, one per line", () => {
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

void test("an install-scope alias the roles do not set is unset", () => {
	const home = makeArchonHome();

	try {
		// What the other Mac's config.yaml still had from before Chains: aliases naming a
		// model directly, at install scope (fac-qpv.1.7).
		runArchon(home, ["ai", "alias", "set", "@worker", "pi", "chain/old", "--scope", "install"]);
		runArchon(home, ["ai", "alias", "set", "@general", "pi", "chain/old", "--scope", "install"]);

		const run = runRoles(home);
		assert.equal(run.status, 0, run.stderr || run.stdout);

		const install = listAliases(home)
			.filter((alias) => alias.install !== null)
			.map((alias) => alias.name)
			.sort((a, b) => a.localeCompare(b));

		assert.deepEqual(install, ["@demo", "@reviewer", "@scout", "@spec-review", "@standards-review", "@work"]);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("a user-scope alias the roles do not set is kept", () => {
	const home = makeArchonHome();

	try {
		// @worker at user scope is the person's own alias, so the roles leave it alone (fac-qpv.1.7).
		runArchon(home, ["ai", "alias", "set", "@worker", "pi", "chain/mine", "--scope", "user"]);

		const run = runRoles(home);
		assert.equal(run.status, 0, run.stderr || run.stdout);

		const worker = listAliases(home).find((alias) => alias.name === "@worker");
		assert.deepEqual(worker?.user, { provider: "pi", model: "chain/mine" });
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});
