/**
 * A part switched off in PARTS is gone after the next install (fac-as77.30.6): install stops
 * the login jobs that part wrote and removes their files, and touches no other job.
 *
 * The seam is the step of scripts/install.sh that sets the login jobs, `set_login_jobs`: each
 * test runs it alone on a copy of an installed Mac whose stand-in launchctl keeps what is
 * loaded, and reads back which jobs are loaded and which files are there. It misses how long a
 * real job takes to end. The one whole install is the one that made the Mac, so nothing here
 * shows that a later install reaches the step.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { installedMac, logOf, profileWithParts, stepped, withMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

const everyPart = "commands login-jobs archon-web hub";
const serving = "DEMOS_SERVE=tailscale\n";

/** Runs the test's body on a Mac with every part on, and removes the Mac after. */
const onMac = (body: (mac: Mac) => void): void => {
	withMac(installedMac({ profile: profileWithParts(everyPart), profileExtra: serving }), body);
};

/** The lines install's login-job step prints, following the Profile. */
const loginJobLines = (mac: Mac): Array<string> => stepped(mac, "set_login_jobs").split("\n");

/** Leaves only these parts on, with the demo videos served or not. */
const setParts = (mac: Mac, parts: string, extra = serving): void => {
	writeFileSync(mac.profile, `${profileWithParts(parts)}${extra}`);
};

const jobsFolder = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents");
const loadedFile = (mac: Mac): string => join(mac.home, ".launchctl-loaded");

/** What launchd has loaded, a line for each job, sorted. */
const loaded = (mac: Mac): Array<string> => logOf(loadedFile(mac)).split("\n").filter(Boolean).sort();

/** The Factory's job files by label, each with its text. */
const jobFiles = (mac: Mac): Record<string, string> =>
	Object.fromEntries(
		readdirSync(jobsFolder(mac))
			.filter((name) => name.startsWith("factory."))
			.sort()
			.map((name) => [name.replace(/\.plist$/, ""), readFileSync(join(jobsFolder(mac), name), "utf8")]),
	);

/** The entries of `files` whose label is not among those gone. */
const without = (files: Record<string, string>, gone: Array<string>): Record<string, string> =>
	Object.fromEntries(Object.entries(files).filter(([label]) => !gone.includes(label)));

/** The calls that start or stop a job. */
const bootCalls = (mac: Mac): Array<string> => logOf(mac.logs.launchctl).split("\n").filter((line) => /^boot/.test(line));

/** What a further run of the login-job step must leave as it is. */
const stateOf = (mac: Mac) => ({ files: jobFiles(mac), loaded: loaded(mac), calls: bootCalls(mac) });

/** The four jobs of login-jobs that a running Mac can stop: factory.herdr is the fifth. */
const loginJobs = ["factory.bdui", "factory.models", "factory.watchdog", "factory.demos"];

for (const { name, parts, extra, gone } of [
	{ name: "hub", parts: "commands login-jobs archon-web", extra: serving, gone: "factory.hub" },
	{ name: "archon-web", parts: "commands login-jobs hub", extra: serving, gone: "factory.archon-web" },
	{ name: "serving the demo videos", parts: everyPart, extra: "", gone: "factory.demos" },
]) {
	void test(`switching off ${name} stops its login job and removes its file, and nothing else`, () => {
		onMac((mac) => {
			const before = stateOf(mac);

			assert.ok(before.loaded.includes(gone) && gone in before.files, `${gone} was there`);

			setParts(mac, parts, extra);
			const said = loginJobLines(mac).filter((line) => line.includes(gone));

			assert.deepEqual(loaded(mac), before.loaded.filter((label) => label !== gone), "every other job is still loaded");
			assert.deepEqual(jobFiles(mac), without(before.files, [gone]), "every other job's file is unchanged");
			assert.equal(bootCalls(mac).length, before.calls.length + 1, "no other job was stopped or started on the way");
			assert.equal(said.length, 1, `one line names what was removed:\n${said.join("\n")}`);

			const after = stateOf(mac);
			assert.doesNotMatch(loginJobLines(mac).join("\n"), new RegExp(gone), "a second run of the login-job step has nothing to say of it");
			assert.deepEqual(stateOf(mac), after, "and changes nothing");
		});
	});
}

void test("switching off login-jobs removes its five jobs' files, and leaves a running herdr running until the next login", () => {
	onMac((mac) => {
		const before = stateOf(mac);
		setParts(mac, "commands archon-web hub");
		const printed = loginJobLines(mac);

		assert.deepEqual(loaded(mac), before.loaded.filter((label) => !loginJobs.includes(label)), "herdr and the other parts' jobs run on");
		assert.ok(loaded(mac).includes("factory.herdr"));
		assert.doesNotMatch(bootCalls(mac).slice(before.calls.length).join("\n"), /factory\.herdr/, "herdr was never stopped, not even to start again");
		assert.deepEqual(jobFiles(mac), without(before.files, ["factory.herdr", ...loginJobs]));

		const removed = printed.filter((line) => loginJobs.some((label) => line.includes(label)));
		assert.equal(removed.length, 1, `one line names the jobs removed:\n${removed.join("\n")}`);

		for (const label of loginJobs) {assert.ok(removed[0]?.includes(label), `it names ${label}`);}

		assert.match(printed.join("\n"), /factory\.herdr.*next login/, "install says when herdr's change counts");

		const after = stateOf(mac);
		assert.doesNotMatch(loginJobLines(mac).join("\n"), /factory\.herdr/, "a second run of the login-job step has nothing to say of it");
		assert.deepEqual(stateOf(mac), after, "and changes nothing");
	});
});

void test("a herdr job that is not running is removed with the rest", () => {
	onMac((mac) => {
		loginJobLines(mac);
		writeFileSync(loadedFile(mac), `${loaded(mac).filter((label) => label !== "factory.herdr").join("\n")}\n`);
		setParts(mac, "commands archon-web hub");

		assert.equal(loginJobLines(mac).filter((line) => line.includes("factory.herdr")).length, 1, "it is named once, among the jobs removed");
		assert.equal("factory.herdr" in jobFiles(mac), false);
	});
});

/** Makes launchd hold these jobs, and no others, from another home's folder. */
const loadElsewhere = (mac: Mac, labels: Array<string>): Array<string> => {
	const lines = labels.map((label) => `${label}\t/Users/somebody/Library/LaunchAgents/${label}.plist`);
	writeFileSync(loadedFile(mac), `${lines.join("\n")}\n`);

	return lines;
};

const partJobs = ["factory.herdr", "factory.archon-web", "factory.hub", ...loginJobs];

void test("a job launchd loaded from another home's folder is left running when its part goes off", () => {
	onMac((mac) => {
		loginJobLines(mac);
		const elsewhere = loadElsewhere(mac, partJobs);
		setParts(mac, "");
		loginJobLines(mac);

		for (const line of elsewhere) {assert.ok(loaded(mac).includes(line), `still loaded: ${line}`);}

		assert.deepEqual(Object.keys(jobFiles(mac)), ["factory.daily-promotion", "factory.gm", "factory.keep-awake", "factory.run-look", "factory.tmp-sweep"], "this home's own files are gone");
	});
});

void test("a part switched on does not replace a job loaded from another home's folder", () => {
	onMac((mac) => {
		const elsewhere = loadElsewhere(mac, partJobs);
		const printed = loginJobLines(mac).join("\n");

		for (const line of elsewhere) {assert.ok(loaded(mac).includes(line), `still loaded: ${line}`);}

		assert.match(printed, /factory\.hub.*\/Users\/somebody\//, "install says where the job it left alone came from");
		assert.ok("factory.hub" in jobFiles(mac), "this home's file is written, for the next login");
	});
});
