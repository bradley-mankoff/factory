/**
 * The usage and memory apps are each switched on or off in PARTS (fac-as77.30.4): install turns
 * an app's login job on or off in launchd, and never writes the app or its job file, which
 * belong to repos of their own.
 *
 * The tests of what a switch does to an app's job run one step of scripts/install.sh alone,
 * `set_login_jobs`, on a copy of an installed Mac, so they do not show that a later install
 * reaches the step. The tests of which switches a Mac gets run the whole installer on a
 * temporary Mac. The stand-in launchctl keeps what is loaded and what is disabled, and the
 * tests read both back with the app's files. They miss what a real app does when launchd ends it.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installed, installedMac, logOf, makeMac, profileValue, profileWithParts, shippedProfile, squashProfile, stepped, stub, withMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

const usage = { name: "UsageBar", label: "com.bradley-mankoff.usagebar", part: "usage-app" };
const memory = { name: "MemoryBar", label: "com.bradley-mankoff.memory-bar", part: "memory-app" };

type App = typeof usage;

type Job = { disabled: boolean; loaded: boolean };

const everySwitch = ["memory-app", "memory-page", "usage-app", "usage-page"];

/** Runs the test's body on a Mac, and removes the Mac whether or not it held. */
const onMac = (profile: string, body: (mac: Mac) => void): void => {
	withMac(makeMac({ profile }), body);
};

const jobFile = (mac: Mac, app: App): string => join(mac.home, "Library", "LaunchAgents", `${app.label}.plist`);
const program = (mac: Mac, app: App): string => join(mac.home, "Applications", `${app.name}.app`, "Contents", "MacOS", app.name);
const loadedFile = (mac: Mac): string => join(mac.home, ".launchctl-loaded");

/** Puts an app and its login job file on the Mac, as the app's own installer does. */
const addApp = (mac: Mac, app: App): void => {
	stub(program(mac, app), "exit 0");
	mkdirSync(dirname(jobFile(mac, app)), { recursive: true });
	writeFileSync(jobFile(mac, app), `<plist version="1.0"><dict><key>Label</key><string>${app.label}</string></dict></plist>\n`);
};

/** The app and its job file, byte for byte. */
const bytesOf = (mac: Mac, app: App): Array<string> => [jobFile(mac, app), program(mac, app)].map((path) => readFileSync(path, "hex"));

/** What launchd does with an app's job: whether it may open at login, and whether it is loaded now. */
const jobOf = (mac: Mac, app: App): Job => ({
	disabled: logOf(join(mac.home, ".launchctl-disabled")).split("\n").includes(app.label),
	loaded: logOf(loadedFile(mac)).split("\n").includes(app.label),
});

const partsOf = (mac: Mac): Array<string> => profileValue(mac.home, mac.profile, "PARTS").split(" ").filter(Boolean).sort();

/** Runs the test's body on a copy of an installed Mac, whose Profile is then rewritten as
 * given and whose launchctl log of the template install is cleared. */
const onInstalledMac = (profile: string, body: (mac: Mac) => void): void => {
	const mac = installedMac({ profile: squashProfile });
	writeFileSync(mac.profile, profile);
	writeFileSync(mac.logs.launchctl, "");
	withMac(mac, body);
};

for (const [app, other] of [[usage, memory], [memory, usage]]) {
	void test(`${app.part} opens its app at login while it is on and not while it is off, and leaves the app's files alone`, () => {
		onInstalledMac(profileWithParts(app.part), (mac) => {
			addApp(mac, app);
			addApp(mac, other);
			const before = [app, other].map((each) => bytesOf(mac, each));

			stepped(mac, "set_login_jobs");
			assert.deepEqual(jobOf(mac, app), { disabled: false, loaded: true }, "on");
			assert.deepEqual(jobOf(mac, other), { disabled: true, loaded: false }, "the other app's switch is off");

			writeFileSync(mac.profile, profileWithParts(other.part));
			assert.match(stepped(mac, "set_login_jobs"), new RegExp(`${app.label}.*${app.part}`), "install says what it stopped, and the switch that brings it back");
			assert.deepEqual(jobOf(mac, app), { disabled: true, loaded: false }, "off");
			assert.deepEqual(jobOf(mac, other), { disabled: false, loaded: true }, "a disabled job is on again");

			assert.doesNotMatch(stepped(mac, "set_login_jobs"), /com\.bradley-mankoff/, "a second run of the login-job step has nothing to say of either");
			assert.deepEqual([app, other].map((each) => bytesOf(mac, each)), before, "no byte of either app changed");
		});
	});
}

void test("a switch that is on does nothing on a Mac without the app, and install says so", () => {
	onInstalledMac(profileWithParts("usage-app"), (mac) => {
		const printed = stepped(mac, "set_login_jobs");
		assert.match(printed, /usage-app.*com\.bradley-mankoff\.usagebar/);
		assert.doesNotMatch(printed, /memory-app/, "a switch that is off has nothing to say");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /(enable|disable|bootstrap|bootout).*com\.bradley-mankoff/);
	});
});

void test("an app's job that launchd loaded from another home's folder is left alone, on or off", () => {
	onInstalledMac(profileWithParts("usage-app"), (mac) => {
		addApp(mac, usage);
		addApp(mac, memory);
		const elsewhere = [usage, memory].map(({ label }) => `${label}\t/Users/somebody/Library/LaunchAgents/${label}.plist`);
		writeFileSync(loadedFile(mac), `${elsewhere.join("\n")}\n`);
		stepped(mac, "set_login_jobs");

		for (const line of elsewhere) {assert.ok(logOf(loadedFile(mac)).split("\n").includes(line), `still loaded: ${line}`);}

		assert.doesNotMatch(logOf(mac.logs.launchctl), /(enable|disable|bootstrap|bootout).*com\.bradley-mankoff/);
	});
});

void test("a new install has none of the four switches", () => {
	onMac(shippedProfile(), (mac) => {
		installed(mac);
		assert.deepEqual(partsOf(mac), []);
	});
});

const oldLines = squashProfile.replace(/^PARTS=.*$/m, 'FACTORY_ADDONS="commands archon-bar"\nVETTED_EXTENSIONS=');

void test("the install that carries the old settings over gives a Mac with both apps all four switches, once", () => {
	onMac(oldLines, (mac) => {
		addApp(mac, usage);
		addApp(mac, memory);
		installed(mac);
		assert.deepEqual(partsOf(mac), ["commands", ...everySwitch]);
		assert.deepEqual([usage, memory].map((app) => jobOf(mac, app)), [{ disabled: false, loaded: true }, { disabled: false, loaded: true }]);

		writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace(/^PARTS=.*$/m, "PARTS=commands"));
		installed(mac);
		assert.deepEqual(partsOf(mac), ["commands"], "a switch the person took out is not put back");
	});
});

void test("the install that carries the old settings over gives the switches of the apps it finds and no other", () => {
	onMac(oldLines, (mac) => {
		// The memory page draws from this program alone, so it is there today with no login job.
		stub(join(mac.home, ".local", "bin", "memory-bar-snapshot"), "exit 0");
		installed(mac);
		assert.deepEqual(partsOf(mac), ["commands", "memory-app", "memory-page"]);
	});
});
