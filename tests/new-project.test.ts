/**
 * The new-project command (fac-amz.4, fac-amz.5): `factory new <name>` makes the project's
 * folder, its git, a private GitHub repo when connected or a local remote folder on this Mac
 * when not, its Beads database and its registration, then opens a blank Project Manager in
 * herdr; `factory publish` later moves a local project to GitHub and switches its landing.
 * The seam is the installed command, run on a temporary Mac with the Factory installed, so
 * the test reads what the command left on disk and what it asked GitHub and herdr to do.
 * GitHub and herdr are stand-ins at the system's edge; git and bd are the real ones. The test
 * misses what a real GitHub repo and a real pi session do, which a live run proves.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileValue, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The commit identity the Profile names, as setup github writes it: GitHub's private address. */
const identity = "GIT_NAME='Test Newcomer'\nGIT_EMAIL=4242+test-newcomer@users.noreply.github.com\n";

/** The name every test gives its new project. */
const name = "demo-project";

/** The Mac's installed Factory root, where `factory new` and its Manager live. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** The folder a new project gets when the Profile names no projects folder: ~/Projects. */
const folderOf = (mac: Mac, project: string): string => join(mac.home, "Projects", project);

/** A connected Mac with the Factory installed: the GitHub sign-in and the identity a setup github leaves. */
const connectedMac = (): Mac => {
	const mac = makeMac({ profile: squashProfile, profileExtra: identity, ghSignedIn: true });
	const installed = mac.install();
	assert.equal(installed.status, 0, installed.stderr || installed.stdout);

	return mac;
};

/** herdr, as far as `factory new` can tell: it logs each call, answers a workspace create with a pane, and
 * on `pane run` touches HERDR_STATUS_FILE, as a started Manager's session taking its Notices would, or
 * refuses as HERDR_RUN_EXIT says. */
type HerdrStub = { dir: string; log: string };

const herdrStub = (mac: Mac, createExitCode = 0): HerdrStub => {
	const dir = join(mac.home, "herdr-stub");
	const log = join(mac.home, "herdr.log");
	stub(
		join(dir, "herdr"),
		`printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"workspace create")
		[ "${createExitCode}" = 0 ] || exit ${createExitCode}
		printf '{"result":{"root_pane":{"pane_id":"w1-1"}}}\\n'
		;;
	"pane run")
		[ "\${HERDR_RUN_EXIT:-0}" = 0 ] || { echo "no pane to run in" >&2; exit 1; }
		if [ -n "$HERDR_STATUS_FILE" ]; then mkdir -p "$(dirname "$HERDR_STATUS_FILE")"; touch "$HERDR_STATUS_FILE"; fi
		;;
esac
exit 0`,
	);

	return { dir, log };
};

/** Run `factory new` with the Mac's environment, a herdr stand-in first on PATH, and the log it writes.
 * `envExtra` changes that environment for one call: a key with value undefined is removed,
 * so a test takes away the shell's commit identity the way a Mac with none is missing it. */
const newProject = (mac: Mac, args: Array<string>, herdr = herdrStub(mac), envExtra: NodeJS.ProcessEnv = {}) => {
	// The status file a started Manager's session refreshes when it takes its pane's Notices:
	// the stand-in's pane run touches it. These tests give projects short names, so the pane
	// is pm-<project>, the name bin/pm-pane prints for them.
	const env: NodeJS.ProcessEnv = {
		...mac.env,
		PATH: `${herdr.dir}:${mac.env.PATH}`,
		HERDR_LOG: herdr.log,
		HERDR_STATUS_FILE: join(factoryRoot(mac), "notices", `pm-${args[0]}.status`),
	};

	for (const [key, value] of Object.entries(envExtra)) {
		if (value === undefined) {delete env[key];} else {env[key] = value;}
	}

	return spawnSync(join(factoryRoot(mac), "bin", "factory"), ["new", ...args], {
		cwd: mac.home,
		encoding: "utf8",
		env,
	});
};

/** Run `factory publish` the same way, so a test reads what moving to GitHub left behind. */
const publishProject = (mac: Mac, args: Array<string>, herdr = herdrStub(mac)) =>
	spawnSync(join(factoryRoot(mac), "bin", "factory"), ["publish", ...args], {
		cwd: mac.home,
		encoding: "utf8",
		env: { ...mac.env, PATH: `${herdr.dir}:${mac.env.PATH}`, HERDR_LOG: herdr.log },
	});

/** Read one git fact of a project's repo, as git prints it. */
const git = (folder: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

void test("factory new makes the project's folder on main, starting from a commit that names it", () => {
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const folder = folderOf(mac, name);
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the project's branch is main");
		assert.equal(git(folder, "log", "--reverse", "--format=%s").split("\n")[0], `Start ${name}`, "the first commit is the project's own");
		assert.equal(readFileSync(join(folder, "README.md"), "utf8"), `# ${name}\n`, "the README names the project");
	});
});

void test("every commit the project starts with carries the Profile's identity, never the Mac's global one", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		const authors = git(folderOf(mac, name), "log", "--format=%an <%ae>").split("\n");

		for (const author of authors) {assert.equal(author, "Test Newcomer <4242+test-newcomer@users.noreply.github.com>");}
	});
});

void test("the project has a Beads database", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		assert.ok(existsSync(join(folderOf(mac, name), ".beads")), "bd init left .beads in the project");
	});
});

void test("the project's repo is created private on GitHub from its folder", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		const calls = logOf(mac.logs.gh).split("\n");
		assert.ok(
			calls.some((call) => call.startsWith(`repo create ${name} --private`) && call.includes("--push")),
			"gh creates the repo private and pushes the first commit",
		);
	});
});

void test("the project is registered in the one list of projects", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		const listed = readFileSync(join(mac.home, ".config", "factory", "projects"), "utf8").split("\n");
		assert.ok(listed.includes(folderOf(mac, name)), "the project's folder is on the list install sets up");
	});
});

void test("the project's settings name a check command, so a Run has one to run", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		const env = readFileSync(join(folderOf(mac, name), ".archon", ".env"), "utf8");
		assert.match(env, /^FACTORY_CHECK=/m, "a Run has a check command to run");
	});
});

void test("the project's settings point its Runs at the Factory's own pi folder", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		const env = readFileSync(join(folderOf(mac, name), ".archon", ".env"), "utf8");
		assert.match(env, /^PI_CODING_AGENT_DIR=/m, "a Run loads the Factory's own pi folder");
	});
});

void test("a blank Project Manager opens in a herdr workspace in the project's folder", () => {
	onMac(connectedMac(), (mac) => {
		const herdr = herdrStub(mac);
		assert.equal(newProject(mac, [name], herdr).status, 0);
		const calls = logOf(herdr.log).split("\n");
		const create = calls.indexOf(`workspace create --cwd ${folderOf(mac, name)} --label ${name} --no-focus`);
		const start = calls.indexOf(`pane run w1-1 ${join(factoryRoot(mac), "project-manager", "start")}`);
		assert.ok(create >= 0, "herdr opens a workspace in the project's folder without taking focus");
		assert.ok(start > create, "the Manager starts in that workspace's pane");
		assert.equal(calls.some((call) => call.startsWith("pane wait-output")), false, "no wait for pi's footer text: the session taking its Notices is the readiness proof, whatever the footer shows");
	});
});

void test("factory new sees its Project Manager open when the session takes its Notices", () => {
	// The stand-in touches the pane's status file as a started session taking its Notices
	// would, and shows no footer text at all: the session, not the pane's text, is the proof
	// the Manager opened (fac-mre8.44).
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /Its Project Manager is in herdr/, "the command reports the Manager open");
	});
});

void test("a pane that refuses the Manager start fails factory new with the start command named", () => {
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, [name], herdrStub(mac), { HERDR_RUN_EXIT: "1" });
		assert.notEqual(result.status, 0, "the command reports that the Manager did not open");
		assert.match(result.stderr, /factory: the project is made, but its Project Manager did not open:/, "the failure is today's sentence");
		assert.ok(result.stderr.includes(`Start it by hand: cd ${folderOf(mac, name)} && ${join(factoryRoot(mac), "project-manager", "start")}`), "the person is told how to start the Manager by hand");
		assert.ok(existsSync(join(folderOf(mac, name), ".beads")), "the project itself is made");
	});
});

void test("factory new inside a Run refuses the person's default herdr server before making anything", () => {
	// A Run's agent running factory new would open its Manager's space in the person's own
	// herdr server, and the guard in project-manager/start never reaches it: a new pane takes
	// its environment from the herdr server, not the caller, so the Run's WORKFLOW_ID never
	// reaches the start inside the pane (fac-as77.90.1). The guard sits in factory new itself,
	// before any herdr call and before anything is made.
	for (const runEnv of [{ WORKFLOW_ID: "wf-1" }, { ARTIFACTS_DIR: "/tmp/run-artifacts" }]) {
		onMac(connectedMac(), (mac) => {
			const herdr = herdrStub(mac);
			const result = newProject(mac, [name], herdr, runEnv);

			assert.notEqual(result.status, 0, `factory new exits nonzero for ${JSON.stringify(runEnv)}`);
			assert.match(result.stderr, /refused inside a Run/, `one plain sentence names the reason for ${JSON.stringify(runEnv)}`);
			assert.equal(logOf(herdr.log), "", `herdr is never called for ${JSON.stringify(runEnv)}`);
			assert.equal(logOf(mac.logs.gh).includes("repo create"), false, `no repo is created for ${JSON.stringify(runEnv)}`);
			assert.equal(existsSync(folderOf(mac, name)), false, `nothing is made for ${JSON.stringify(runEnv)}`);
		});
	}
});

void test("factory new inside a Run works as before against a named herdr session", () => {
	// HERDR_SOCKET_PATH naming a named session's socket is not the default server, so
	// the same Run environment works as before (fac-as77.90.1).
	onMac(connectedMac(), (mac) => {
		const herdr = herdrStub(mac);

		const result = newProject(mac, [name], herdr, {
			WORKFLOW_ID: "wf-1",
			HERDR_SOCKET_PATH: join(mac.home, ".config", "herdr", "sessions", "scratch-check", "herdr.sock"),
		});

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(logOf(herdr.log).includes(`workspace create --cwd ${folderOf(mac, name)}`), "the named session opens the Manager's space as before");
	});
});

void test("a name already taken is refused, and nothing is made or sent to GitHub", () => {
	onMac(connectedMac(), (mac) => {
		mkdirSync(folderOf(mac, name), { recursive: true });
		const herdr = herdrStub(mac);
		const result = newProject(mac, [name], herdr);
		assert.notEqual(result.status, 0, "the command stops on a folder that exists");
		assert.match(result.stderr, /already exists/, "the person is told the folder is taken");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no repo is created");
		assert.equal(logOf(herdr.log), "", "no Manager is opened");
	});
});

void test("without GitHub the project starts on a local remote with squash landing and no GitHub call", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity }), (mac) => {
		assert.equal(mac.install().status, 0);
		const result = newProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const folder = folderOf(mac, name);
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the project's branch is main");
		assert.equal(git(folder, "remote", "get-url", "origin"), join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`), "origin is the Mac's remote folder");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`)), "the bare remote exists on the Mac");
		const env = readFileSync(join(folder, ".archon", ".env"), "utf8");
		assert.match(env, /^FACTORY_LANDING=squash$/m, "the project lands by squash until it is published");
		assert.ok(
			profileValue(mac.home, mac.profile, "PROTECTED_TARGETS").split(/\s+/).includes(name),
			"the Profile names the project, so the squash landing reaches the Mac's remote",
		);
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no GitHub repo is created");
	});
});

void test("publishing a local project moves it to a private GitHub repo and switches it to pull requests", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity }), (mac) => {
		assert.equal(mac.install().status, 0);
		assert.equal(newProject(mac, [name]).status, 0);
		// The person connects GitHub later, after starting local.
		const signedInFile = mac.env.GH_SIGNED_IN;
		assert.ok(signedInFile, "the stand-in Mac names its signed-in marker file");
		writeFileSync(signedInFile, "");
		// GitHub's address is a stand-in at the test's edge: git rewrites it to a bare
		// repo on this Mac, so the push publish runs is a real push that lands somewhere.
		const standin = join(mac.home, "github-standin", `${name}.git`);
		const homeEnv = { ...process.env, HOME: mac.home };
		execFileSync("git", ["init", "-q", "--bare", standin], { env: homeEnv });
		execFileSync("git", ["config", "--global", `url.${standin}.insteadOf`, `https://github.com/test-newcomer/${name}`], { env: homeEnv });
		const folder = folderOf(mac, name);
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		const calls = logOf(mac.logs.gh).split("\n");
		assert.ok(
			calls.some((call) => call.startsWith(`repo create ${name} --private`)),
			"gh creates the repo private",
		);
		assert.equal(git(folder, "remote", "get-url", "origin"), `https://github.com/test-newcomer/${name}`, "origin now points at the GitHub repo");
		const arrived = execFileSync("git", ["--git-dir", standin, "log", "--format=%s", "main"], { encoding: "utf8" });
		assert.match(arrived, new RegExp(`^Start ${name}$`, "m"), "the project's first commit arrived on GitHub");
		assert.match(arrived, /beads/i, "the project's Beads commit arrived with it");
		const env = readFileSync(join(folder, ".archon", ".env"), "utf8");
		assert.match(env, /^FACTORY_LANDING=pull-request$/m, "the project now lands by pull request");
	});
});

void test("publishing without GitHub connected is refused before anything moves", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity }), (mac) => {
		assert.equal(mac.install().status, 0);
		assert.equal(newProject(mac, [name]).status, 0);
		const folder = folderOf(mac, name);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops when GitHub is not connected");
		assert.match(result.stderr, /GitHub is not connected/, "the person is told to connect GitHub first");
		assert.equal(git(folder, "remote", "get-url", "origin"), join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`), "origin still points at the Mac");
	});
});

void test("publishing a project already on GitHub is refused with nothing sent", () => {
	onMac(connectedMac(), (mac) => {
		assert.equal(newProject(mac, [name]).status, 0);
		// A real project made while connected points at GitHub; the stand-in gh only
		// logs the create, so the test points the remote there by hand.
		execFileSync("git", ["-C", folderOf(mac, name), "remote", "add", "origin", `https://github.com/test-newcomer/${name}.git`]);
		const before = logOf(mac.logs.gh);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops on a project already on GitHub");
		assert.match(result.stderr, /already on GitHub/, "the person is told it is already there");
		assert.equal(logOf(mac.logs.gh).includes("repo create", before.length), false, "no new repo is created");
	});
});

void test("a local remote already taken is refused, and nothing is made or sent to GitHub", () => {
	onMac(makeMac({ profile: squashProfile, profileExtra: identity }), (mac) => {
		assert.equal(mac.install().status, 0);
		mkdirSync(join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`), { recursive: true });
		const herdr = herdrStub(mac);
		const result = newProject(mac, [name], herdr);
		assert.notEqual(result.status, 0, "the command stops on a remote folder that exists");
		assert.match(result.stderr, /already exists/, "the person is told the remote is taken");
		assert.equal(existsSync(folderOf(mac, name)), false, "no folder is made");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no repo is created");
		assert.equal(logOf(herdr.log), "", "no Manager is opened");
	});
});

void test("a name that is not a repo name is refused before anything is made", () => {
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, ["not/a/name"]);
		assert.notEqual(result.status, 0, "the command stops on a name with a slash");
		assert.match(result.stderr, /letters, digits/, "the person is told what a name may hold");
		assert.equal(existsSync(join(mac.home, "Projects")), false, "no projects folder is made");
	});
});

void test("a herdr failure leaves the project made and says how to open its Manager by hand", () => {
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, [name], herdrStub(mac, 1));
		assert.notEqual(result.status, 0, "the command reports that the Manager did not open");
		assert.match(result.stderr, /project-manager\/start/, "the person is told how to start the Manager by hand");
		assert.ok(existsSync(join(folderOf(mac, name), ".beads")), "the project itself is made");
	});
});

void test("a local start with no identity anywhere removes the half-made project instead of leaving it", () => {
	onMac(makeMac({ profile: squashProfile }), (mac) => {
		assert.equal(mac.install().status, 0);

		// No identity anywhere: the Profile names none, the shell's own exports are taken
		// away, and git's hostname auto-detection is switched off, so the first commit
		// has no identity to carry however the Mac's hostname resolves (fac-amz.5).
		const noIdentity: NodeJS.ProcessEnv = {
			XDG_CONFIG_HOME: join(mac.home, ".config"),
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: "user.useConfigOnly",
			GIT_CONFIG_VALUE_0: "true",
		};

		for (const key of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) {noIdentity[key] = undefined;}

		const herdr = herdrStub(mac);
		const result = newProject(mac, [name], herdr, noIdentity);
		assert.notEqual(result.status, 0, "the command stops when no identity can sign the first commit");
		assert.match(result.stderr, /could not make the first commit/, "the person is told the first commit failed");
		assert.equal(existsSync(folderOf(mac, name)), false, "the half-made folder is removed");
		assert.equal(
			existsSync(join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`)),
			false,
			"the bare remote is removed",
		);
		assert.equal(logOf(herdr.log), "", "no Manager is opened");
		const again = newProject(mac, [name], herdrStub(mac), noIdentity);
		assert.doesNotMatch(again.stderr, /already exists/, "a retry does not meet the half-made folder");
	});
});
