/**
 * The Runs' model catalog stays as fresh as the Managers' (fac-as77.52): a provider
 * renaming a model must not leave every Run node refusing a Chain entry a Manager
 * already runs on. The seam for the refresh itself is bin/refresh-models, run against
 * a scratch Factory root whose pi at commands/pi is a stand-in at the system's edge:
 * called with `update --models` for a folder it writes that folder's
 * models-store.json the way pi's refresh does, naming the model the provider now
 * offers. The seam for the schedule is installation: scripts/install.sh on a
 * temporary Mac writes the hourly launchd job that runs the refresh. A test reads
 * back the catalog files and the job plist, never the helper's insides.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, repoRoot, squashProfile, stub } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** The model the provider renamed on 2026-12-16, which the Managers saw first (fac-as77.52). */
const renamedModel = "muse-ember-1.1";

/** A model catalog naming the given model ids for one provider, as pi's store holds them. */
const catalogWith = (ids: Array<string>): string =>
	JSON.stringify({ providers: { "opencode-go": { checkedAt: "2026-12-09T00:00:00Z", models: ids.map((id) => ({ id })) } } }) + "\n";

/** A guard that checks a value is a string before the test reads it as one. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one model entry in a catalog names its id as a string. */
function isModelEntry(value: unknown): value is { id: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("id" in value)) {
		return false;
	}

	return isString(value.id);
}

/** A guard that checks one provider entry in a catalog holds only model entries with string ids. */
function isProviderCatalog(value: unknown): value is { models?: Array<{ id: string }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("models" in value) || value.models === undefined) {
		return true;
	}

	return Array.isArray(value.models) && value.models.every(isModelEntry);
}

/** A guard that checks a parsed catalog holds a checked shape for every provider it names. */
function isModelCatalog(value: unknown): value is { providers: Record<string, { models?: Array<{ id: string }> }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("providers" in value)) {
		return false;
	}

	const providers: unknown = value.providers;

	if (typeof providers !== "object" || providers === null || Array.isArray(providers)) {
		return false;
	}

	return Object.values(providers).every(isProviderCatalog);
}

/** A guard that checks a parsed plist holds the fields the job test reads, each in its checked type. */
function isModelsJob(value: unknown): value is {
	Label: string;
	RunAtLoad: boolean;
	StartInterval: number;
	ProgramArguments: Array<string>;
	EnvironmentVariables: { PATH: string };
} {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("EnvironmentVariables" in value)) {
		return false;
	}

	const environment: unknown = value.EnvironmentVariables;

	if (typeof environment !== "object" || environment === null || Array.isArray(environment) || !("PATH" in environment)) {
		return false;
	}

	return (
		"Label" in value && isString(value.Label)
		&& "RunAtLoad" in value && typeof value.RunAtLoad === "boolean"
		&& "StartInterval" in value && typeof value.StartInterval === "number"
		&& "ProgramArguments" in value && Array.isArray(value.ProgramArguments) && value.ProgramArguments.every(isString)
		&& isString(environment.PATH)
	);
}

/** The model ids one folder's catalog names for the provider, read back through its store file. */
const modelIdsOf = (folder: string): Array<string> => {
	const parsed: unknown = JSON.parse(readFileSync(join(folder, "models-store.json"), "utf8"));

	if (!isModelCatalog(parsed)) {
		throw new Error("the catalog is a providers object whose models name their ids as strings");
	}

	return (parsed.providers["opencode-go"]?.models ?? []).map((model) => model.id);
};

/** A scratch Factory root laid out as install lays it out, with a stand-in pi at its commands edge. */
const makeFactory = (options: { failManagers?: boolean } = {}) => {
	const root = scratchDir("factory-model-catalog-");
	const factory = join(root, "factory");
	const managersFolder = join(factory, "pm-agent");
	const runsFolder = join(factory, "pi-agent");
	const piLog = join(root, "pi.log");
	const decoyLog = join(root, "decoy-pi.log");

	mkdirSync(join(factory, "bin"), { recursive: true });
	mkdirSync(join(factory, "commands"), { recursive: true });
	mkdirSync(managersFolder, { recursive: true });
	mkdirSync(runsFolder, { recursive: true });
	copyFileSync(join(repoRoot, "bin", "refresh-models"), join(factory, "bin", "refresh-models"));

	// The Factory's own pi, as far as the refresh can tell: `update --models` for a
	// folder rewrites that folder's catalog from the provider, which now offers the
	// renamed model and no longer the old name.
	stub(
		join(factory, "commands", "pi"),
		[
			`printf '%s\\t%s\\n' "$PI_CODING_AGENT_DIR" "$*" >> "${piLog}"`,
			...(options.failManagers ? [`if [ "$PI_CODING_AGENT_DIR" = "${managersFolder}" ]; then exit 7; fi`] : []),
			'if [ "$*" = "update --models" ]; then',
			`printf '%s\\n' '${catalogWith([renamedModel]).trim()}' > "$PI_CODING_AGENT_DIR/models-store.json"`,
			"fi",
			"exit 0",
		].join("\n"),
	);

	// A pi on PATH that only logs: the refresh must run the Factory's pi, never this one.
	const decoyBin = join(root, "decoy-bin");
	stub(join(decoyBin, "pi"), `printf '%s\\t%s\\n' "$PI_CODING_AGENT_DIR" "$*" >> "${decoyLog}"\nexit 0`);

	return { root, factory, managersFolder, runsFolder, piLog, decoyLog, decoyBin };
};

void test("refreshing the model catalogs puts a model the Managers' catalog names into the Runs' catalog", () => {
	const h = makeFactory();
	// The Managers' catalog already has the renamed model; the Runs' catalog still
	// names the old one, frozen at its last refresh (fac-as77.52).
	writeFileSync(join(h.managersFolder, "models-store.json"), catalogWith([renamedModel]));
	writeFileSync(join(h.runsFolder, "models-store.json"), catalogWith([`${renamedModel}-free`]));
	assert.deepEqual(modelIdsOf(h.runsFolder), [`${renamedModel}-free`], "the Runs' catalog starts frozen on the old name");

	const result = spawnSync(join(h.factory, "bin", "refresh-models"), [], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${h.decoyBin}:${process.env.PATH ?? ""}` },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.deepEqual(modelIdsOf(h.runsFolder), [renamedModel], "after the refresh the Runs' catalog names the model the Managers' catalog names");
	assert.deepEqual(modelIdsOf(h.managersFolder), [renamedModel], "the Managers' catalog still names it");

	const calls = readFileSync(h.piLog, "utf8").trim().split("\n");
	assert.deepEqual(
		calls,
		[`${h.managersFolder}\tupdate --models`, `${h.runsFolder}\tupdate --models`],
		"the Factory's pi refreshes each folder's catalog with exactly update --models",
	);
	assert.equal(existsSync(h.decoyLog), false, "the pi on PATH was never run");
});

void test("a Managers' catalog refresh that fails does not skip the Runs' refresh, and the refresh exits with that failure", () => {
	const h = makeFactory({ failManagers: true });
	writeFileSync(join(h.managersFolder, "models-store.json"), catalogWith([`${renamedModel}-free`]));
	writeFileSync(join(h.runsFolder, "models-store.json"), catalogWith([`${renamedModel}-free`]));

	const result = spawnSync(join(h.factory, "bin", "refresh-models"), [], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${h.decoyBin}:${process.env.PATH ?? ""}` },
	});

	assert.equal(result.status, 7, "the refresh exits with the Managers' failure's exit code, so an explicit caller hears it failed");
	assert.deepEqual(modelIdsOf(h.runsFolder), [renamedModel], "the Runs' catalog refreshed even though the Managers' failed, because it is the one this refresh exists for");
	assert.deepEqual(modelIdsOf(h.managersFolder), [`${renamedModel}-free`], "the Managers' catalog kept its old name when its refresh failed");

	const calls = readFileSync(h.piLog, "utf8").trim().split("\n");
	assert.deepEqual(
		calls,
		[`${h.managersFolder}\tupdate --models`, `${h.runsFolder}\tupdate --models`],
		"both folders were attempted, in order",
	);
});

void test("the /chains instructions run the model catalog refresh before the /reload step", () => {
	const template = readFileSync(join(repoRoot, "project-manager", "chains.md"), "utf8");

	assert.ok(template.includes("bin/refresh-models"), "after saving, the template runs the one refresh");
	assert.ok(
		template.indexOf("bin/refresh-models") < template.indexOf("/reload"),
		"the refresh runs before the edit is reported as applied",
	);
});

/** The hourly job's plist path on a temporary Mac. */
const jobPath = (home: string): string => join(home, "Library", "LaunchAgents", "factory.models.plist");

void test("the setup models step runs the model catalog refresh after writing the Chains file", () => {
	const setup = readFileSync(join(repoRoot, "scripts", "setup"), "utf8");

	assert.ok(setup.includes('"$factory_root/bin/refresh-models"'), "after writing the Chains file, the setup models step runs the one refresh");
});

void test("install writes an hourly job that refreshes the model catalogs, where login-jobs is named", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", jobPath(mac.home)], { encoding: "utf8" }));

		if (!isModelsJob(parsed)) {
			throw new Error("the job parses as launchd reads it, with each field this test reads in its checked type");
		}

		assert.equal(parsed.Label, "factory.models");
		assert.deepEqual(
			parsed.ProgramArguments,
			[join(mac.home, ".local", "share", "factory", "bin", "refresh-models")],
			"the job runs the one refresh, installed beside the other helpers",
		);
		assert.equal(parsed.RunAtLoad, true, "loading the job refreshes the catalogs at once, then hourly");
		assert.equal(parsed.StartInterval, 3600, "the catalogs refresh every hour (the Human, 2026-12-16)");
		assert.ok(
			parsed.EnvironmentVariables.PATH.includes("/opt/homebrew/bin:"),
			"the job's PATH carries Homebrew's bin folder, where node lives, because launchd's bare PATH cannot start the Factory's pi",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with no login-jobs add-on install writes no model catalog job", () => {
	const mac = makeMac({});

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(jobPath(mac.home)), false, "a neutral install writes nothing outside the Factory's folders");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
