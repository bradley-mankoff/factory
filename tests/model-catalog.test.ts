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

/** The model ids one folder's catalog names for the provider, read back through its store file. */
const modelIdsOf = (folder: string): Array<string> => {
	const parsed: unknown = JSON.parse(readFileSync(join(folder, "models-store.json"), "utf8"));
	assert.ok(typeof parsed === "object" && parsed !== null && "providers" in parsed, "the catalog is a providers object");
	const providers = (parsed as { providers: Record<string, { models?: Array<{ id?: unknown }> }> }).providers;
	const models = providers["opencode-go"]?.models ?? [];
	return models.map((model) => {
		const id: unknown = model.id;
		assert.ok(typeof id === "string", "every model in the catalog names its id as a string");
		return id;
	});
};

/** A scratch Factory root laid out as install lays it out, with a stand-in pi at its commands edge. */
const makeFactory = () => {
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

void test("install writes an hourly job that refreshes the model catalogs, where login-jobs is named", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", jobPath(mac.home)], { encoding: "utf8" }));
		assert.ok(typeof parsed === "object" && parsed !== null, "the job parses as launchd reads it");
		const job = parsed as { Label?: unknown; RunAtLoad?: unknown; StartInterval?: unknown; ProgramArguments?: unknown; EnvironmentVariables?: { PATH?: unknown } };
		assert.equal(job.Label, "factory.models");
		assert.deepEqual(
			job.ProgramArguments,
			[join(mac.home, ".local", "share", "factory", "bin", "refresh-models")],
			"the job runs the one refresh, installed beside the other helpers",
		);
		assert.equal(job.RunAtLoad, true, "loading the job refreshes the catalogs at once, then hourly");
		assert.equal(job.StartInterval, 3600, "the catalogs refresh every hour (the Human, 2026-12-16)");
		assert.ok(
			typeof job.EnvironmentVariables?.PATH === "string" && job.EnvironmentVariables.PATH.includes("/opt/homebrew/bin:"),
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
