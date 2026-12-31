/**
 * Installing the Factory switches off the usage counts of Beads and of GitHub's tool
 * (fac-as77.218.2): once on a Mac, through each tool's own saved setting, so a count a person
 * turns back on stays on through later installs, and a missing or failing tool leaves one note
 * naming it without stopping install. The seam is installation: scripts/install.sh runs on a
 * temporary Mac with stand-ins for bd and gh, and the test reads the calls those stand-ins
 * logged and what install printed. Three tests run only the `switch_off_usage_counts` step,
 * named through the fixture's `step` helper, instead of a whole install, and a fourth
 * retries through that step after a whole install.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putStandInBd } from "./fixtures/copy-template.ts";
import { installedMac, logOf, makeMac, withoutCommand } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The folder holding this Mac's stand-in commands. */
const binDir = (mac: Mac): string => join(dirname(mac.home), "bin");

/** The `bd metrics off` calls the stand-in bd logged on this Mac. */
const bdOffCalls = (mac: Mac): number => logOf(mac.logs.bd).split("\n").filter((call) => call === "metrics off").length;

/** The `gh config set telemetry disabled` calls the stand-in gh logged on this Mac. */
const ghOffCalls = (mac: Mac): number =>
	logOf(mac.logs.gh).split("\n").filter((call) => call === "config set telemetry disabled").length;

/** The note lines in `output` naming one tool, as install prints one per tool it could not switch off. */
const notesNaming = (output: string, tool: RegExp): number =>
	output.split("\n").filter((line) => line.startsWith("note:") && tool.test(line)).length;

/** A Mac with no bd: the stand-in taken off its PATH and the real one left out of its links. */
const withoutBd = (mac: Mac): void => {
	rmSync(join(binDir(mac), "bd"), { force: true });
	withoutCommand(mac, "bd");
};

/** A Mac with no gh: the stand-in taken off its PATH and the real one left out of its links. */
const withoutGh = (mac: Mac): void => {
	rmSync(join(binDir(mac), "gh"), { force: true });
	withoutCommand(mac, "gh");
};

/** Run the test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (mac: Mac) => void): void => {
	const mac = makeMac();

	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

void test("the first install switches off Beads' and GitHub's usage counts once each", () => {
	// The installed Mac was installed once to make the template every copy starts from, and
	// its stand-ins logged that first install beside the copy.
	const mac = installedMac();

	try {
		assert.equal(bdOffCalls(mac), 1, "install ran bd metrics off once");
		assert.equal(ghOffCalls(mac), 1, "install ran gh config set telemetry disabled once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install switches off neither count a person turned back on", () => {
	const mac = installedMac();

	try {
		assert.equal(bdOffCalls(mac), 1, "the first install ran bd metrics off once");
		assert.equal(ghOffCalls(mac), 1, "the first install ran gh config set telemetry disabled once");

		// The person turns both counts back on, as a person typing the commands themselves would.
		const bdOn = spawnSync("bd", ["metrics", "on"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(bdOn.status, 0, bdOn.stderr || bdOn.stdout);
		const ghOn = spawnSync("gh", ["config", "set", "telemetry", "enabled"], { cwd: mac.home, encoding: "utf8", env: mac.env });
		assert.equal(ghOn.status, 0, ghOn.stderr || ghOn.stdout);
		assert.equal(logOf(mac.logs.bd).split("\n").filter((call) => call === "metrics on").length, 1, "bd itself turned its count back on");
		assert.equal(logOf(mac.logs.gh).split("\n").filter((call) => call === "config set telemetry enabled").length, 1, "gh itself turned its count back on");

		const second = mac.install();
		const output = `${second.stdout}${second.stderr}`;

		assert.equal(second.status, 0, `the second install finishes: ${output}`);
		assert.equal(bdOffCalls(mac), 1, "the second install ran bd metrics off no more");
		assert.equal(ghOffCalls(mac), 1, "the second install ran gh config set telemetry disabled no more");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac with no Beads prints one note naming bd, still switches off gh, and tries bd again at the next install", () => {
	onMac((mac) => {
		withoutBd(mac);

		const result = mac.install();
		const output = `${result.stdout}${result.stderr}`;

		assert.equal(result.status, 0, `install finishes without bd: ${output}`);
		assert.equal(notesNaming(output, /\bbd\b/), 1, "install printed one note naming bd");
		assert.equal(bdOffCalls(mac), 0, "no bd was there to switch off");
		assert.equal(ghOffCalls(mac), 1, "install still switched off gh");

		putStandInBd(binDir(mac));
		const retry = mac.step("switch_off_usage_counts");
		const retryOutput = `${retry.stdout}${retry.stderr}`;

		assert.equal(retry.status, 0, `the next install finishes: ${retryOutput}`);
		assert.equal(bdOffCalls(mac), 1, "the next install tried bd again and switched it off");
		assert.equal(ghOffCalls(mac), 1, "the next install left gh alone");
		assert.equal(notesNaming(retryOutput, /\bbd\b/), 0, "the retry needed no note");
	});
});

void test("a failing GitHub tool prints one note naming gh, still switches off bd, and is tried again at the next install", () => {
	onMac((mac) => {
		mac.env.GH_FAIL_TELEMETRY = "1";

		const result = mac.step("switch_off_usage_counts");
		const output = `${result.stdout}${result.stderr}`;

		assert.equal(result.status, 0, `the install step finishes past the failing gh: ${output}`);
		assert.equal(notesNaming(output, /\bgh\b/), 1, "install printed one note naming gh");
		assert.equal(ghOffCalls(mac), 1, "install tried to switch gh off once");
		assert.equal(bdOffCalls(mac), 1, "install still switched off bd");

		delete mac.env.GH_FAIL_TELEMETRY;
		const retry = mac.step("switch_off_usage_counts");
		const retryOutput = `${retry.stdout}${retry.stderr}`;

		assert.equal(retry.status, 0, `the next install finishes: ${retryOutput}`);
		assert.equal(ghOffCalls(mac), 2, "the next install tried gh again and switched it off");
		assert.equal(bdOffCalls(mac), 1, "the next install left bd alone");
		assert.equal(notesNaming(retryOutput, /\bgh\b/), 0, "the retry needed no note");
	});
});

void test("a Mac with no GitHub tool prints one note naming gh and still switches off bd", () => {
	onMac((mac) => {
		withoutGh(mac);

		const result = mac.step("switch_off_usage_counts");
		const output = `${result.stdout}${result.stderr}`;

		assert.equal(result.status, 0, `the install step finishes without gh: ${output}`);
		assert.equal(notesNaming(output, /\bgh\b/), 1, "install printed one note naming gh");
		assert.equal(ghOffCalls(mac), 0, "no gh was there to switch off");
		assert.equal(bdOffCalls(mac), 1, "install still switched off bd");
	});
});

void test("a failing Beads prints one note naming bd, still switches off gh, and is tried again at the next install", () => {
	onMac((mac) => {
		mac.env.BD_FAIL_METRICS_OFF = "1";

		const result = mac.step("switch_off_usage_counts");
		const output = `${result.stdout}${result.stderr}`;

		assert.equal(result.status, 0, `the install step finishes past the failing bd: ${output}`);
		assert.equal(notesNaming(output, /\bbd\b/), 1, "install printed one note naming bd");
		assert.equal(bdOffCalls(mac), 1, "install tried to switch bd off once");
		assert.equal(ghOffCalls(mac), 1, "install still switched off gh");

		delete mac.env.BD_FAIL_METRICS_OFF;
		const retry = mac.step("switch_off_usage_counts");
		const retryOutput = `${retry.stdout}${retry.stderr}`;

		assert.equal(retry.status, 0, `the next install finishes: ${retryOutput}`);
		assert.equal(bdOffCalls(mac), 2, "the next install tried bd again and switched it off");
		assert.equal(ghOffCalls(mac), 1, "the next install left gh alone");
		assert.equal(notesNaming(retryOutput, /\bbd\b/), 0, "the retry needed no note");
	});
});
