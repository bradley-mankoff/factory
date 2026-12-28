/**
 * A pretend Mac has no way to a real program install would call (fac-as77.180.3): every
 * Mac takes its other commands from a folder of links inside the check's scratch folder,
 * leaving out every program that has a stand-in, and names its own Homebrew and Tailscale
 * stand-ins by variables holding their absolute paths, so install never looks for either
 * at this Mac's real places. The seam is the stand-in Mac itself, through
 * tests/fixtures/install-mac.ts: a test reads the Mac's PATH and environment, looks
 * programs up with `command -v` (which calls none of them), and runs install on the Mac,
 * reading back its output and the log each stand-in wrote.
 *
 * The Tailscale publishing test deletes the Mac's Tailscale stand-in before asking install
 * to publish. Before it does, it reads the command install would use, through install's
 * own resolution step, and only goes on when that command is the stand-in's deleted path
 * inside the scratch folder. A resolution that named the real Tailscale app would fail
 * that reading and stop the test there, so no run of it can
 * reach the real app. The person's resolution is read the same way: it calls nothing, so
 * the app it names second is never run either.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileWithParts, withMac } from "./fixtures/install-mac.ts";
import type { Mac, MakeMacOptions } from "./fixtures/install-mac.ts";

/** A Mac that publishes the demo folder to this Mac's tailnet when install runs on it. */
const publishingMac = (): Mac => makeMac({ profile: profileWithParts("login-jobs"), profileExtra: "DEMOS_SERVE=tailscale\n" });

/** The folder at the head of a Mac's PATH, where its stand-ins stand. */
const standInFolder = (mac: Mac): string => mac.env.PATH!.split(":")[0];

/** Where the Mac's PATH finds `name`, or nothing. `command -v` reads the name and calls no program. */
const lookup = (mac: Mac, name: string): string =>
	spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8", env: mac.env }).stdout.trim();

/** The command install would use for Tailscale, read through install's own resolution step. */
const resolvedTailscale = (mac: Mac): string => {
	const probe = mac.step(String.raw`find_tailscale_bin || true; printf '%s\n' "$tailscale_bin"`);

	assert.equal(probe.status, 0, probe.stderr || probe.stdout);

	return probe.stdout.trim();
};

/** The kinds of pretend Mac the sealed PATH and the test variables must hold for, by name. */
const macKinds: Array<{ name: string; options: MakeMacOptions }> = [
	{ name: "a Mac with the Factory's core", options: {} },
	{ name: "a bare Mac", options: { bare: true } },
	{ name: "a blank Mac", options: { blank: true } },
	{ name: "a Mac without Homebrew", options: { noBrew: true } },
];

void test("no folder on a pretend Mac's PATH lies outside its scratch folders", () => {
	// Resolved, because a check's TMPDIR may carry a trailing slash doubled into its path.
	const scratch = resolve(tmpdir());

	for (const kind of macKinds) {
		withMac(makeMac(kind.options), (mac) => {
			for (const folder of (mac.env.PATH ?? "").split(":")) {
				assert.ok(
					folder === scratch || folder.startsWith(`${scratch}/`),
					`${kind.name}: PATH folder ${folder} lies outside the scratch folder ${scratch}`,
				);
			}
		});
	}
});

void test("every pretend Mac names its own Homebrew and Tailscale by variables for tests", () => {
	for (const kind of macKinds) {
		withMac(makeMac(kind.options), (mac) => {
			const dir = dirname(mac.home);
			const standIns = join(dir, "bin");

			assert.equal(mac.env.FACTORY_TAILSCALE, join(standIns, "tailscale"), `${kind.name}: FACTORY_TAILSCALE names its own Tailscale stand-in`);
			assert.equal(mac.env.FACTORY_BREW_CANDIDATES, join(standIns, "brew"), `${kind.name}: FACTORY_BREW_CANDIDATES names its own Homebrew stand-in`);
			assert.ok(existsSync(mac.env.FACTORY_TAILSCALE), `${kind.name}: its Tailscale stand-in is there to name`);
			assert.equal(
				existsSync(mac.env.FACTORY_BREW_CANDIDATES),
				kind.options.noBrew !== true,
				`${kind.name}: its Homebrew variable names its stand-in's path inside its scratch folder, whether or not the Mac has Homebrew`,
			);
		});
	}
});

void test("with the stand-ins for npm, gh, herdr, tailscale, launchctl, brew, claude and agy deleted, none of them is found on the pretend Mac's PATH", () => {
	withMac(makeMac({ agy: true }), (mac) => {
		const names = ["npm", "gh", "herdr", "tailscale", "launchctl", "brew", "claude", "agy"];

		const bin = standInFolder(mac);

		for (const name of names) {
			assert.equal(lookup(mac, name), join(bin, name), `${name} is found at its stand-in before it is deleted`);
		}

		for (const name of names) {
			rmSync(join(bin, name), { force: true });
		}

		for (const name of names) {
			assert.equal(lookup(mac, name), "", `${name} is not found once its stand-in is deleted`);
		}
	});
});

void test("the live Factory's own commands are not found on a pretend Mac's PATH before install links them", () => {
	withMac(makeMac(), (mac) => {
		for (const name of ["factory", "gm", "pm", "em"]) {
			assert.equal(lookup(mac, name), "", `${name} is not found on the pretend Mac's PATH`);
		}
	});
});

void test("an install that publishes to Tailscale on a Mac whose Tailscale stand-in was deleted calls no Tailscale program and says so", () => {
	withMac(publishingMac(), (mac) => {
		const standIn = mac.env.FACTORY_TAILSCALE;

		assert.ok(standIn, "the pretend Mac names its Tailscale stand-in by FACTORY_TAILSCALE");
		assert.ok(
			standIn.startsWith(`${dirname(mac.home)}/`),
			`FACTORY_TAILSCALE names a program inside the scratch folder: ${standIn}`,
		);

		rmSync(standIn, { force: true });

		// The gate that keeps this test from ever reaching the real Tailscale app: only an
		// install whose own resolution names the deleted stand-in's path is asked to publish.
		assert.equal(
			resolvedTailscale(mac),
			standIn,
			"install would use the deleted stand-in's path inside the scratch folder, and no other program",
		);

		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /skipped publishing the demo videos: no tailscale/, "install says in words that it published nothing for want of a Tailscale program");
		assert.equal(logOf(mac.logs.tailscale), "", "no Tailscale program was called");

		// The hub's identity read asks the same resolved program, so it too names nothing and writes nothing.
		const record = mac.step("record_hub_tailscale");

		assert.equal(record.status, 0, record.stderr || record.stdout);
		assert.equal(logOf(mac.logs.tailscale), "", "recording the hub's Tailscale identity calls no Tailscale program either");
		assert.doesNotMatch(readFileSync(mac.profile, "utf8"), /^HUB_TAILSCALE_LOGIN=/m, "no Tailscale login is recorded from a program that is not there");
	});
});

void test("an install by a person, who sets no Tailscale variable, still finds Tailscale on PATH first", () => {
	withMac(makeMac(), (mac) => {
		delete mac.env.FACTORY_TAILSCALE;

		// The resolution is read, and nothing is called, here as for the app below: publishing
		// through the resolved program is covered by the tests that keep the variable set. A
		// wrong order, or a stand-in that vanished under a running install, fails this reading
		// instead of publishing through the real Tailscale app in /Applications.
		assert.equal(
			resolvedTailscale(mac),
			join(standInFolder(mac), "tailscale"),
			"install would use the Tailscale its PATH finds first, here the stand-in at its head",
		);
	});
});

void test("an install by a person, who sets no Tailscale variable, finds the Mac app's Tailscale second", () => {
	withMac(makeMac(), (mac) => {
		delete mac.env.FACTORY_TAILSCALE;

		// With no Tailscale on PATH, the resolution names the app's binary second. Reading
		// the resolution calls no program, so the real app, if this Mac has one, is not run.
		rmSync(join(standInFolder(mac), "tailscale"), { force: true });

		assert.equal(
			resolvedTailscale(mac),
			"/Applications/Tailscale.app/Contents/MacOS/Tailscale",
			"install would use the Tailscale in the Mac app when its PATH has none",
		);
	});
});
