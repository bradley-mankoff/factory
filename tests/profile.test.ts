/**
 * The Profile is one Mac's settings file (GLOSSARY.md, `Profile`; fac-qpv.6.3, fac-qpv.6.7).
 * The seam is installation: scripts/install.sh runs with a temporary HOME and stand-ins at
 * the system's edges (OpenClaw, Archon, herdr, tailscale, launchd, pi and npm), and the test
 * reads back the files install leaves on that Mac and the log each stand-in wrote. Nothing
 * here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, profileValue, repoRoot as root, shippedProfile, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/**
 * The commit identity the tests expect a Run to use: a name and GitHub's private address,
 * the only address a public repo may carry, because the Human's work email must never reach
 * one (fac-woi).
 */
const gitName = "Bradley Mankoff";
const gitEmail = "52721920+bradley-mankoff@users.noreply.github.com";
const runIdentity = `${gitName} <${gitEmail}>`;

/**
 * A project repo on this Mac, ready for install: git and Beads as `bd init` leaves them, a
 * .env holding the check command, and an entry in the one list of projects.
 */
const projectRepo = (mac: Mac): string => {
	const repo = join(mac.home, "repo");
	mkdirSync(join(repo, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", repo]);
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_CHECK=true\n");
	writeFileSync(join(mac.home, ".config", "factory", "projects"), `${repo}\n`);

	return repo;
};

/** The demo folder install makes, ~/.local/share/factory/demos. */
const demosFolder = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "demos");

/** A Profile left from before the claws retired, on the default paths, with the outside
 * add-ons named so its install keeps the command links and login jobs. Install reads none
 * of the retired keys, so it installs as the neutral example does (fac-38p.2). */
const legacyClawProfile = [
	"OUTER_LAYER=factoryclaw",
	"CONNECTORS=factoryclaw",
	"LANDING=pull-request",
	"WORKSPACE=project",
	"PM_MODEL=chain/pm",
	"BOARD_PORT=3917",
	"CHAINS=$HOME/.config/factory/chains.json",
	"ARCHON_HOME=$HOME/.local/share/factory/archon",
	"LIBRARY=$HOME/.local/share/factory/archon/workflows",
	"FACTORYCLAW_MODEL=opencode-go/muse-spark-1.3-contributor",
	"FACTORYCLAW_THINKING=high",
	'FACTORY_ADDONS="commands login-jobs"',
].join("\n") + "\n";

/** A value the project's own repo holds in its local git config. */
const gitConfig = (repo: string, key: string): string =>
	execFileSync("git", ["-C", repo, "config", "--local", key], { encoding: "utf8" }).trim();

/** One value install wrote into the project's .env, or undefined when the key is absent. */
const envValue = (repo: string, key: string): string | undefined =>
	readFileSync(join(repo, ".archon", ".env"), "utf8")
		.split("\n")
		.find((line) => line.startsWith(`${key}=`))
		?.slice(key.length + 1);

void test("install copies the one example Profile when none exists and never overwrites it", () => {
	const mac = makeMac();

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		// This stand-in Mac starts with the bridge in its Run pi folder, as a Mac an earlier
		// install reached does, so it counts as having chosen Claude: install ships the example
		// Profile and records CLAUDE=yes in it, changing no other line (fac-as77.19.1).
		assert.equal(
			readFileSync(mac.profile, "utf8"),
			shippedProfile().replace(/^CLAUDE=$/m, "CLAUDE=yes"),
			"install ships the example Profile, recording the Claude choice this Mac already held",
		);

		// A Profile the person has edited is the Mac's own: install must leave it alone.
		const mine = readFileSync(mac.profile, "utf8").replace("PM_MODEL=chain/pm", "PM_MODEL=test/mine");
		writeFileSync(mac.profile, mine);
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(mac.profile, "utf8"), mine, "a second install leaves the Profile as it is");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install ships no models: a fresh Mac gets a blank Chains file at the Profile's CHAINS path and an existing one is left unchanged", () => {
	// The Profile names a Chains file outside the default folder, so the blank file
	// landing there proves install writes it where the Profile's CHAINS names, not
	// at a path of its own.
	const mac = makeMac({ profile: squashProfile.replace("CHAINS=$HOME/.config/factory/chains.json", "CHAINS=$HOME/my-chains/chains.json") });

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		const chains = join(mac.home, "my-chains", "chains.json");
		assert.deepEqual(JSON.parse(readFileSync(chains, "utf8")), {}, "a fresh Mac's Chains file is blank, with no roles");

		// A Mac's Chains name accounts that exist on that Mac, so the copy is the Mac's own.
		const mine = `${JSON.stringify({ work: [{ model: "test/local-model", thinking: "max" }] }, null, 2)}\n`;
		writeFileSync(chains, mine);
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(chains, "utf8"), mine, "a second install leaves this Mac's Chains as they are");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install skips a listed project whose folder is gone and still sets up the ones after it", () => {
	// The squash Profile, so the test needs no legacy outer-layer keys; the loop that
	// skips the folder is the same under either Profile.
	const mac = makeMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		const gone = join(mac.home, "gone");
		writeFileSync(join(mac.home, ".config", "factory", "projects"), `${gone}\n${repo}\n`);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /skipped: .*gone is in .*projects but not on this Mac/);
		assert.match(readFileSync(join(repo, ".archon", ".env"), "utf8"), /FACTORY_PM_AGENT=pm-repo/, "the project after the missing one is set up");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a full install skips a listed project with no check command and still sets up the ones after it", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		const noCheck = join(mac.home, "nocheck");
		mkdirSync(join(noCheck, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", noCheck]);
		writeFileSync(join(mac.home, ".config", "factory", "projects"), `${noCheck}\n${repo}\n`);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const skipped = result.stderr.split("\n").filter((line) => line.startsWith("skipped:"));
		assert.equal(skipped.length, 1, `one skipped line, in: ${result.stderr}`);
		assert.ok(skipped[0].includes(noCheck), `the skipped line names the project, in: ${skipped[0]}`);
		assert.ok(skipped[0].includes("install.sh"), `the skipped line names the command that sets it up, in: ${skipped[0]}`);
		assert.match(readFileSync(join(repo, ".archon", ".env"), "utf8"), /FACTORY_PM_AGENT=pm-repo/, "the project after the one with no check is set up");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("scripts/install.sh naming one project with no check keeps its error", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const noCheck = join(mac.home, "nocheck");
		mkdirSync(join(noCheck, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", noCheck]);
		const result = spawnSync(join(root, "scripts", "install.sh"), [noCheck], { encoding: "utf8", env: mac.env });
		assert.notEqual(result.status, 0, "setting up one project with no check fails");
		assert.match(result.stderr, /give the project's check command the first time/, "it says how to give the check");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile that still names the retired outer layer installs cleanly and touches nothing of OpenClaw", () => {
	const mac = makeMac({ profile: legacyClawProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(logOf(mac.logs.openclaw), "", "no openclaw command is called, whatever the Profile still names");
		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw file is written");
		assert.equal(
			existsSync(join(mac.home, ".local", "share", "factory", "openclaw-plugins")),
			false,
			"no plugin folder is installed",
		);
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.herdr\.plist/, "the herdr job is started at login");

		const archon = join(mac.home, ".local", "share", "factory", "archon");
		assert.ok(existsSync(join(archon, "workflows", "factory", "factory-build", "factory-build.yaml")), "the core Workflows are in the default Archon home");
		const wrapped = spawnSync(join(mac.home, ".local", "bin", "archon"), ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(wrapped.status, 0, wrapped.stderr);
		assert.ok(logOf(mac.logs.archon).includes(`ARCHON_HOME=${archon} `), "the wrapper points Archon at that home");
		assert.ok(
			logOf(mac.logs.archon).includes(`LIBRARY=${join(archon, "workflows")} `),
			"the wrapper points a Run at the Profile's Workflow library",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac whose Profile chooses the squash landing installs no OpenClaw file and puts Archon's home and library where the Profile says", () => {
	const extra = "LIBRARY=$HOME/factory-local/library\n";
	const mac = makeMac({ profile: squashProfile, profileExtra: extra });

	try {
		assert.equal(readFileSync(mac.profile, "utf8"), squashProfile + extra, "install leaves the Mac's own Profile as it is");
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw files exist");
		assert.equal(logOf(mac.logs.openclaw), "", "OpenClaw is never called");
		assert.equal(
			existsSync(join(mac.home, ".local", "share", "factory", "openclaw-plugins")),
			false,
			"no plugin folder is installed",
		);

		const archon = join(mac.home, "factory-local", ".archon");
		const library = join(mac.home, "factory-local", "library");
		assert.ok(existsSync(join(library, "factory", "factory-build", "factory-build.yaml")), "the core Workflows are in the Profile's Workflow library");
		assert.equal(existsSync(join(archon, "workflows")), false, "install does not put a library under the Archon home");
		assert.equal(existsSync(join(mac.home, ".local", "share", "factory", "archon")), false, "the default Archon home is not used");
		assert.equal(
			readFileSync(join(library, "other", "mine", "mine.yaml"), "utf8"),
			"name: mine\n",
			"the person's own Workflows are untouched",
		);
		const wrapped = spawnSync(join(mac.home, ".local", "bin", "archon"), ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(wrapped.status, 0, wrapped.stderr);
		assert.ok(logOf(mac.logs.archon).includes(`ARCHON_HOME=${archon} `), "the wrapper points Archon at the Profile's home");
		assert.ok(logOf(mac.logs.archon).includes(`LIBRARY=${library} `), "the wrapper points a Run at the Profile's Workflow library");
		// A core Workflow reads its flows from the library the Profile names, not the
		// example's path.
		const buildYaml = readFileSync(join(library, "factory", "factory-build", "factory-build.yaml"), "utf8");
		assert.ok(buildYaml.includes("${LIBRARY:-$ARCHON_HOME/workflows}/factory/factory-build"), "the installed Workflow follows the Profile's library");
		assert.equal(buildYaml.includes("~/.local/share/factory/archon/workflows"), false);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/**
 * The port install pins for the server that publishes the demo folder. The top of
 * scripts/install.sh is the one place it lives, so the login job and the tailscale serve
 * command cannot name two ports (fac-3mz.10).
 */
const demosPort = pinnedValue("demos_port");

void test("a Profile with DEMOS_SERVE=tailscale starts a login job that runs the demo server over the demo folder at the pinned port", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "DEMOS_SERVE=tailscale\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = JSON.parse(
			execFileSync("plutil", ["-convert", "json", "-o", "-", join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")], {
				encoding: "utf8",
			}),
		);

		assert.equal(job.Label, "factory.demos");
		assert.equal(job.RunAtLoad, true, "the server starts at login");
		assert.deepEqual(
			job.ProgramArguments,
			[join(mac.home, ".local", "share", "factory", "bin", "demos-serve"), demosFolder(mac), String(demosPort)],
			"the job runs the Factory's server over the demo folder at the pinned port",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile with DEMOS_SERVE=tailscale publishes the demo folder at /demos, forwarded to the local server", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "DEMOS_SERVE=tailscale\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Mac App Store edition of Tailscale cannot serve a folder from disk, and it can
		// forward a path to a server, which is what the login job above runs (fac-3mz.10).
		assert.equal(logOf(mac.logs.tailscale).trim(), `serve --bg --set-path /demos http://127.0.0.1:${demosPort}`);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install leaves one demo job and one tailnet entry", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "DEMOS_SERVE=tailscale\n" });

	try {
		assert.equal(mac.install().status, 0);
		const afterFirst = logOf(mac.logs.launchctl);
		assert.equal(mac.install().status, 0);

		const serve = `serve --bg --set-path /demos http://127.0.0.1:${demosPort}`;
		assert.deepEqual(logOf(mac.logs.tailscale).trim().split("\n"), [serve, serve], "both installs set the same path to the same target, so the tailnet holds one entry");
		assert.equal(afterFirst.match(/bootstrap gui\/\d+ .*factory\.demos\.plist/g)?.length, 1, "the first install loads the job once");
		const second = logOf(mac.logs.launchctl).slice(afterFirst.length);
		assert.doesNotMatch(second, /(bootout|bootstrap) gui\/\d+.*factory\.demos/, "a second install leaves the running server alone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("without DEMOS_SERVE install starts no demo job and publishes nothing", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(existsSync(join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")), false, "no demo job is written");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /factory\.demos/, "no demo job is loaded");
		assert.equal(logOf(mac.logs.tailscale), "", "tailscale is never called");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the one shipped Profile names PRIORITY_FLOOR empty beside a comment saying what it does", () => {
	const profile = shippedProfile();
	assert.match(profile, /^PRIORITY_FLOOR=$/m, "the example names the floor empty, so a new install has no floor");
	assert.match(profile, /priority floor/i, "a comment says what the priority floor does");
	assert.match(profile, /factory floor/, "the comment names the command that changes it");
});

void test("the one shipped Profile documents GM_PEER with no value, and install keeps a Profile's GM_PEER", () => {
	const profile = shippedProfile();
	assert.match(profile, /^GM_PEER=$/m, "the example names GM_PEER empty, so a new install has no peer Mac");
	assert.match(profile, /other Mac's ssh host/, "a comment says what GM_PEER names");
	assert.match(profile, /factory gm-send/, "the comment names the command the peer line enables");

	const mac = makeMac({ profile: squashProfile, profileExtra: "GM_PEER=peer-mac\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(profileValue(mac.home, mac.profile, "GM_PEER"), "peer-mac", "install keeps the Mac's own GM_PEER");
		assert.ok(readFileSync(mac.profile, "utf8").startsWith(squashProfile + "GM_PEER=peer-mac\n"), "install leaves the Profile's own lines as they are, peer line included");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the one shipped Profile names the four GM news settings with their shipped values, their defaults and how to change them, and records Q7 deferred where the on route is described (fac-as77.125.6)", () => {
	const profile = shippedProfile();
	assert.match(profile, /^GM_NEW_QUESTION=no$/m, "the example ships new questions off, so a stranger's GM is not woken for every new question");
	assert.match(profile, /^GM_STUCK=no$/m, "the example ships a stuck project's news off");
	assert.match(profile, /^GM_REACHING_MAIN=no$/m, "the example ships work reaching main off");
	assert.match(profile, /^GM_PM_REQUEST=yes$/m, "the example ships requests between Project Managers on");

	// The Profile's other blocks say "Hand-edited" too, so the wording is read from this block alone.
	const block = profile.slice(profile.indexOf("# Which kinds of project news"), profile.indexOf("\nGM_PM_REQUEST="));

	for (const key of ["GM_NEW_QUESTION", "GM_STUCK", "GM_REACHING_MAIN", "GM_PM_REQUEST"]) {
		assert.match(block, new RegExp(`^#.*${key}`, "m"), `a comment names ${key} beside its default, not only its assignment`);
	}

	assert.match(block, /kept-for-catch-up store/, "a comment says news whose kind is off waits in the kept-for-catch-up store");
	assert.match(block, /gm\.kept/, "a comment names the kept store's file beside the GM's Notice file");
	assert.match(block, /empties that store only|emptied only.*catch-up|only.*catch-up report/, "a comment says the kept store is emptied only by the catch-up report");
	assert.match(block, /set the key to yes/, "a comment says how to change a kind: set its key to yes");
	assert.match(block, /Hand-edited; no setup step writes it/, "a comment says the change is a hand edit and no setup step writes it");
	assert.match(block, /naming none of these keys/, "a comment says a Profile naming none of the keys gets the shipped defaults");
	assert.match(block, /Q7/, "the on route is described with Q7 named");
	assert.match(block, /deferred/, "Q7 is recorded as deferred where the on values are described");
	assert.match(block, /not promised/, "no document promises exactly-as-today for an on value: Q7's deferral says so");
});

void test("the one shipped Profile explains SPEC_REVIEW beside the other choices", () => {
	const profile = shippedProfile();
	assert.match(profile, /^SPEC_REVIEW=ask$/m, "the example sets ask, the default");
	assert.match(profile, /^#\s+auto\s+.*go straight on/m, "it says what auto does");
	assert.match(profile, /^#\s+self\s+.*approve/m, "it says what self does: the planner approves its own Spec");
	assert.match(profile, /only when\n#\s+you want the person's judgment/, "under self an Ask goes only when you want the person's judgment");
	assert.match(profile, /neither ask, auto nor self/, "it names ask, auto and self as the recognised values");
	assert.match(profile, /\.archon\/\.env/, "it says a project overrides the Mac's value in its .archon/.env");
});

void test("the one shipped Profile documents DEMOS_URL and DEMOS_SERVE beside the other choices", () => {
	const profile = shippedProfile();
	assert.match(profile, /^# DEMOS_URL=/m, "the example shows how DEMOS_URL is written");
	assert.match(profile, /^# DEMOS_SERVE=tailscale$/m, "the example shows how DEMOS_SERVE is written");
});

void test("on a Mac whose Profile chooses the squash landing, setting up a project needs no Telegram chat and keeps demo videos in the Factory's root", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(logOf(mac.logs.openclaw), "", "OpenClaw is never called, so no chat setup is needed");
		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw file is written");
		const env = readFileSync(join(repo, ".archon", ".env"), "utf8");
		assert.match(env, /FACTORY_PM_AGENT=pm-repo/);
		assert.ok(env.includes(`FACTORY_DEMOS=${join(mac.home, ".local", "share", "factory", "demos")}`), env);
		assert.equal(env.includes("FACTORYCLAW_SESSION"), false, "no retired session key is written");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("project setup writes the Profile's commit identity into the project's .env and its repo", () => {
	const identity = [`GIT_NAME='${gitName}'`, `GIT_EMAIL='${gitEmail}'`].join("\n");
	const mac = makeMac({ profile: squashProfile + identity + "\n" });

	try {
		const repo = projectRepo(mac);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Run's nodes read these four variables from the project's env, written as the
		// shell needs them: the name quoted for its space, the address as it is.
		assert.equal(envValue(repo, "GIT_AUTHOR_NAME"), `'${gitName}'`);
		assert.equal(envValue(repo, "GIT_COMMITTER_NAME"), `'${gitName}'`);
		assert.equal(envValue(repo, "GIT_AUTHOR_EMAIL"), gitEmail);
		assert.equal(envValue(repo, "GIT_COMMITTER_EMAIL"), gitEmail);

		// The project's own repo holds the same identity, so a commit needs no env at all.
		assert.equal(gitConfig(repo, "user.name"), gitName);
		assert.equal(gitConfig(repo, "user.email"), gitEmail);

		// A commit made with the project's env, as a Run's nodes have it, carries that identity.
		writeFileSync(join(repo, "work.txt"), "work\n");
		execFileSync("git", ["-C", repo, "add", "work.txt"]);

		const commit = spawnSync(
			"sh",
			["-c", 'set -a; . "$1"; set +a; git -C "$2" commit -q -m work', "sh", join(repo, ".archon", ".env"), repo],
			{ encoding: "utf8" },
		);

		assert.equal(commit.status, 0, commit.stderr);
		assert.equal(
			execFileSync("git", ["-C", repo, "log", "-1", "--format=%an <%ae> | %cn <%ce>"], { encoding: "utf8" }).trim(),
			`${runIdentity} | ${runIdentity}`,
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("project setup gives the project's repo the maintainer Beads role, so a fork reads its own Beads", () => {
	// `bd init` in a repo that has an `upstream` remote (a fork) leaves beads.role=contributor,
	// and bd then reads the empty contributor planning store instead of the repo's own .beads,
	// so `bd ready` shows no work (fac-3zx). The role bd reads is the repo's local git config.
	const mac = makeMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		execFileSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:bradley-mankoff/thing.git"]);
		execFileSync("git", ["-C", repo, "remote", "add", "upstream", "git@github.com:ndokutovich/thing.git"]);
		execFileSync("git", ["-C", repo, "config", "beads.role", "contributor"]);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(gitConfig(repo, "beads.role"), "maintainer", "the fork's repo carries the role bd reads to plan from its own Beads");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile that names no commit identity leaves the project's repo as it is", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		execFileSync("git", ["-C", repo, "config", "user.name", "The repo's own name"]);
		execFileSync("git", ["-C", repo, "config", "user.email", "someone@example.test"]);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(envValue(repo, "GIT_AUTHOR_NAME"), undefined, "project setup writes no identity");
		assert.equal(gitConfig(repo, "user.name"), "The repo's own name", "the repo's own name is left alone");
		assert.equal(gitConfig(repo, "user.email"), "someone@example.test", "the repo's own email is left alone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install links the factory command that puts and lists Asks into ~/.local/bin", () => {
	// The link goes in only where the Profile names the commands add-on (fac-amz.5).
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const link = join(mac.home, ".local", "bin", "factory");
		assert.ok(lstatSync(link).isSymbolicLink(), "~/.local/bin/factory is a link");
		assert.equal(
			realpathSync(link),
			realpathSync(join(mac.home, ".local", "share", "factory", "bin", "factory")),
			"the link resolves to the Factory's own command",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install accepts a Profile that names no CONNECTORS, as one written before the key does", () => {
	// An existing Profile is never overwritten, so the key has to be optional.
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the one shipped Profile is a neutral example that installs nothing outside", () => {
	const mac = makeMac();
	const example = join(root, "config", "profile");
	const value = (key: string) => profileValue(mac.home, example, key);

	try {
		// A stranger starts with no outer-layer key, no connector, no phone and no add-on
		// ticked, so installing the Factory changes nothing outside its folders (fac-amz.5).
		assert.deepEqual(
			{ landing: value("LANDING"), outer: value("OUTER_LAYER"), connectors: value("CONNECTORS") },
			{ landing: "pull-request", outer: "", connectors: "" },
		);
		assert.ok(
			!readFileSync(example, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the example sets no outer layer",
		);
		assert.equal(value("PHONE"), "none");
		assert.equal(value("PROTECTED_TARGETS"), "");
		assert.equal(value("FACTORY_ADDONS"), "");
		assert.equal(value("VETTED_EXTENSIONS"), "");
		assert.equal(value("PM_PACKAGES"), "");
		assert.equal(value("ARCHON_HOME"), join(mac.home, ".local", "share", "factory", "archon"));
		assert.equal(value("LIBRARY"), join(mac.home, ".local", "share", "factory", "archon", "workflows"));

		// No commit identity ships: scripts/setup github --yes writes the account's private
		// address, so a real email never reaches a public repo (fac-woi).
		assert.equal(value("GIT_NAME"), "");
		assert.equal(value("GIT_EMAIL"), "");

		// It names the Chains file install fills in, the Project Manager's role, and the
		// port the board and its links use.
		assert.equal(value("CHAINS"), join(mac.home, ".config", "factory", "chains.json"));
		assert.equal(value("PM_MODEL"), "chain/pm");
		assert.equal(value("EM_MODEL"), "chain/em", "the shipped Profile names the EM's Chain beside the PM's");
		assert.equal(value("EO_MODEL"), "chain/eo", "the shipped Profile names the Epic Owner's Chain beside the PM's");
		assert.equal(value("GM_MODEL"), "chain/gm", "the shipped Profile names the GM's Chain beside the PM's");
		assert.equal(value("BOARD_PORT"), "3917");
		assert.equal(value("SPEC_REVIEW"), "ask", "the shipped Profile names ask, the default a stranger starts with");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the one shipped Profile names WATCHDOG on beside a comment saying what record does (fac-as77.139.7)", () => {
	const profile = shippedProfile();
	assert.match(profile, /^WATCHDOG=on$/m, "the example names the watchdog on, so a new install's watchdog acts as it always has");
	assert.match(profile, /watchdog-evidence\.jsonl/, "a comment names the evidence file record mode writes");
	assert.match(profile, /record-only/, "a comment says the pass log says record-only on every line");
	assert.match(profile, /watchdog-record\//, "a comment names record mode's own stamps folder");
	assert.match(profile, /anything\s+(?:# )?but\s+(?:# )?on\s+(?:# )?or\s+(?:# )?record/, "a comment says any other value on the line records instead");
});

void test("reinstalling as factory update does leaves the Profile's WATCHDOG line and the watchdog evidence file as they were (fac-as77.139.7)", () => {
	const mac = makeMac();

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);

		// This Mac runs its watchdog in record mode and has evidence worth reviewing.
		const mine = readFileSync(mac.profile, "utf8").replace(/^WATCHDOG=on$/m, "WATCHDOG=record");
		assert.match(mine, /^WATCHDOG=record$/m);
		writeFileSync(mac.profile, mine);
		const evidence = join(mac.home, "Library", "Logs", "factory", "watchdog-evidence.jsonl");
		mkdirSync(dirname(evidence), { recursive: true });
		const kept = "{\"when\":\"2026-12-23T00:00:00Z\",\"would\":\"restart\",\"pane\":\"em-repo-fac-99\"}\n";
		writeFileSync(evidence, kept);

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(mac.profile, "utf8"), mine, "a reinstall leaves the Profile, WATCHDOG=record included, as it is");
		assert.equal(readFileSync(evidence, "utf8"), kept, "a reinstall leaves the evidence file as it is");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
