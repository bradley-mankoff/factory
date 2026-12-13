/**
 * The board starts at login and knows every Factory project (fac-qpv.7.3). The seam is
 * installation: scripts/install.sh runs on a temporary Mac with stand-ins at the edges
 * (beads-ui, launchd, herdr and the rest of the outside world), and the test reads back the
 * launchd job install wrote, runs that job the way launchd would, and reads what the board
 * was asked for in its stand-in's log. Nothing here looks inside install.sh or bin/board.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, shippedProfile, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

type Job = {
	Label: string;
	RunAtLoad: boolean;
	ProgramArguments: Array<string>;
	EnvironmentVariables: Record<string, string>;
};

const jobPath = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents", "factory.bdui.plist");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the launchd job before the test reads its program and PATH. */
function isJob(value: unknown): value is Job {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("Label" in value) || !("RunAtLoad" in value) || !("ProgramArguments" in value) || !("EnvironmentVariables" in value)) {
		return false;
	}

	if (typeof value.Label !== "string" || typeof value.RunAtLoad !== "boolean") {
		return false;
	}

	if (!Array.isArray(value.ProgramArguments)) {
		return false;
	}

	if (!value.ProgramArguments.every(isString)) {
		return false;
	}

	const env: unknown = value.EnvironmentVariables;

	if (typeof env !== "object" || env === null || Array.isArray(env)) {
		return false;
	}

	return Object.values(env).every(isString);
}

/** The launchd job as launchd reads it. */
const jobAt = (mac: Mac): Job => {
	const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", jobPath(mac)], { encoding: "utf8" }));

	if (!isJob(parsed)) {
		throw new Error("plutil did not print the board job");
	}

	return parsed;
};

/** Runs the job's program the way launchd would: this Mac's HOME and the PATH in the plist. */
const runJob = (mac: Mac): void => {
	const job = jobAt(mac);
	const [program, ...args] = job.ProgramArguments;
	const run = spawnSync(program, args, { encoding: "utf8", env: { ...mac.env, PATH: job.EnvironmentVariables.PATH } });
	assert.equal(run.status, 0, run.stderr || run.stdout);
};

/** One start the board was asked for: the folder it ran in and its arguments. */
type Start = { folder: string; args: Array<string> };

/** Every start the board was asked for, read from its stand-in's log. */
const starts = (mac: Mac): Array<Start> =>
	logOf(mac.logs.bdui)
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [folder, args = ""] = line.split("\t");

			return { folder, args: args.split(" ") };
		});

const portOf = (start: Start): string => start.args[start.args.indexOf("--port") + 1];

/** Runs the job the way launchd would, and answers the starts it made. */
const runJobStarts = (mac: Mac): Array<Start> => {
	const before = starts(mac).length;
	runJob(mac);

	return starts(mac).slice(before);
};

/** The folder the board's server boots in: beads-ui starts its server in the folder of the
first start that finds it down and only registers later starts, so the job's first start is
the boot. */
const bootFolder = (jobStarts: Array<Start>): string | undefined => jobStarts.at(0)?.folder;

/** The folder the job's last start runs in, which leaves the board up. */
const boardFolder = (jobStarts: Array<Start>): string | undefined => jobStarts.at(-1)?.folder;

/** The folders the job started the board in, each once. */
const foldersOf = (jobStarts: Array<Start>): Array<string> => [...new Set(jobStarts.map((start) => start.folder))];

/** The projects the board knows, as beads-ui keeps them: one line per workspace. */
const workspaces = (mac: Mac): Array<string> => logOf(mac.logs.registered).split("\n").filter(Boolean).sort();

/** The jobs install loaded or booted out: what tells a second install from the first. */
const boots = (mac: Mac): Array<string> =>
	logOf(mac.logs.launchctl)
		.split("\n")
		.filter((line) => line.startsWith("bootstrap ") || line.startsWith("bootout "));

/** A project repo as install expects one: git, its check command, and Beads unless the test leaves it out. */
const makeProject = (mac: Mac, name: string, options: { beads?: boolean } = {}): string => {
	const repo = join(mac.home, "Developer", name);

	if (options.beads !== false) {mkdirSync(join(repo, ".beads"), { recursive: true });}
	execFileSync("git", ["init", "-q", repo]);
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_CHECK=true\n");

	return repo;
};

const projectsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "projects");

void test("install writes a launchd job that starts the board at login and registers every project with it", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const one = makeProject(mac, "one");
		const two = makeProject(mac, "two");
		writeFileSync(projectsFile(mac), `${one}\n${two}\n`);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = jobAt(mac);
		assert.equal(job.Label, "factory.bdui");
		assert.equal(job.RunAtLoad, true, "the board starts at login");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.bdui\.plist/, "install loads the job now");
		assert.deepEqual(workspaces(mac), [one, two], "the board knows every project in the list");

		// launchd hands the job a bare PATH, so the plist carries the folder beads-ui is in.
		assert.ok(
			job.EnvironmentVariables.PATH.split(":").some((dir) => existsSync(join(dir, "bdui"))),
			job.EnvironmentVariables.PATH,
		);
		const jobStarts = runJobStarts(mac);
		assert.deepEqual([...new Set(jobStarts.map(portOf))], ["3917"], "the job starts the board on the Profile's port");
		const folders = foldersOf(jobStarts);

		for (const repo of [one, two]) {assert.ok(folders.includes(repo), `the job registers ${repo} with the board`);}
		assert.deepEqual(workspaces(mac), [one, two], "the board knows each project once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A main checkout with a commit and a Beads folder, and a linked worktree of it that has a
 * Beads folder of its own, as a person's own worktree has once pm ran in it (fac-uf8d.1). */
const mainWithLinked = (mac: Mac, name: string): { main: string; linked: string } => {
	const main = join(mac.home, "Developer", name);
	mkdirSync(join(main, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", main]);
	writeFileSync(join(main, "README.md"), "the repo\n");
	execFileSync("git", ["-C", main, "add", "README.md"]);
	execFileSync("git", ["-C", main, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.com", "commit", "-q", "-m", "first"]);
	const linked = join(mac.home, "Developer", `${name}-build`);
	execFileSync("git", ["-C", main, "worktree", "add", "-q", "--detach", linked]);
	mkdirSync(join(linked, ".beads"), { recursive: true });
	return { main, linked };
};

void test("the board registers a linked worktree's shared Beads database once, through its main checkout", () => {
	// A main checkout and its linked worktree share one Beads database, so the board
	// starts in and registers the main checkout only: starting in the linked worktree
	// too would register the same database a second time, under the worktree's folder
	// (fac-uf8d.1). A list naming only the linked worktree still boots the board there,
	// it being the one checkout that represents the database.
	const mac = makeMac({ profile: squashProfile });

	try {
		const { main, linked } = mainWithLinked(mac, "main");
		mkdirSync(join(main, ".archon"), { recursive: true });
		writeFileSync(join(main, ".archon", ".env"), "FACTORY_CHECK=true\n");
		writeFileSync(projectsFile(mac), `${main}\n`);
		assert.equal(mac.install().status, 0);

		writeFileSync(projectsFile(mac), `${linked}\n${main}\n`);
		const both = runJobStarts(mac);
		assert.equal(bootFolder(both), main, "the board boots in the main checkout, not its linked worktree");
		assert.equal(foldersOf(both).includes(linked), false, "the job never starts the board in the linked worktree");
		assert.deepEqual(workspaces(mac), [main], "the board knows the shared database once, through the main checkout");

		writeFileSync(projectsFile(mac), `${linked}\n`);
		const onlyLinked = runJobStarts(mac);
		assert.equal(bootFolder(onlyLinked), linked, "with only the linked worktree listed the board still boots");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a linked worktree whose main checkout is not listed is registered beside the other listed projects", () => {
	// pm can run in a linked worktree whose main checkout is not on the projects list, so the
	// worktree is the one checkout that represents its database. Skipping it as a linked
	// worktree would drop that database from the board (fac-uf8d.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const { linked } = mainWithLinked(mac, "alpha");
		const other = makeProject(mac, "beta");
		writeFileSync(projectsFile(mac), `${other}\n`);
		assert.equal(mac.install().status, 0);

		writeFileSync(projectsFile(mac), `${linked}\n${other}\n`);
		const jobStarts = runJobStarts(mac);
		assert.equal(bootFolder(jobStarts), other, "the board still boots in the listed main checkout");
		assert.deepEqual(workspaces(mac), [linked, other].sort(), "the board knows both databases, the linked worktree's included");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a git submodule listed beside its superproject is its own database and is registered", () => {
	// A submodule's `.git` is a file like a linked worktree's, but it names a git folder of
	// its own under the superproject, so it shares no Beads database with it (fac-uf8d.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const superproject = makeProject(mac, "super");
		const library = join(mac.home, "Developer", "lib-origin");
		mkdirSync(join(library, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", library]);
		writeFileSync(join(library, "README.md"), "the library\n");
		execFileSync("git", ["-C", library, "add", "README.md"]);
		execFileSync("git", ["-C", library, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.com", "commit", "-q", "-m", "first"]);
		execFileSync("git", ["-C", superproject, "-c", "protocol.file.allow=always", "submodule", "add", "-q", library, "lib"]);
		const submodule = join(superproject, "lib");
		mkdirSync(join(submodule, ".beads"), { recursive: true });

		writeFileSync(projectsFile(mac), `${superproject}\n`);
		assert.equal(mac.install().status, 0);

		writeFileSync(projectsFile(mac), `${superproject}\n${submodule}\n`);
		runJobStarts(mac);
		assert.deepEqual(workspaces(mac), [submodule, superproject].sort(), "the submodule's own database reaches the board");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the board boots in the first project that has a Beads database, not in a folder without one", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		// A fresh browser tab shows the board's current project, so the server has to boot
		// in a project that holds Beads: the first one in the list with a database, not one
		// without and not the home folder.
		const bare = makeProject(mac, "bare", { beads: false });
		const one = makeProject(mac, "one");
		const two = makeProject(mac, "two");
		writeFileSync(projectsFile(mac), `${one}\n${two}\n`);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The list is the person's file, read again at each login and not checked by install:
		// a repo whose Beads database has gone is still in it when the job starts the board.
		writeFileSync(projectsFile(mac), `${bare}\n${one}\n${two}\n`);
		const jobStarts = runJobStarts(mac);
		assert.equal(bootFolder(jobStarts), one, "the server boots in the first project with Beads");
		assert.equal(boardFolder(jobStarts), one, "the start that leaves the board up runs there too");
		assert.deepEqual(
			foldersOf(jobStarts).sort(),
			[bare, one, two].sort(),
			"the job still starts the board in every project in the list",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with no project holding a Beads database the board starts in the home folder", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const bare = makeProject(mac, "bare", { beads: false });
		assert.equal(mac.install().status, 0);
		writeFileSync(projectsFile(mac), `${bare}\n`);

		const jobStarts = runJobStarts(mac);
		assert.equal(bootFolder(jobStarts), mac.home, "the server boots in the home folder when no project has Beads");
		assert.equal(boardFolder(jobStarts), mac.home, "the start that leaves the board up runs there too");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the board starts on the port the Mac's Profile names, and on 3917 when it names none", () => {
	// This Mac's Profile was written before the key existed, so it names no port.
	// The board's login job goes in only where the Profile names the login-jobs add-on (fac-amz.5).
	const nameless = makeMac({ profile: shippedProfile(), profileExtra: "FACTORY_ADDONS=\"login-jobs\"\n" });
	const named = makeMac({ profile: shippedProfile(), profileExtra: "BOARD_PORT=4400\nFACTORY_ADDONS=\"login-jobs\"\n" });

	try {
		// The rewrite drops the appended add-on line, so it is named again here.
		writeFileSync(nameless.profile, `${shippedProfile().replace(/^BOARD_PORT=.*$/m, "")}FACTORY_ADDONS="login-jobs"\n`);

		for (const mac of [nameless, named]) {
			const result = mac.install();
			assert.equal(result.status, 0, result.stderr || result.stdout);
		}

		assert.deepEqual([...new Set(starts(nameless).map(portOf))], ["3917"], "with no port in the Profile the board is on 3917");
		assert.deepEqual([...new Set(starts(named).map(portOf))], ["4400"], "the board is on the Port the Profile names");

		// At each login the job reads the Profile as it is then.
		assert.deepEqual([...new Set(runJobStarts(named).map(portOf))], ["4400"], "the job starts the board on that port");
	} finally {
		for (const mac of [nameless, named]) {rmSync(dirname(mac.home), { recursive: true, force: true });}
	}
});

void test("rerunning install changes nothing when the job and the registrations are in place", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const one = makeProject(mac, "one");
		const two = makeProject(mac, "two");
		writeFileSync(projectsFile(mac), `${one}\n${two}\n`);
		assert.equal(mac.install().status, 0);

		const before = {
			job: readFileSync(jobPath(mac), "utf8"),
			boots: boots(mac),
			workspaces: workspaces(mac),
		};

		const again = mac.install();
		assert.equal(again.status, 0, again.stderr || again.stdout);

		assert.equal(readFileSync(jobPath(mac), "utf8"), before.job, "the job file is the one already there");
		assert.deepEqual(boots(mac), before.boots, "the job is left running, not started again");
		assert.deepEqual(workspaces(mac), before.workspaces, "the board knows the same projects, each once");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
