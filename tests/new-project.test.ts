/**
 * The new-project command (fac-amz.4, fac-amz.5, fac-as77.92.4): `factory new <name>` makes
 * the project's folder, its git with a develop branch its Epics land on, a private GitHub repo
 * when connected or a local remote folder on this Mac when not, its Beads database and its
 * registration, then opens a blank Project Manager in herdr; `factory develop` gives an
 * existing project that develop branch and stands its checkout on it; `factory publish`
 * later moves a local project to GitHub and switches its landing.
 * The seam is the installed command, run on a temporary Mac with the Factory installed, so
 * the test reads what the command left on disk and what it asked GitHub and herdr to do.
 * GitHub, herdr and bd are stand-ins at the system's edge; git is the real one. The test
 * misses what a real GitHub repo and a real pi session do, which a live run proves, and what
 * the git hooks do that a real bd init hangs in the project.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, logOf, preparedMac, profileValue, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";

/** The commit identity the Profile names, as setup github writes it: GitHub's private address. */
const identity = "GIT_NAME='Test Newcomer'\nGIT_EMAIL=4242+test-newcomer@users.noreply.github.com\n";

/** The name every test gives its new project. */
const name = "demo-project";

/** The Mac's installed Factory root, where `factory new` and its Manager live. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** The folder a new project gets when the Profile names no projects folder: ~/Projects. */
const folderOf = (mac: Mac, project: string): string => join(mac.home, "Projects", project);

/** A connected Mac with the Factory installed: the GitHub sign-in and the identity a setup github leaves.
 * A copy of the one template home install built for that Profile, not a fresh install per test. */
const connectedMac = (): Mac => installedMac({ profile: squashProfile, profileExtra: identity, ghSignedIn: true });

/** A Mac with the Factory installed that knows the person's identity and has no GitHub sign-in. */
const localMac = (): Mac => {
	const mac = connectedMac();
	rmSync(mac.env.GH_SIGNED_IN!);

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

/** The landing in force for a project, as `factory settings LANDING --here` prints it in its folder. */
const landingHere = (mac: Mac, folder: string): string => {
	const landing = spawnSync(join(factoryRoot(mac), "bin", "factory"), ["settings", "LANDING", "--here"], {
		cwd: folder,
		encoding: "utf8",
		env: mac.env,
	});

	assert.equal(landing.status, 0, landing.stderr || landing.stdout);

	return landing.stdout.trim();
};

/** Read one git fact of a project's repo, as git prints it. */
const git = (folder: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();

/** Commit what a fixture has staged as the test newcomer, the identity the Profile names. */
const commitAsTestNewcomer = (folder: string, message: string): void => {
	execFileSync("git", [
		"-C",
		folder,
		"-c",
		"user.name=Test Newcomer",
		"-c",
		"user.email=4242+test-newcomer@users.noreply.github.com",
		"commit",
		"-qm",
		message,
	]);
};

/** One ref's commit on a bare remote, as git there prints it, or null when it has none. */
const remoteRef = (remote: string, ref: string): string | null => {
	const result = spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "-q", ref], { encoding: "utf8" });

	return result.status === 0 ? result.stdout.trim() : null;
};

/** Run `factory develop` the same way, so a test reads what giving a project its develop left behind. */
const developProject = (mac: Mac, args: Array<string>) =>
	spawnSync(join(factoryRoot(mac), "bin", "factory"), ["develop", ...args], {
		cwd: mac.home,
		encoding: "utf8",
		env: mac.env,
	});

/** The bare repo standing for an older project's origin. */
const remoteOf = (mac: Mac, project: string): string => join(mac.home, "remotes", `${project}.git`);

/** An existing project as an older factory new left it: a repo on main with a bare remote, and an .archon/.env. */
const existingProject = (mac: Mac, project: string, envLines: Array<string> = []) => {
	const folder = folderOf(mac, project);
	const remote = remoteOf(mac, project);

	mkdirSync(join(folder, ".archon"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", folder]);
	writeFileSync(join(folder, "README.md"), `# ${project}\n`);
	execFileSync("git", ["-C", folder, "add", "README.md"]);
	commitAsTestNewcomer(folder, `Start ${project}`);
	execFileSync("git", ["init", "-q", "--bare", remote]);
	execFileSync("git", ["-C", folder, "remote", "add", "origin", remote]);
	execFileSync("git", ["-C", folder, "push", "-q", "-u", "origin", "main"]);
	// install keeps a project's .env out of git through the repo's exclude file, so the
	// checkout stays clean; the fixture does the same.
	writeFileSync(join(folder, ".git", "info", "exclude"), ".archon/.env\n");
	writeFileSync(join(folder, ".archon", ".env"), envLines.map((line) => `${line}\n`).join(""));

	return { folder, remote };
};

/** Mark GitHub connected on a Mac that started local, as the person connecting it later would. */
const connectGitHub = (mac: Mac): void => {
	const signedInFile = mac.env.GH_SIGNED_IN;
	assert.ok(signedInFile, "the stand-in Mac names its signed-in marker file");
	writeFileSync(signedInFile, "");
};

/**
 * GitHub's address as a stand-in at the test's edge: a bare repo on this Mac that git rewrites
 * GitHub's address to, so a push publish runs is a real push that lands somewhere.
 */
const githubStandin = (mac: Mac): string => {
	const standin = join(mac.home, "github-standin", `${name}.git`);
	// This Mac's own environment, whose GIT_CONFIG_GLOBAL is a file in mac.home: the
	// rewrite below lands on this Mac alone and its factory new runs read it back.
	execFileSync("git", ["init", "-q", "--bare", standin], { env: mac.env });
	execFileSync("git", ["config", "--global", `url.${standin}.insteadOf`, `https://github.com/test-newcomer/${name}`], { env: mac.env });

	return standin;
};

/** How many repos of the project's name GitHub was asked to make. */
const reposMade = (mac: Mac): number =>
	logOf(mac.logs.gh).split("\n").filter((call) => call.startsWith(`repo create ${name}`)).length;

/**
 * The project's name on GitHub as the old name of a repo since renamed: asking for it answers
 * with the renamed repo, which is empty. Hands back the bare repo standing for that one.
 */
const renamedRepo = (mac: Mac, visibility: "private" | "public"): string => {
	const renamed = join(mac.home, "github-standin", "renamed-repo");
	execFileSync("git", ["init", "-q", "--bare", `${renamed}.git`], { env: mac.env });
	execFileSync("git", ["config", "--global", `url.${renamed}.git.insteadOf`, "https://github.com/test-newcomer/renamed-repo"], { env: mac.env });
	writeFileSync(`${renamed}.visibility`, `${visibility}\n`);
	writeFileSync(join(mac.home, "github-standin", `${name}.redirect`), "test-newcomer/renamed-repo\n");

	return `${renamed}.git`;
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** The one project factory new made on a connected Mac, which the tests that change nothing on it read, and what the command printed and asked of herdr. */
const connectedProject = once(() => {
	const mac = connectedMac();
	const herdr = herdrStub(mac);
	const result = newProject(mac, [name], herdr);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, folder: folderOf(mac, name), result, herdr };
});

/** A copy of a Mac without GitHub on which factory new made a project. */
const localProject = (): Mac => preparedMac("local-project", (mac) => {
	const result = newProject(mac, [name]);
	assert.equal(result.status, 0, result.stderr || result.stdout);
}, localMac);

/** A copy of a Mac on which factory develop gave an older project its develop, and where that project stands. */
const developedProject = () => {
	const mac = preparedMac("developed-project", (template) => {
		existingProject(template, name);
		const result = developProject(template, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
	}, connectedMac);

	return { mac, folder: folderOf(mac, name), remote: remoteOf(mac, name) };
};

void test("factory new makes the project's folder, starting from a commit that names it, on develop", () => {
	const { folder } = connectedProject();
	assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout stands on develop");
	assert.equal(git(folder, "log", "--reverse", "--format=%s").split("\n")[0], `Start ${name}`, "the first commit is the project's own");
	assert.equal(readFileSync(join(folder, "README.md"), "utf8"), `# ${name}\n`, "the README names the project");
});

void test("factory new makes develop from the project's first commit and pushes it", () => {
	const { mac, folder } = connectedProject();
	const first = git(folder, "rev-list", "--max-parents=0", "HEAD");
	const develop = git(folder, "rev-parse", "origin/develop");
	assert.equal(develop, git(folder, "rev-parse", "main"), "develop starts at main's tip, the project's own first history");
	assert.ok(git(folder, "rev-list", "origin/develop").split("\n").includes(first), "the first commit is in develop");
	assert.equal(remoteRef(join(mac.home, "github-standin", `${name}.git`), "refs/heads/develop"), develop, "origin has develop at that commit");
});

void test("every commit the project starts with carries the Profile's identity, never the Mac's global one", () => {
	const authors = git(connectedProject().folder, "log", "--format=%an <%ae>").split("\n");

	for (const author of authors) {assert.equal(author, "Test Newcomer <4242+test-newcomer@users.noreply.github.com>");}
});

void test("factory new commits under a saved name holding an apostrophe exactly as the Profile saves it", () => {
	const mac = connectedMac();
	appendFileSync(mac.profile, "GIT_NAME='O'\\''Brien'\n");

	onMac(mac, (made) => {
		assert.equal(newProject(made, [name]).status, 0);
		const authors = git(folderOf(made, name), "log", "--format=%an <%ae>").split("\n");

		for (const author of authors) {assert.equal(author, "O'Brien <4242+test-newcomer@users.noreply.github.com>");}
	});
});

void test("the project has a Beads database", () => {
	assert.ok(existsSync(join(connectedProject().folder, ".beads")), "bd init left .beads in the project");
});

void test("the project's repo is created private on GitHub from its folder", () => {
	const calls = logOf(connectedProject().mac.logs.gh).split("\n");
	assert.ok(
		calls.some((call) => call.startsWith(`repo create ${name} --private`) && call.includes("--push")),
		"gh creates the repo private and pushes the first commit",
	);
});

void test("the project is registered in the one list of projects", () => {
	const { mac, folder } = connectedProject();
	const listed = readFileSync(join(mac.home, ".config", "factory", "projects"), "utf8").split("\n");
	assert.ok(listed.includes(folder), "the project's folder is on the list install sets up");
});

void test("the project's settings name a check command, so a Run has one to run", () => {
	const env = readFileSync(join(connectedProject().folder, ".archon", ".env"), "utf8");
	assert.match(env, /^FACTORY_CHECK=/m, "a Run has a check command to run");
});

void test("the project's settings point its Runs at the Factory's own pi folder", () => {
	const env = readFileSync(join(connectedProject().folder, ".archon", ".env"), "utf8");
	assert.match(env, /^PI_CODING_AGENT_DIR=/m, "a Run loads the Factory's own pi folder");
});

void test("a blank Project Manager opens in a herdr workspace in the project's folder", () => {
	const { mac, folder, herdr } = connectedProject();
	const calls = logOf(herdr.log).split("\n");
	const create = calls.indexOf(`workspace create --cwd ${folder} --label ${name} --no-focus`);
	const start = calls.indexOf(`pane run w1-1 ${join(factoryRoot(mac), "project-manager", "start")}`);
	assert.ok(create >= 0, "herdr opens a workspace in the project's folder without taking focus");
	assert.ok(start > create, "the Manager starts in that workspace's pane");
	assert.equal(calls.some((call) => call.startsWith("pane wait-output")), false, "no wait for pi's footer text: the session taking its Notices is the readiness proof, whatever the footer shows");
});

void test("factory new sees its Project Manager open when the session takes its Notices", () => {
	// The stand-in touches the pane's status file as a started session taking its Notices
	// would, and shows no footer text at all: the session, not the pane's text, is the proof
	// the Manager opened (fac-mre8.44).
	assert.match(connectedProject().result.stdout, /Its Project Manager is in herdr/, "the command reports the Manager open");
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

void test("a Project Manager started but not ready in time is named with its pane, never as not opened or to start by hand", () => {
	// The stand-in herdr types the start and answers, but no session ever takes its Notices
	// (the status file is never touched), so the wait runs out: the Manager was started in
	// that pane, and factory new says to look there (fac-as77.179.5).
	onMac(connectedMac(), (mac) => {
		const result = newProject(mac, [name], herdrStub(mac), { HERDR_STATUS_FILE: "", FACTORY_NEW_START_SECONDS: "1" });
		assert.notEqual(result.status, 0, "the command reports that the Manager is not ready");
		assert.match(result.stderr, /was started in pane w1-1, but its session did not take its Notices within 1 seconds; look at that pane/);
		assert.doesNotMatch(result.stderr, /did not open|Start it by hand/);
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
	onMac(localMac(), (mac) => {
		const result = newProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const folder = folderOf(mac, name);
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout stands on develop");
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

void test("factory develop gives an existing project a develop branch cut from origin's main, pushed, and stands its checkout on it", () => {
	onMac(connectedMac(), (mac) => {
		const { folder, remote } = existingProject(mac, name);
		// Origin's main moves past the local main, as another clone landing while this
		// checkout stood still would leave it: the cut must name origin's tip, not the
		// local branch the checkout happens to stand on.
		writeFileSync(join(folder, "origin-main.txt"), "origin only\n");
		execFileSync("git", ["-C", folder, "add", "origin-main.txt"]);
		commitAsTestNewcomer(folder, "origin main work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "main"]);
		const originMainTip = remoteRef(remote, "refs/heads/main");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(remoteRef(remote, "refs/heads/develop"), originMainTip, "develop is cut from origin's main and pushed");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout stands on develop");
	});
});

void test("a local project factory new makes can land on develop: its Profile entry names the repo without protecting develop", () => {
	// bin/land refuses a protected target before moving anything, and refuses a
	// squash landing onto a repo its Profile does not name. A local project lands
	// by squash onto develop, so factory new's entry must name the repo (so the
	// landing reaches it) while protecting no branch (so develop itself may move).
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		const landing = spawnSync(join(factoryRoot(mac), "bin", "landing-branch"), [folder], { encoding: "utf8", env: mac.env });
		assert.equal(landing.status, 0, landing.stderr);
		assert.equal(landing.stdout.trim(), "develop", "the local project's landing branch is develop");
		const protectedForDevelop = spawnSync(join(factoryRoot(mac), "bin", "protected-target"), [name, "develop"], { encoding: "utf8", env: mac.env });
		assert.equal(protectedForDevelop.status, 1, "develop is not protected, so a landing may move it");
		const named = spawnSync(join(factoryRoot(mac), "bin", "protected-target"), ["--named", name], { encoding: "utf8", env: mac.env });
		assert.equal(named.status, 0, "the Profile names the repo, so the squash landing reaches it");
	});
});

void test("bin/landing-branch names develop after factory develop, so em and factory land use it", () => {
	const { mac: developed, folder } = developedProject();

	onMac(developed, (mac) => {
		const result = spawnSync(join(factoryRoot(mac), "bin", "landing-branch"), [folder], { encoding: "utf8", env: mac.env });
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout.trim(), "develop", "the one reader of the landing branch names develop");
	});
});

void test("factory develop refuses a develop branch the Profile protects, in one sentence, making nothing", () => {
	onMac(localMac(), (mac) => {
		const { folder, remote } = existingProject(mac, "myrepo");
		const result = developProject(mac, ["myrepo"]);
		assert.notEqual(result.status, 0, "a protected develop is refused");
		assert.match(result.stderr, /PROTECTED_TARGETS/, "the refusal names the Profile's rule");
		assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence");
		assert.equal(remoteRef(remote, "refs/heads/develop"), null, "no develop is made");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the checkout does not move");
	});
});

void test("factory develop refuses a project naming another landing branch, in one sentence, making nothing", () => {
	onMac(connectedMac(), (mac) => {
		const { folder, remote } = existingProject(mac, name, ["FACTORY_LANDING_BRANCH=owner/poc"]);
		const result = developProject(mac, [name]);
		assert.notEqual(result.status, 0, "a project with another landing branch is refused");
		assert.match(result.stderr, /owner\/poc/, "the refusal names the landing branch the project chose");
		assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence");
		assert.equal(remoteRef(remote, "refs/heads/develop"), null, "no develop is made");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the checkout does not move");
	});
});

void test("factory develop leaves a checkout with uncommitted work where it is, and says why", () => {
	onMac(connectedMac(), (mac) => {
		const { folder, remote } = existingProject(mac, name);
		writeFileSync(join(folder, "README.md"), `# ${name} changed\n`);
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(remoteRef(remote, "refs/heads/develop"), null, "develop is still made and pushed");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "main", "the checkout stays on main while it holds uncommitted work");
		assert.match(`${result.stdout}${result.stderr}`, /uncommitted|untracked/, "the person is told why it did not move");
	});
});

void test("factory develop repairs a project whose origin no longer has develop, instead of trusting its stale record of it", () => {
	const { mac: developed, folder, remote } = developedProject();

	onMac(developed, (mac) => {
		const local = git(folder, "rev-parse", "develop");
		execFileSync("git", ["--git-dir", remote, "update-ref", "-d", "refs/heads/develop"]);
		assert.equal(remoteRef(remote, "refs/heads/develop"), null, "origin no longer has develop, however this checkout still records it");
		execFileSync("git", ["-C", folder, "checkout", "-q", "main"]);
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(remoteRef(remote, "refs/heads/develop"), local, "develop is pushed to origin again");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout stands on develop again");
		assert.match(`${result.stdout}${result.stderr}`, /pushed from the local branch/, "the person is told develop was pushed, not already there");
	});
});

void test("factory develop fast-forwards a local develop behind origin's to origin's tip", () => {
	const { mac: developed, folder, remote } = developedProject();

	onMac(developed, (mac) => {
		// Origin's develop moves past the local branch, as a landing while this checkout
		// stood still would leave it: the command must bring the local branch to it.
		writeFileSync(join(folder, "origin-develop.txt"), "origin only\n");
		execFileSync("git", ["-C", folder, "add", "origin-develop.txt"]);
		commitAsTestNewcomer(folder, "origin develop work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop"]);
		const originTip = remoteRef(remote, "refs/heads/develop");
		assert.ok(originTip, "origin has develop at its new tip");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(git(folder, "rev-parse", "develop"), originTip, "local develop is origin's tip, not the stale commit behind it");
		assert.ok(existsSync(join(folder, "origin-develop.txt")), "the checkout standing on develop shows origin's work");
		assert.match(`${result.stdout}${result.stderr}`, /fast-forwarded to origin/, "the person is told local develop was fast-forwarded");
	});
});

void test("factory develop checks out origin's develop, fast-forwarded, when the checkout stood on main and local develop was behind it", () => {
	const { mac: developed, folder, remote } = developedProject();

	onMac(developed, (mac) => {
		writeFileSync(join(folder, "origin-develop.txt"), "origin only\n");
		execFileSync("git", ["-C", folder, "add", "origin-develop.txt"]);
		commitAsTestNewcomer(folder, "origin develop work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop"]);
		const originTip = remoteRef(remote, "refs/heads/develop");
		assert.ok(originTip, "origin has develop at its new tip");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		execFileSync("git", ["-C", folder, "checkout", "-q", "main"]);
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(git(folder, "rev-parse", "develop"), originTip, "local develop is origin's tip before it is checked out");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout now stands on develop");
		assert.ok(existsSync(join(folder, "origin-develop.txt")), "the checkout shows origin's work, not the stale commit behind it");
		assert.match(`${result.stdout}${result.stderr}`, /fast-forwarded to origin/, "the person is told local develop was fast-forwarded");
	});
});

void test("factory develop leaves a local develop ahead of origin's unpushed, and says plainly that local develop holds commits origin lacks", () => {
	const { mac: developed, folder, remote } = developedProject();

	onMac(developed, (mac) => {
		const originTip = remoteRef(remote, "refs/heads/develop");
		assert.ok(originTip, "origin has develop before the local commit");
		writeFileSync(join(folder, "local-develop.txt"), "local only\n");
		execFileSync("git", ["-C", folder, "add", "local-develop.txt"]);
		commitAsTestNewcomer(folder, "local develop work");
		const localTip = git(folder, "rev-parse", "develop");
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(remoteRef(remote, "refs/heads/develop"), originTip, "origin's develop is unmoved: unlanded local commits never reach it without review, a full check and the queue");
		assert.equal(git(folder, "rev-parse", "develop"), localTip, "local develop keeps its commit, unsent");
		assert.match(`${result.stdout}${result.stderr}`, /holds commits origin lacks/, "the person is told plainly that local develop holds commits origin lacks");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /pushed from the local branch/, "the person is not told an ahead local develop was pushed");
	});
});

void test("factory develop says plainly when local and origin develop have diverged, and moves neither", () => {
	const { mac: developed, folder, remote } = developedProject();

	onMac(developed, (mac) => {
		writeFileSync(join(folder, "origin-develop.txt"), "origin only\n");
		execFileSync("git", ["-C", folder, "add", "origin-develop.txt"]);
		commitAsTestNewcomer(folder, "origin develop work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop"]);
		const originTip = remoteRef(remote, "refs/heads/develop");
		assert.ok(originTip, "origin has develop at its new tip");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		writeFileSync(join(folder, "local-develop.txt"), "local only\n");
		execFileSync("git", ["-C", folder, "add", "local-develop.txt"]);
		commitAsTestNewcomer(folder, "local develop work");
		const localTip = git(folder, "rev-parse", "develop");
		const result = developProject(mac, [name]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(git(folder, "rev-parse", "develop"), localTip, "local develop was not moved onto origin's");
		assert.equal(remoteRef(remote, "refs/heads/develop"), originTip, "origin's develop was not moved onto the local branch's");
		assert.match(`${result.stdout}${result.stderr}`, /diverged/, "the person is told the two have diverged, not that develop simply stands there");
	});
});

void test("publishing a local project moves it to a private GitHub repo and switches it to pull requests", () => {
	onMac(localProject(), (mac) => {
		// The person connects GitHub later, after starting local.
		connectGitHub(mac);
		const standin = githubStandin(mac);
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
		assert.equal(
			remoteRef(standin, "refs/heads/develop"),
			git(folder, "rev-parse", "develop"),
			"develop arrived too, so the published project still lands on it",
		);
		const env = readFileSync(join(folder, ".archon", ".env"), "utf8");
		assert.match(env, /^FACTORY_LANDING=pull-request$/m, "the project now lands by pull request");
	});
});

void test("publishing a project whose settings file holds a hand-written line the shell cannot read still finishes and switches its landing", () => {
	onMac(localProject(), (mac) => {
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const folder = folderOf(mac, name);
		const envPath = join(folder, ".archon", ".env");

		appendFileSync(envPath, "AFTER_LAND=echo it's done\n");
		const published = publishProject(mac, [name]);

		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.match(published.stdout, /private on GitHub at https:\/\/github\.com\/test-newcomer\//, "the command says where the project now is");
		assert.equal(remoteRef(standin, "refs/heads/main"), git(folder, "rev-parse", "main"), "GitHub holds the project's main");
		const env = readFileSync(envPath, "utf8");

		assert.match(env, /^FACTORY_LANDING=pull-request$/m, "the project now lands by pull request");
		assert.ok(env.includes("AFTER_LAND=echo it's done\n"), "the hand-written line stands as it was");
	});
});

void test("publishing a project whose settings file cannot be written refuses in one plain sentence before anything on GitHub is made", () => {
	onMac(localProject(), (mac) => {
		connectGitHub(mac);
		githubStandin(mac);
		const folder = folderOf(mac, name);
		const envPath = join(folder, ".archon", ".env");

		chmodSync(envPath, 0o444);
		const published = publishProject(mac, [name]);

		assert.notEqual(published.status, 0, "the publish refuses");
		assert.match(published.stderr || published.stdout, /could not write/, "the refusal says the settings file could not be written");
		assert.doesNotMatch(published.stderr || published.stdout, /Traceback/, "no traceback");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no GitHub repo was made");
		assert.equal(git(folder, "remote", "get-url", "origin"), join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`), "origin still points at this Mac's remote");
		assert.match(readFileSync(envPath, "utf8"), /^FACTORY_LANDING=squash$/m, "the landing is as it was");
	});
});

void test("publishing a hand-made project with no .archon folder finishes, lands by pull request, and leaves the checkout clean", () => {
	onMac(connectedMac(), (mac) => {
		const folder = folderOf(mac, name);
		mkdirSync(folder, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", folder], { env: mac.env });
		writeFileSync(join(folder, "README.md"), `# ${name}\n`);
		execFileSync("git", ["-C", folder, "add", "README.md"]);
		commitAsTestNewcomer(folder, `Start ${name}`);
		// bd init commits the Beads files, so the hand-made repo carries the newcomer's
		// identity as a person's repo would; the scratch Mac's environment names none.
		execFileSync("git", ["-C", folder, "config", "user.name", "Test Newcomer"]);
		execFileSync("git", ["-C", folder, "config", "user.email", "4242+test-newcomer@users.noreply.github.com"]);
		execFileSync("bd", ["init", "--non-interactive", "--quiet"], { cwd: folder, env: mac.env });
		const exclude = join(folder, ".git", "info", "exclude");
		assert.equal(readFileSync(exclude, "utf8").split("\n").includes(".archon/.env"), false, "the exclude file names no .archon/.env beforehand");
		const main = git(folder, "rev-parse", "main");
		const standin = githubStandin(mac);
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.match(
			`${published.stdout}${published.stderr}`,
			/is now private on GitHub at https:\/\/github\.com\/test-newcomer\/demo-project with pull-request landing\./,
			"the command says the project is private on GitHub with pull-request landing",
		);
		assert.equal(remoteRef(standin, "refs/heads/main"), main, "GitHub's main names the project's main");
		assert.equal(readFileSync(join(folder, ".archon", ".env"), "utf8"), "FACTORY_LANDING=pull-request\n", "publishing writes the landing and nothing else, and asks for no check command");
		assert.equal(landingHere(mac, folder), "pull-request", "the project's landing in force is pull-request, over this Mac's squash");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "main@{upstream}"), "origin/main", "main follows its branch on origin, though the project had no remote to follow before");
		assert.equal(readFileSync(exclude, "utf8").split("\n").filter((line) => line === ".archon/.env").length, 1, "the exclude file now keeps the settings file out of git, once");
		assert.equal(git(folder, "status", "--porcelain"), "", "the checkout is clean after publishing");
	});
});

void test("publishing sends origin's promoted main and develop tips to GitHub, not the local branches behind them, and keeps the local remote folder, naming where it stands", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		const bare = join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`);
		// A promotion landed on origin while this checkout stood on develop, so origin's
		// main and develop both hold a commit neither local branch has: publishing the
		// local branches would put the older history on GitHub and leave the promotion
		// behind on the local remote folder.
		writeFileSync(join(folder, "promoted.txt"), "promoted\n");
		execFileSync("git", ["-C", folder, "add", "promoted.txt"]);
		commitAsTestNewcomer(folder, "promoted work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop"]);
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop:main"]);
		const promoted = remoteRef(bare, "refs/heads/main");
		assert.ok(promoted, "origin's main holds the promotion");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		assert.notEqual(git(folder, "rev-parse", "main"), promoted, "local main is behind origin's promoted main");
		assert.notEqual(git(folder, "rev-parse", "develop"), promoted, "local develop is behind origin's develop");
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(remoteRef(standin, "refs/heads/main"), promoted, "GitHub's main is origin's promoted tip, not the local main behind it");
		assert.equal(remoteRef(standin, "refs/heads/develop"), promoted, "GitHub's develop is origin's tip too, not the local branch behind it");
		assert.equal(existsSync(bare), true, "the local remote folder is kept, never deleted, once the remote moves");
		assert.ok(`${published.stdout}${published.stderr}`.includes(bare), "the person is told where the kept local remote folder stands");
	});
});

void test("publishing keeps the local remote folder and names an Epic branch standing only there, which GitHub lacks", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		const bare = join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`);
		// An Epic branch landed its work on the bare remote, then this checkout moved
		// back: the Epic tip stands only on that remote, ahead of every local branch.
		writeFileSync(join(folder, "epic.txt"), "epic only\n");
		execFileSync("git", ["-C", folder, "add", "epic.txt"]);
		commitAsTestNewcomer(folder, "epic work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "HEAD:refs/heads/epic-work"]);
		const epicTip = remoteRef(bare, "refs/heads/epic-work");
		assert.ok(epicTip, "the bare remote holds the Epic branch");
		execFileSync("git", ["-C", folder, "reset", "-q", "--hard", "HEAD^"]);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(existsSync(bare), true, "the local remote folder is kept, so the Epic tip is not lost with it");
		assert.ok(`${published.stdout}${published.stderr}`.includes(bare), "the person is told where the kept local remote folder stands");
		assert.match(`${published.stdout}${published.stderr}`, /epic-work/, "the person is told the Epic branch GitHub lacks, by name");
		assert.match(`${published.stdout}${published.stderr}`, /GitHub lacks/, "the person is told GitHub lacks that branch");
		assert.doesNotMatch(`${published.stdout}${published.stderr}`, /whose tips stand only there/, "the message ends at the branch names and does not claim a tip stands only on the old remote, which the list never compared against this checkout");
		assert.equal(remoteRef(standin, "refs/heads/epic-work"), null, "GitHub itself does not hold the Epic branch: publish sends main and develop only");
		assert.ok(remoteRef(standin, "refs/heads/main"), "GitHub holds main");
		assert.ok(remoteRef(standin, "refs/heads/develop"), "GitHub holds develop");
	});
});

void test("publishing says GitHub's branches could not be read when listing them fails, and keeps the local remote folder", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		const bare = join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		// git, at the system's edge, answers every call publish makes except the listing of
		// GitHub's branches after the push, which it refuses: the stand-in herdr folder is
		// first on PATH for a publish run, so the git there is the one publish reaches.
		const herdr = herdrStub(mac);
		const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
		stub(
			join(herdr.dir, "git"),
			`for arg in "$@"; do
	if [ "$arg" = "ls-remote" ]; then echo "stand-in git refuses ls-remote" >&2; exit 1; fi
done
exec ${realGit} "$@"`,
		);
		const published = publishProject(mac, [name], herdr);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(existsSync(folder), true, "the project folder stands");
		assert.equal(existsSync(bare), true, "the local remote folder is kept");
		assert.ok(`${published.stdout}${published.stderr}`.includes(bare), "the person is told where the kept local remote folder stands");
		assert.match(`${published.stdout}${published.stderr}`, /GitHub's branches could not be read/, "the person is told GitHub's branches could not be read, instead of the missing branches being named or left unmentioned");
		assert.ok(remoteRef(standin, "refs/heads/main"), "GitHub holds main");
		assert.ok(remoteRef(standin, "refs/heads/develop"), "GitHub holds develop");
	});
});

void test("publishing refuses when local and origin main have diverged, keeping the local remote folder and sending nothing", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		const bare = join(mac.home, ".local", "share", "factory", "remotes", `${name}.git`);
		writeFileSync(join(folder, "promoted.txt"), "promoted\n");
		execFileSync("git", ["-C", folder, "add", "promoted.txt"]);
		commitAsTestNewcomer(folder, "promoted work");
		execFileSync("git", ["-C", folder, "push", "-q", "origin", "develop:main"]);
		assert.ok(remoteRef(bare, "refs/heads/main"), "origin's main moved first");
		execFileSync("git", ["-C", folder, "checkout", "-q", "main"]);
		writeFileSync(join(folder, "local-main.txt"), "local only\n");
		execFileSync("git", ["-C", folder, "add", "local-main.txt"]);
		commitAsTestNewcomer(folder, "local main work");
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops when local and origin main have diverged");
		assert.match(result.stderr, /diverged/, "the person is told the branches have diverged");
		assert.equal(existsSync(bare), true, "the local remote folder stands, still holding origin's tip");
		assert.equal(git(folder, "remote", "get-url", "origin"), bare, "origin still points at the local remote folder");
		assert.equal(remoteRef(standin, "refs/heads/main"), null, "nothing was pushed to GitHub");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no GitHub repo was made");
	});
});

void test("a project with no main is published on the landing branch it names, and otherwise refused with both ways forward", () => {
	onMac(localProject(), (mac) => {
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const folder = folderOf(mac, name);
		// A repo made by hand: one branch called master, and no remote.
		git(folder, "remote", "remove", "origin");
		git(folder, "checkout", "-q", "-B", "master", "main");
		git(folder, "branch", "-D", "main", "develop");
		const settings = join(folder, ".archon", ".env");
		const before = readFileSync(settings, "utf8");
		const refused = publishProject(mac, [name]);
		assert.notEqual(refused.status, 0);
		assert.match(refused.stderr, /has no main branch and is on master[\s\S]*git branch -m master main[\s\S]*FACTORY_LANDING_BRANCH/);
		assert.deepEqual([logOf(mac.logs.gh).includes("repo create"), git(folder, "remote"), readFileSync(settings, "utf8")], [false, "", before], "nothing was made or changed");

		writeFileSync(settings, `${before}FACTORY_LANDING_BRANCH=master\n`);
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(remoteRef(standin, "refs/heads/master"), git(folder, "rev-parse", "master"));
	});
});

void test("publishing without GitHub connected is refused before anything moves", () => {
	onMac(localProject(), (mac) => {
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
		// A real project made while connected points at the stand-in GitHub remote;
		// the test moves it to GitHub's own address by hand.
		execFileSync("git", ["-C", folderOf(mac, name), "remote", "set-url", "origin", `https://github.com/test-newcomer/${name}.git`]);
		const before = logOf(mac.logs.gh);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops on a project already on GitHub");
		assert.match(result.stderr, /already on GitHub/, "the person is told it is already there");
		assert.equal(logOf(mac.logs.gh).includes("repo create", before.length), false, "no new repo is created");
	});
});

void test("publishing stopped by a refused develop push leaves origin and landing as they were, and running it again finishes", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		// GitHub, as the stand-in git at the edge, refuses the push of develop while the
		// marker file stands, and accepts it once the file is gone.
		const herdr = herdrStub(mac);
		const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
		const refuseDevelop = join(mac.home, "refuse-develop-push");
		stub(
			join(herdr.dir, "git"),
			`for arg in "$@"; do
	if [ "$arg" = "develop" ] && [ -f "${refuseDevelop}" ]; then echo "stand-in git refuses to push develop" >&2; exit 1; fi
done
exec ${realGit} "$@"`,
		);
		writeFileSync(refuseDevelop, "");
		const beforeOrigin = git(folder, "remote", "get-url", "origin");
		const beforeLanding = landingHere(mac, folder);
		const mainTip = git(folder, "rev-parse", "main");
		const developTip = git(folder, "rev-parse", "develop");
		const failed = publishProject(mac, [name], herdr);
		assert.notEqual(failed.status, 0, "the command stops when GitHub refuses the push of develop");
		assert.match(failed.stderr, /could not push develop to GitHub/, "the person is told the push of develop failed");
		assert.equal(git(folder, "remote", "get-url", "origin"), beforeOrigin, "origin is what it was before the stopped publish");
		assert.equal(landingHere(mac, folder), beforeLanding, "the landing in force is what it was before the stopped publish");
		assert.equal(reposMade(mac), 1, "the stopped publish made the one GitHub repo");

		rmSync(refuseDevelop);
		const published = publishProject(mac, [name], herdr);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(reposMade(mac), 1, "running publish again makes no second repo");
		assert.equal(remoteRef(standin, "refs/heads/main"), mainTip, "GitHub's main names the project's main");
		assert.equal(remoteRef(standin, "refs/heads/develop"), developTip, "GitHub's develop names the project's develop");
		assert.equal(git(folder, "remote", "get-url", "origin"), `https://github.com/test-newcomer/${name}`, "origin is now GitHub's address");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "main@{upstream}"), "origin/main", "main follows its branch on origin");
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "develop@{upstream}"), "origin/develop", "develop follows its branch on origin");
		assert.equal(landingHere(mac, folder), "pull-request", "the landing in force is now pull-request");
	});
});

void test("publishing stops before making or changing anything when GitHub does not say whether it holds the repo", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const herdr = herdrStub(mac);
		const standinGh = execFileSync("which", ["gh"], { encoding: "utf8", env: mac.env }).trim();
		stub(
			join(herdr.dir, "gh"),
			`if [ "$1 $2" = "repo view" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi
exec ${standinGh} "$@"`,
		);
		const beforeOrigin = git(folder, "remote", "get-url", "origin");
		const beforeLanding = landingHere(mac, folder);
		const result = publishProject(mac, [name], herdr);
		assert.notEqual(result.status, 0, "the command stops when the repo cannot be read");
		assert.match(result.stderr, /could not read whether GitHub holds demo-project, so nothing was published: error connecting to api\.github\.com/, "the person is told what could not be read, and why");
		assert.equal(reposMade(mac), 0, "no repo is made");
		assert.equal(git(folder, "remote", "get-url", "origin"), beforeOrigin, "origin stays what it was");
		assert.equal(landingHere(mac, folder), beforeLanding, "the landing in force stays what it was");
	});
});

void test("publishing refuses a public GitHub repo of the project's name before anything is pushed or changed", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		// GitHub already holds a repo of this name, and it is public: the stand-in's
		// visibility file is the one repo create would have written for it.
		writeFileSync(join(mac.home, "github-standin", `${name}.visibility`), "public\n");
		const beforeOrigin = git(folder, "remote", "get-url", "origin");
		const beforeLanding = landingHere(mac, folder);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops on a public repo of the project's name");
		assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence");
		assert.ok(result.stderr.includes(name) && result.stderr.includes(`https://github.com/test-newcomer/${name}`), "the refusal names the repo");
		assert.match(result.stderr, /public/, "the refusal names the reason: the repo is public");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no repo is made");
		assert.equal(remoteRef(standin, "refs/heads/main"), null, "nothing is pushed: GitHub has no main");
		assert.equal(remoteRef(standin, "refs/heads/develop"), null, "nothing is pushed: GitHub has no develop");
		assert.equal(git(folder, "remote", "get-url", "origin"), beforeOrigin, "origin stays what it was");
		assert.equal(landingHere(mac, folder), beforeLanding, "the landing in force stays what it was");
	});
});

void test("publishing refuses a private GitHub repo holding a branch at a commit the project lacks, before anything is pushed or changed", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		writeFileSync(join(mac.home, "github-standin", `${name}.visibility`), "private\n");
		// Another repo's work stands on GitHub's main: a commit this project has never held.
		const foreign = join(mac.home, "foreign-repo");
		mkdirSync(foreign, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", foreign], { env: mac.env });
		writeFileSync(join(foreign, "README.md"), "not this project\n");
		execFileSync("git", ["-C", foreign, "add", "README.md"]);
		commitAsTestNewcomer(foreign, "foreign work");
		execFileSync("git", ["-C", foreign, "push", "-q", standin, "HEAD:refs/heads/main"]);
		const foreignTip = remoteRef(standin, "refs/heads/main");
		assert.ok(foreignTip, "GitHub's main holds the foreign commit");
		const beforeOrigin = git(folder, "remote", "get-url", "origin");
		const beforeLanding = landingHere(mac, folder);
		const result = publishProject(mac, [name]);
		assert.notEqual(result.status, 0, "the command stops on a repo holding a commit the project lacks");
		assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence");
		assert.ok(result.stderr.includes(name) && result.stderr.includes(`https://github.com/test-newcomer/${name}`), "the refusal names the repo");
		assert.match(result.stderr, /commit this project does not have/, "the refusal names the reason: a branch stands at a commit the project lacks");
		assert.equal(logOf(mac.logs.gh).includes("repo create"), false, "no repo is made");
		assert.equal(remoteRef(standin, "refs/heads/main"), foreignTip, "nothing is pushed: GitHub's main is unmoved");
		assert.equal(remoteRef(standin, "refs/heads/develop"), null, "nothing is pushed: GitHub has no develop");
		assert.equal(git(folder, "remote", "get-url", "origin"), beforeOrigin, "origin stays what it was");
		assert.equal(landingHere(mac, folder), beforeLanding, "the landing in force stays what it was");
	});
});

void test("publishing goes on to make its own repo when the project's old GitHub name now answers with a renamed private repo, and leaves that repo alone", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const renamedStandin = renamedRepo(mac, "private");
		const mainTip = git(folder, "rev-parse", "main");
		const developTip = git(folder, "rev-parse", "develop");
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(reposMade(mac), 1, "publishing makes its own repo under the project's name");
		assert.equal(remoteRef(standin, "refs/heads/main"), mainTip, "the project's main arrived in its own repo");
		assert.equal(remoteRef(standin, "refs/heads/develop"), developTip, "the project's develop arrived in its own repo");
		assert.equal(remoteRef(renamedStandin, "refs/heads/main"), null, "nothing was pushed into the renamed repo");
		assert.equal(remoteRef(renamedStandin, "refs/heads/develop"), null, "nothing was pushed into the renamed repo");
		assert.equal(git(folder, "remote", "get-url", "origin"), `https://github.com/test-newcomer/${name}`, "origin is the project's own repo");
		assert.equal(landingHere(mac, folder), "pull-request", "the landing in force is pull-request");
	});
});

void test("publishing is not refused when the project's old GitHub name now answers with a renamed public repo", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		const renamedStandin = renamedRepo(mac, "public");
		const mainTip = git(folder, "rev-parse", "main");
		const developTip = git(folder, "rev-parse", "develop");
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(reposMade(mac), 1, "publishing makes its own repo under the project's name");
		assert.equal(remoteRef(standin, "refs/heads/main"), mainTip, "the project's main arrived in its own repo");
		assert.equal(remoteRef(standin, "refs/heads/develop"), developTip, "the project's develop arrived in its own repo");
		assert.equal(remoteRef(renamedStandin, "refs/heads/main"), null, "nothing was pushed into the renamed public repo");
		assert.equal(git(folder, "remote", "get-url", "origin"), `https://github.com/test-newcomer/${name}`, "origin is the project's own repo");
	});
});

void test("publishing goes on to make its own repo when the project's GitHub repo was transferred to another owner under the same name", () => {
	onMac(localProject(), (mac) => {
		const folder = folderOf(mac, name);
		connectGitHub(mac);
		const standin = githubStandin(mac);
		// A repo once called test-newcomer/demo-project now stands under another owner
		// with the same name: asking for the old owner/name answers with that repo,
		// which is not a repo of this project's name for this owner.
		writeFileSync(join(mac.home, "github-standin", `${name}.redirect`), "other-owner/demo-project\n");
		const mainTip = git(folder, "rev-parse", "main");
		const developTip = git(folder, "rev-parse", "develop");
		const published = publishProject(mac, [name]);
		assert.equal(published.status, 0, published.stderr || published.stdout);
		assert.equal(reposMade(mac), 1, "publishing makes its own repo under the project's name");
		assert.equal(remoteRef(standin, "refs/heads/main"), mainTip, "the project's main arrived in its own repo");
		assert.equal(remoteRef(standin, "refs/heads/develop"), developTip, "the project's develop arrived in its own repo");
		assert.equal(git(folder, "remote", "get-url", "origin"), `https://github.com/test-newcomer/${name}`, "origin is the project's own repo");
	});
});

void test("a local remote already taken is refused, and nothing is made or sent to GitHub", () => {
	onMac(localMac(), (mac) => {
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
	onMac(installedMac({ profile: squashProfile }), (mac) => {
		// No identity anywhere: the Profile names none, the test Mac carries none of the
		// shell's, and git's hostname auto-detection is switched off, so the first commit
		// has no identity to carry however the Mac's hostname resolves (fac-amz.5).
		const noIdentity: NodeJS.ProcessEnv = {
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: "user.useConfigOnly",
			GIT_CONFIG_VALUE_0: "true",
		};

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
