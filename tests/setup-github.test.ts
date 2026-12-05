/**
 * GitHub at the start of the guided first run (fac-amz.2): `scripts/setup github` installs
 * gh when the Mac is missing it, signs in through the browser with GitHub's default
 * permissions, makes pushing use that same sign-in, and records the account's private
 * commit email in the Mac's Profile, unless the person types a real one, which setup warns
 * about. A skip leaves the Mac as it was, so every project stays local until it connects.
 * The seam is setup's command, run on a temporary Mac with stand-ins at the system's edges
 * (gh, brew, and the rest of the install fixture); the test reads what gh was asked and the
 * Profile the Mac keeps. It misses what a real browser sign-in and a real GitHub account do,
 * which a live first run proves.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileValue, repoRoot } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The one-line reason SETUP.md gives before installing the GitHub command line tool. */
const ghReason = "The GitHub command line tool connects your account and makes a project's repo.";

/** The account the stand-in gh answers for: id 4242, login test-newcomer, and this name. */
const accountName = "Test Newcomer";

/**
 * GitHub's private address for that account, written out as GitHub documents it: the account's
 * id, a plus, its login, and the domain. A worked example, so a wrong formula in setup fails.
 */
const noreply = "4242+test-newcomer@users.noreply.github.com";

/** One setup step, as the newcomer's agent runs it. */
const setup = (mac: Mac, ...args: Array<string>) =>
	spawnSync(join(repoRoot, "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env: mac.env });

/** One step with the person's yes, which must succeed; a test reads what it printed. */
const setupWithYes = (mac: Mac, step: string, ...rest: Array<string>): string => {
	const result = setup(mac, step, "--yes", ...rest);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** Each gh call this Mac made, one command line each. */
const ghCalls = (mac: Mac): Array<string> => logOf(mac.logs.gh).trim().split("\n").filter(Boolean);

/** The Profile's commit email, read the way install reads it. */
const commitEmail = (mac: Mac): string => profileValue(mac.home, mac.profile, "GIT_EMAIL");

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

void test("the github step signs in through the browser with GitHub's default permissions", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "github");
		const signIn = ghCalls(mac).find((call) => /^auth login\b/.test(call));
		assert.ok(signIn, "gh starts a sign-in");
		assert.match(signIn, /--web\b/, "the sign-in opens in the browser");
		assert.doesNotMatch(signIn, /--scopes\b/, "the sign-in asks for GitHub's default permissions alone");
	});
});

void test("the github step installs gh when the Mac is missing it, after its one-line reason", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "github");
		assert.ok(printed.includes(ghReason), "the gh install comes after the line saying what it is for");
		assert.equal(logOf(mac.logs.brew).trim(), "install gh", "Homebrew installs gh first");
	});
});

void test("the github step makes pushing use the same sign-in", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "github");
		const calls = ghCalls(mac);
		assert.ok(
			calls.indexOf("auth setup-git") > calls.findIndex((call) => /^auth login\b/.test(call)),
			"gh auth setup-git follows the sign-in, so git push uses it",
		);
	});
});

void test("the github step sets the commit identity from the account, with GitHub's private address", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "github");
		assert.equal(profileValue(mac.home, mac.profile, "GIT_NAME"), accountName, "commits carry the account's name");
		assert.equal(commitEmail(mac), noreply, "commits carry GitHub's private address, never a real one");
		assert.ok(printed.includes(noreply), "the person is told which address commits will carry");
	});
});

void test("a typed real email is used with a warning that every commit carries it", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "github", "--email", "person@example.com");
		assert.equal(commitEmail(mac), "person@example.com", "the person's own address is the commit email");
		assert.match(printed, /warning:.*person@example\.com/i, "the person is warned about the address");
		assert.match(printed, /public repo/i, "the warning says a public repo shows the address");
	});
});

void test("a typed value that is not an email address is refused before the Mac changes", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "github", "--yes", "--email", "not an address");
		assert.notEqual(result.status, 0, "setup stops on the bad address");
		assert.match(result.stderr, /not an email address/, "the person is told what is wrong");
		assert.equal(logOf(mac.logs.gh), "", "nothing is signed in");
		assert.equal(existsSync(mac.profile), false, "no commit email is written");
	});
});

void test("a skip leaves every project on this Mac until it connects", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "github", "--skip");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /every project stays on this Mac/i, "the person is told projects stay local");
		assert.match(result.stdout, /factory publish <name>/, "the person is told how a local project moves to GitHub later");
		assert.equal(logOf(mac.logs.gh), "", "nothing is signed in or set up for pushing");
		assert.equal(logOf(mac.logs.brew), "", "gh is not installed on a skip");
		assert.equal(existsSync(mac.profile), false, "no commit email is recorded, so the Mac is as it was");
	});
});

void test("a Mac already signed in is not asked to sign in again", () => {
	onMac(makeMac({ ghSignedIn: true }), (mac) => {
		setupWithYes(mac, "github");
		const calls = ghCalls(mac);
		assert.ok(!calls.some((call) => /^auth login\b/.test(call)), "gh is not signed in twice");
		assert.ok(calls.includes("auth setup-git"), "pushing still uses the sign-in the Mac has");
	});
});

void test("SETUP.md offers the GitHub sign-in with a skip that keeps every project local", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(guide.includes("scripts/setup github --yes"), "SETUP.md runs the sign-in only after the yes");
	assert.ok(guide.includes("scripts/setup github --skip"), "SETUP.md offers the skip");
	assert.match(guide, /browser/i, "SETUP.md says the sign-in happens in the browser");
	assert.match(guide, /every project stays on this Mac/i, "SETUP.md says a skip keeps every project local");
});

void test("SETUP.md tells the agent how a typed commit email is used with a warning", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(guide.includes("scripts/setup github --yes --email"), "SETUP.md names the typed email's command");
	assert.match(guide, /warn/i, "SETUP.md says the typed address comes with a warning");
});
