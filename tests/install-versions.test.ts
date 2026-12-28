/**
 * The Archon move (fac-aan): its install makes a Mac match the build set's Archon (fac-zz7.2). The seam is
 * installation: scripts/install.sh runs on a temporary Mac with stand-ins at the system's
 * edges (Archon, the release's curl), and the test reads back the Archon the Mac ends with
 * and the provider receipt beside it. This catches a pin that never reaches the binary or
 * its provider; it misses what Archon itself does at Run time, which the Bead's live Runs
 * prove.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, logOf, makeMac, pinnedValue } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";

/** The Archon binary install puts in the Archon home, run with the Mac's own environment. */
const installedArchon = (home: string): string => join(home, ".local", "share", "factory", "archon", "bin", "archon");

/** A guard that checks the provider receipt before the test reads the version it names. */
function isReceipt(value: unknown): value is { tag: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("tag" in value)) {
		return false;
	}

	return typeof value.tag === "string";
}

/** A guard that checks the provider receipt before the test reads the protocol it names. */
function isReceiptProtocol(value: unknown): value is { descriptor: { protocol: number } } {
	if (typeof value !== "object" || value === null || Array.isArray(value) || !("descriptor" in value)) {
		return false;
	}

	const descriptor: unknown = value.descriptor;

	if (typeof descriptor !== "object" || descriptor === null || Array.isArray(descriptor) || !("protocol" in descriptor)) {
		return false;
	}

	const protocol: unknown = descriptor.protocol;

	return typeof protocol === "number";
}

/** The path of the pi provider's receipt in a test Mac's Archon home. */
const receiptPath = (home: string): string =>
	join(home, ".local", "share", "factory", "archon", "plugins", "installed", "coleam00", "Archon", "plugins", "provider-pi", "receipt.json");

/** The version the pi provider's receipt names; Archon writes it when `provider add pi` runs. */
const receiptTag = (home: string): string => {
	const parsed: unknown = JSON.parse(readFileSync(receiptPath(home), "utf8"));

	if (!isReceipt(parsed)) {
		throw new Error("the provider receipt names no tag");
	}

	return parsed.tag;
};

/** The provider protocol the pi provider's receipt names. */
const receiptProtocol = (home: string): number => {
	const parsed: unknown = JSON.parse(readFileSync(receiptPath(home), "utf8"));

	if (!isReceiptProtocol(parsed)) {
		throw new Error("the provider receipt names no protocol");
	}

	return parsed.descriptor.protocol;
};

/** How many times a test's Archon stand-in was asked to add the pi provider. */
const providerAddAttempts = (log: string): number => logOf(log).trim().split("\n").length;

/** When each `provider add pi` attempt began, in epoch milliseconds, from the Archon stand-in's own clock: the download's start, so a test can bound the download itself rather than the whole install around it. */
const providerAddStarts = (log: string): Array<number> =>
	logOf(log)
		.split("\n")
		.filter((line) => line !== "")
		.map(Number);

/** A Mac on an earlier Archon after the step that brings the pinned one. */
const movedMac = once(() => {
	const mac = makeMac({ archonVersion: "v0.14.0" });
	const result = mac.install(["--versions"]);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return mac;
});

void test("install moves a Mac on the previous Archon release to the pinned one and its provider", () => {
	const mac = movedMac();
	const pinned = `v${pinnedValue("archon_version")}`;
	const version = execFileSync(installedArchon(mac.home), ["--version"], { encoding: "utf8", env: mac.env });

	assert.match(version, new RegExp(`archon ${pinned.replaceAll(".", String.raw`\.`)}`), "the binary at the Archon home reports the pinned release");
	assert.equal(receiptTag(mac.home), pinned, "the provider installed with that binary is the same release's");
});

void test("a Mac moving from Archon 0.18.0 to the pinned release reinstalls Archon's pi provider at protocol 6", () => {
	const mac = makeMac({ archonVersion: "v0.18.0" });

	try {
		assert.equal(receiptProtocol(mac.home), 4, "the Mac starts on 0.18.0's protocol 4 provider");
		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(providerAddAttempts(mac.logs.providerAdd), 1, "the moved Archon pin reinstalls Archon's pi provider once");
		assert.equal(receiptTag(mac.home), "v0.19.0", "the reinstalled provider is the pinned release's");
		assert.equal(receiptProtocol(mac.home), 6, "Archon 0.19.0 requires provider protocol 6");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install on a Mac already at the pinned set downloads nothing", () => {
	const mac = installedMac();

	try {
		assert.equal(logOf(mac.logs.curl), "", "the release is not asked for");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The Archon home config install writes, which carries the retention switch. */
const archonConfigPath = (home: string): string =>
	join(home, ".local", "share", "factory", "archon", "config.yaml");

const archonConfig = (home: string): string => readFileSync(archonConfigPath(home), "utf8");

void test("install turns Archon run-file retention off, so ended Runs keep their logs and artifacts", () => {
	assert.match(
		archonConfig(movedMac().home),
		/retention:\s*\n\s*days:\s*false/,
		"the Archon home config sets retention.days false (the Human, 2026-10-19)",
	);
});

void test("install keeps the Archon home config's other keys when it turns retention off", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(
			join(mac.home, ".local", "share", "factory", "archon", "config.yaml"),
			"defaultAssistant: pi\nretention:\n  days: 14\n",
		);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const config = archonConfig(mac.home);
		assert.match(config, /defaultAssistant: pi/, "the Mac's own assistant choice stays");
		assert.match(config, /retention:\s*\n\s*days:\s*false/, "retention still goes off");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The JSON values a parsed YAML mapping can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed YAML mapping, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a parsed YAML mapping before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The nested mapping at one key of a parsed config, failing with what install left instead. */
const section = (config: JsonRecord, key: string): JsonRecord => {
	const value: unknown = config[key];

	if (!isRecord(value)) {
		throw new Error(`install left ${key} as ${String(value)}`);
	}

	return value;
};

/** The Archon home config parsed as YAML, so a test fails when install leaves a file no
 * YAML parser loads — the defect that would stop every later Archon command (fac-ntg). */
const archonConfigYaml = (home: string): JsonRecord => {
	const parsed: unknown = JSON.parse(
		execFileSync(
			"python3",
			["-c", "import sys, yaml, json; json.dump(yaml.safe_load(open(sys.argv[1])), sys.stdout)", archonConfigPath(home)],
			{ encoding: "utf8" },
		),
	);

	if (!isRecord(parsed)) {
		throw new Error(`install left an Archon config that is not a mapping: ${String(parsed)}`);
	}

	return parsed;
};

void test("install turns retention off in the flow-style config Archon writes, leaving valid YAML", () => {
	// Archon writes its home config as one flow-style mapping; appending block-style lines
	// after it is rejected by both PyYAML and Bun's parser, so the switch goes inside the
	// mapping instead.
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(
			join(mac.home, ".local", "share", "factory", "archon", "config.yaml"),
		"{botName: Archon Pi,defaultAssistant: pi,tiers: {small: {provider: pi,model: chain/work}}}\n",
		);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const config = archonConfigYaml(mac.home);
		assert.equal(
			section(config, "retention").days,
			false,
			"retention.days is off, read back through a YAML parser",
		);
		assert.equal(config.botName, "Archon Pi", "the Mac's own keys stay");
		assert.equal(config.defaultAssistant, "pi");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install turns retention off in a flow-style config that already names it", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(
			join(mac.home, ".local", "share", "factory", "archon", "config.yaml"),
		"{botName: Archon Pi,retention: {days: 14}}\n",
		);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const config = archonConfigYaml(mac.home);
		assert.equal(section(config, "retention").days, false);
		assert.equal(Object.keys(config).length, 2, "no duplicate retention key is added");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install nests days under retention when block-style retention has other keys but no days", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(
			join(mac.home, ".local", "share", "factory", "archon", "config.yaml"),
			"defaultAssistant: pi\nretention:\n  other: kept\ntiers: {small: {provider: pi}}\n",
		);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const config = archonConfigYaml(mac.home);
		const retention = section(config, "retention");
		assert.equal(retention.days, false);
		assert.equal(retention.other, "kept");
		assert.deepEqual(
			section(config, "tiers").small,
			{ provider: "pi" },
				"a key after retention keeps its own value, so days did not land under it",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Today's Archon settings shape naming the two providers 0.19.0 dropped (fac-as77.21.1). */
const droppedProvidersSettings =
	"{botName: Archon Pi, defaultAssistant: pi, assistants: {claude: {}, codex: {}, opencode: {}, copilot: {}, pi: {model: chain/work, enableExtensions: true, interactive: false}}, tiers: {small: {provider: pi, model: chain/work}, medium: {provider: pi, model: chain/work}, large: {provider: pi, model: chain/work}}, aliases: {\"@work\": {provider: pi, model: chain/work}}, retention: {days: false}}\n";

/** A settings file naming neither dropped provider, with irregular spacing a rewrite would normalise. */
const keptProvidersSettings =
	"{botName: Archon Pi,  defaultAssistant: pi, assistants: {claude: {}, codex: {}, pi: {model: chain/work}}, retention: {days: false}}\n";

/** The same dropped entries in the block style a hand-written settings file may use. */
const droppedProvidersBlockSettings =
	"botName: Archon Pi\nassistants:\n  claude: {}\n  copilot:\n    account: work\n  opencode: {}\n  pi:\n    model: chain/work\nretention:\n  days: false\n";

void test("install removes the copilot and opencode providers Archon 0.19.0 dropped before the first Archon command reads the settings", () => {
	// Archon 0.19.0 fails to load a settings file naming either dropped provider, so
	// install removes both as a plain file edit before it runs any Archon command:
	// the stand-in copies the settings at its first call, and that copy names neither,
	// while the other assistants and keys stay. The edit is harmless under the older
	// Archon this Mac starts on, so it lands before the version move (fac-as77.21.1).
	// The whole install runs, because any of its steps could be the one that calls
	// Archon too early.
	const mac = makeMac({ archonVersion: "v0.14.0" });
	const firstSettingsSeen = join(dirname(mac.home), "first-settings-seen.yaml");
	mac.env.ARCHON_SETTINGS_SNAPSHOT = firstSettingsSeen;

	try {
		writeFileSync(archonConfigPath(mac.home), droppedProvidersSettings);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const seenAtFirstCall = readFileSync(firstSettingsSeen, "utf8");
		assert.doesNotMatch(seenAtFirstCall, /opencode\s*:/, "the settings the stand-in's first call saw name no opencode entry");
		assert.doesNotMatch(seenAtFirstCall, /copilot\s*:/, "the settings the stand-in's first call saw name no copilot entry");

		const config = archonConfigYaml(mac.home);
		assert.deepEqual(Object.keys(section(config, "assistants")).sort(), ["claude", "codex", "pi"], "the other assistants stay");
		assert.equal(config.botName, "Archon Pi", "the Mac's own keys stay");
		assert.deepEqual(section(section(config, "assistants"), "pi"), { model: "chain/work", enableExtensions: true, interactive: false }, "a kept assistant keeps its own settings");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install leaves a settings file naming neither dropped provider byte for byte unchanged", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(archonConfigPath(mac.home), keptProvidersSettings);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(archonConfig(mac.home), keptProvidersSettings, "a Mac whose settings name neither dropped provider keeps its file exactly as it was");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("running install twice gives the same Archon settings file", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(archonConfigPath(mac.home), droppedProvidersSettings);

		const first = mac.install(["--versions"]);
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const afterFirst = archonConfig(mac.home);

		const second = mac.install(["--versions"]);
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(archonConfig(mac.home), afterFirst, "the second install changes nothing the first left");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install removes the dropped providers from a block-style assistants section, nested lines and all", () => {
	const mac = makeMac({ archonVersion: "v0.14.0" });

	try {
		writeFileSync(archonConfigPath(mac.home), droppedProvidersBlockSettings);

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const config = archonConfigYaml(mac.home);
		assert.deepEqual(Object.keys(section(config, "assistants")).sort(), ["claude", "pi"], "the other assistants stay");
		assert.deepEqual(section(section(config, "assistants"), "pi"), { model: "chain/work" }, "a kept assistant keeps its own settings");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The Archon update cache install leaves in the Archon home, which the pinned Archon reads before a workflow run. */
const updateCheckPath = (home: string): string =>
	join(home, ".local", "share", "factory", "archon", "update-check.json");

/** The fields of Archon's update cache the pinned release reads (packages/paths/src/update-check.ts at v0.19.0). */
type UpdateCheckCache = { latestVersion: string; releaseUrl: string; checkedAt: number };

/** A guard that checks an update cache before the test reads its fields. */
function isUpdateCheckCache(value: unknown): value is UpdateCheckCache {
	if (!isRecord(value)) {
		return false;
	}

	return (
		typeof value.latestVersion === "string" &&
		typeof value.releaseUrl === "string" &&
		typeof value.checkedAt === "number"
	);
}

/** Archon's update cache as install left it, failing if it is not the shape the pinned Archon reads. */
const updateCheck = (home: string): UpdateCheckCache => {
	const parsed: unknown = JSON.parse(readFileSync(updateCheckPath(home), "utf8"));

	if (!isUpdateCheckCache(parsed)) {
		throw new Error(`install left an update cache the pinned Archon cannot read: ${String(parsed)}`);
	}

	return parsed;
};

/**
 * Whether the pinned Archon stays quiet with this cache at one moment, by its own rules at
 * v0.19.0 (update-check.ts): a cache older than an hour is refetched from GitHub, and a
 * fresh cache naming the running release has nothing newer to announce. The offsets the
 * tests pass are the moments that matter: just after install, after the hourly refetch,
 * and long after, when a seed that only delayed the notice would be refetched.
 */
const pinnedArchonStaysQuiet = (cache: UpdateCheckCache, currentVersion: string, now: number): boolean =>
	now - cache.checkedAt <= 60 * 60 * 1000 && cache.latestVersion === currentVersion;

void test("install seeds Archon's update cache at the pinned version, so a workflow run fetches nothing and announces no upgrade", () => {
	// The Factory pins Archon and a release past the pin breaks it (fac-as77.15), so Archon's own upgrade
	// notice must never reach a Factory user: the cache install leaves names the pinned
	// release itself as the latest, checked so far ahead that the pinned Archon treats it
	// as fresh forever, so it finds nothing newer to fetch or announce at install, an
	// hour later, or years later.
	const mac = installedMac();
	const pinned = pinnedValue("archon_version");

	try {
		const cache = updateCheck(mac.home);
		assert.equal(cache.latestVersion, pinned, "the cache names the pinned release as the latest");
		assert.equal(cache.releaseUrl, `https://github.com/coleam00/Archon/releases/tag/v${pinned}`, "the cache's release address is the pinned release's");
		const installedAt = Date.now();

		for (const offsetMs of [0, 2 * 60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000, 366 * 24 * 60 * 60 * 1000, 5 * 366 * 24 * 60 * 60 * 1000]) {
			assert.equal(pinnedArchonStaysQuiet(cache, pinned, installedAt + offsetMs), true, `at ${offsetMs} ms after install the pinned Archon neither fetches a newer release nor announces one`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install resets an update cache that already names a newer Archon to the pinned version", () => {
	// A Mac whose update cache already names a newer Archon than the pin (as the rehearsal
	// saw announced, fac-mre8.25), so install puts the pinned
	// release back as the latest rather than leaving the newer one for the next run.
	const mac = makeMac();
	const pinned = pinnedValue("archon_version");

	try {
		writeFileSync(updateCheckPath(mac.home), JSON.stringify({ latestVersion: "0.20.0", releaseUrl: "https://github.com/coleam00/Archon/releases/tag/v0.20.0", checkedAt: Date.now() }));

		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const cache = updateCheck(mac.home);
		assert.equal(cache.latestVersion, pinned, "the newer release the cache named is gone");
		assert.equal(cache.releaseUrl, `https://github.com/coleam00/Archon/releases/tag/v${pinned}`, "the cache's release address is the pinned release's again");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install retries the Archon pi plugin download once when it fails, and succeeds on the retry", () => {
	const mac = makeMac({ archonVersion: "v0.14.0", providerAddFailures: 1 });

	try {
		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(receiptTag(mac.home), `v${pinnedValue("archon_version")}`, "the retry installs the pi provider");
		assert.equal(providerAddAttempts(mac.logs.providerAdd), 2, "the download is asked for twice");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install gives 'archon provider add pi' no input from install's own stdin, so a confirmation prompt cannot wait on a terminal", () => {
	// Under gui-run the plugin download once hung for its whole timeout, suspected to be
	// Archon waiting on a confirmation prompt on the terminal install ran under
	// (fac-mre8.50). The stand-in reads what it is given as stdin and writes it beside
	// its call log: install is handed the word yes on its own stdin, and a plugin command
	// inheriting that stdin would read it, while one fed /dev/null reads nothing and
	// reaches the end of its input at once.
	const mac = makeMac({ archonVersion: "v0.14.0", providerAddReadsStdin: true });

	try {
		const result = mac.install(["--versions"], "yes\n");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(logOf(mac.logs.providerAddStdin), "", "the plugin command read nothing, so no prompt in it waited on install's terminal");
		assert.equal(receiptTag(mac.home), `v${pinnedValue("archon_version")}`, "the pi provider installs");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install removes Archon's empty plugin lock after a timed-out first attempt, so the retry installs the pi provider", () => {
	// The gui-run rehearsal's first attempt ran out its whole timeout and was killed,
	// leaving the empty directory $ARCHON_HOME/plugins/.mutation-lock behind; the retry
	// five seconds later could only fail on that lock, so install stopped (fac-mre8.50).
	// The stand-in leaves that empty lock on its first call and hangs there until
	// install's timeout kills it, as the real attempt did. Clearing the stale lock
	// before the retry -- when no Archon plugin command is still running -- is the only
	// way the retry can succeed, and the receipt read back is the proof it did.
	// The process list is the test's own, not the Mac's: it holds what every live Run
	// holds, a pi provider program and an Archon workflow command whose prompt mentions
	// plugins and providers, and neither takes the plugin lock, so the lock is still
	// install's to clear (fac-as77.55).
	const mac = makeMac({
		archonVersion: "v0.14.0",
		providerAddLeavesLock: "empty",
		providerAddHangFirst: true,
		processListing: [
			"1 0 /sbin/launchd",
			"41000 1 /Users/someone/.local/share/factory/archon/plugins/archon-provider-pi",
			"41001 1 /Users/someone/.local/share/factory/archon/bin/archon workflow run factory-build --prompt 'read the plugin and provider docs'",
		].join("\n"),
	});

	mac.env.FACTORY_PROVIDER_ADD_TIMEOUT = "1";

	try {
		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(receiptTag(mac.home), `v${pinnedValue("archon_version")}`, "the retry installs the pi provider once the lock is gone");
		assert.equal(providerAddAttempts(mac.logs.providerAdd), 2, "the download is tried, timed out, and retried");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install names Archon's plugin lock and its path when the retry fails on the lock, rather than blaming a dropped network", () => {
	// A lock that is not empty is never a stale lock install may remove -- something may
	// still own what is in it -- so here the retry meets the lock the first attempt left
	// and fails on it at once. The rehearsal's install then stopped saying the network
	// dropped, which sent its reader to the wrong fix. Install's own closing message
	// must name the lock and where it is; Archon's bare error line above it names the
	// path too, so the assertions read install's sentence and the network wording's
	// absence, which the closing message before this fix failed (fac-mre8.50).
	const mac = makeMac({ archonVersion: "v0.14.0", providerAddLeavesLock: "nonempty", providerAddFailures: 1 });
	const lockPath = join(mac.home, ".local", "share", "factory", "archon", "plugins", ".mutation-lock");

	try {
		const result = mac.install(["--versions"]);
		assert.notEqual(result.status, 0, "install fails when the retry cannot take the plugin lock away");
		assert.ok(
			result.stderr.includes(
				`error: the Archon pi plugin download from GitHub failed because Archon's plugin lock is held at ${lockPath},`,
			),
			"install's closing message names the plugin lock and its path",
		);
		assert.doesNotMatch(result.stderr, /network dropped/, "install does not blame a dropped network for a lock");
		assert.equal(providerAddAttempts(mac.logs.providerAdd), 2, "the download is tried once and retried once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install names the Archon pi plugin download and says to run the installer again when it always fails", () => {
	const mac = makeMac({ archonVersion: "v0.14.0", providerAddFailures: "always" });

	try {
		const result = mac.install(["--versions"]);
		assert.notEqual(result.status, 0, "install fails when the download never succeeds");
		assert.match(
			result.stderr,
			/the Archon pi plugin download from GitHub failed, usually because the network dropped, so run scripts\/install\.sh again to resume the install\./,
			"install names the step, says why it usually failed and that running it again resumes",
		);
		assert.equal(providerAddAttempts(mac.logs.providerAdd), 2, "the download is tried once and retried once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A curl stand-in log line asking for the Archon binary itself, not its checksums. */
const archonBinaryAsk = /archon-(darwin|linux)-(arm64|x64)/;

/** How many times a test's curl stand-in was asked for the Archon binary itself, not its checksums. */
const archonDownloadAttempts = (log: string): number =>
	logOf(log).split("\n").filter((line) => archonBinaryAsk.test(line)).length;

/** How many of those asks told curl to resume (-C -) from the file already on disk. */
const archonDownloadResumes = (log: string): number =>
	logOf(log).split("\n").filter((line) => archonBinaryAsk.test(line) && line.includes("-C -")).length;

void test("install retries the Archon binary download after GitHub resets it partway, resumes it, and only then installs the file its checksum names", () => {
	// The rehearsal's download died twice with curl 92 after about 30 minutes each
	// (fac-mre8.42). The stand-in leaves half the file behind and exits 92 on the
	// first ask; a retry that resumes from that half completes a file whose checksum
	// matches, so install puts the pinned binary in place. The test reads the retry's
	// -C - ask back from the stand-in's log, so a retry that restarted the download
	// whole would fail it, and either way the checksum stands between the download
	// and the binary a Mac runs.
	const mac = makeMac({ archonVersion: "v0.14.0", archonDownloadFailures: 1 });
	const pinned = `v${pinnedValue("archon_version")}`;

	try {
		const result = mac.install(["--versions"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const version = execFileSync(installedArchon(mac.home), ["--version"], { encoding: "utf8", env: mac.env });
		assert.match(version, new RegExp(`archon ${pinned.replaceAll(".", String.raw`\.`)}`), "the binary at the Archon home is the pinned release, so the resumed download passed its checksum");
		assert.equal(archonDownloadAttempts(mac.logs.curl), 2, "the binary is asked for twice: the reset attempt and the retry");
		assert.equal(archonDownloadResumes(mac.logs.curl), 2, "each ask passes -C -, so the retry resumes the half the reset left behind instead of starting over");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install names the Archon binary download and says to run the installer again when GitHub keeps resetting it", () => {
	const mac = makeMac({ archonVersion: "v0.14.0", archonDownloadFailures: "always" });

	try {
		const result = mac.install(["--versions"]);
		assert.notEqual(result.status, 0, "install fails when the download never completes");
		assert.match(
			result.stderr,
			/the Archon download from GitHub failed partway through, so run scripts\/install\.sh again to resume the install\./,
			"install names the download, says it died partway and that running it again resumes it",
		);
		assert.equal(archonDownloadAttempts(mac.logs.curl), 3, "the download is tried, then retried twice");

		const version = execFileSync(installedArchon(mac.home), ["--version"], { encoding: "utf8", env: mac.env });
		assert.match(version, /archon v0\.14\.0/, "the Archon already on the Mac stays in place, never the part-downloaded file");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** How long install may spend giving up on the hung plugin download, counted from the download's own start: the 1-second timeout, the kill grace and the retry, with room for a loaded Mac. The stand-in hangs 60 seconds, so an install that waited on it instead would run past this bound and fail. */
const hungDownloadBoundMs = 20_000;

void test("install bounds a hung Archon pi plugin download instead of waiting for it", () => {
	const mac = makeMac({ archonVersion: "v0.14.0", providerAddHangs: true, providerAddRecordsStart: true });
	mac.env.FACTORY_PROVIDER_ADD_TIMEOUT = "1";

	try {
		const result = mac.install(["--versions"]);
		const returnedAt = Date.now();
		assert.notEqual(result.status, 0, "install fails when the download hangs");
		// The bound runs from the download's start, never install's: at load 12 on
		// 2026-12-20 the rest of the scratch install took the whole run past 20 seconds,
		// failing rechecks of Beads that never touch the download (fac-as77.109).
		const [downloadStartedAt] = providerAddStarts(mac.logs.providerAddStarted);
		assert.ok(downloadStartedAt !== undefined, "the hung download started");
		assert.ok(
			returnedAt - downloadStartedAt < hungDownloadBoundMs,
			`install gives up on the hung download within ${hungDownloadBoundMs} ms of its start (it took ${returnedAt - downloadStartedAt} ms)`,
		);
		assert.match(
			result.stderr,
			/the Archon pi plugin download from GitHub failed because it ran out of time after 1 seconds, which usually means a slow connection, so set FACTORY_PROVIDER_ADD_TIMEOUT to a larger number of seconds and run scripts\/install\.sh again to resume the install\./,
			"install names the step, says it ran out of time rather than blaming a dropped network, and names the setting that raises the limit",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
