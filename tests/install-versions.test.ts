/**
 * What an install does about versions: the Factory's own, which stand side by side so that a Run
 * finishes on the one it started with (docs/adr/008), and Archon's.
 *
 * The Factory's versions are read from outside: two releases are installed on a temporary Mac, and the
 * test runs what a copy of the Workflow library names, as Archon does from the copy it keeps of a Run's
 * Workflow. This catches a step that would reach the version in use; it misses what an agent does with
 * the paths it is told. How an old version is deleted is asked of scripts/install-version alone, with a
 * stand-in Archon.
 *
 * The Archon move (fac-aan): its install makes a Mac match the build set's Archon (fac-zz7.2). The seam is
 * installation: scripts/install.sh runs on a temporary Mac with stand-ins at the system's
 * edges (Archon, the release's curl), and the test reads back the Archon the Mac ends with
 * and the provider receipt beside it. This catches a pin that never reaches the binary or
 * its provider; it misses what Archon itself does at Run time, which the Bead's live Runs
 * prove.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";
import { installedMac, logOf, makeMac, pinnedValue, projectRepo, squashProfile, treeContents, unpackedCopy } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** A release of the Factory whose bin/bead, which a Run's first step calls, only says the release's name. */
const release = (name: string): string => {
	const tree = unpackedCopy();
	const program = join(tree, "bin", "bead");
	writeFileSync(program, `#!/bin/sh\necho ${name}\n`);
	// Files of the same size and second read as the same to the rsync that copies a release's tree.
	utimesSync(program, Number(name) * 1000, Number(name) * 1000);

	return tree;
};

const installFrom = (mac: Mac, tree: string): void => {
	const result = spawnSync(join(tree, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env: { ...mac.env, FACTORY_VERSION: "1", FACTORY_SOURCE: "a test" } });
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

const factoryOf = (home: string): string => join(home, ".local", "share", "factory");

/** The folder of the version in use. */
const inUse = (home: string): string => dirname(realpathSync(join(factoryOf(home), "bin")));

/** The folder of the set of packages that Runs load now. */
const setInUse = (home: string): string => dirname(realpathSync(join(factoryOf(home), "pi-agent", "npm")));

/** Has a version's folder say that it went out of use, or was made, so many days ago. */
const outOfUseFor = (folder: string, days: number): void => {
	const since = Date.now() / 1000 - days * 86_400;
	utimesSync(folder, since, since);
};

/** The versions that stand on a Mac, by their folders' names. */
const versionsOn = (home: string): Array<string> => {
	const folder = dirname(inUse(home));

	return readdirSync(folder).filter((name) => lstatSync(join(folder, name)).isDirectory());
};

/** Every file and link under a folder. */
const filesIn = (folder: string): Array<string> =>
	readdirSync(folder, { recursive: true, encoding: "utf8" }).map((name) => join(folder, name)).filter((path) => !lstatSync(path).isDirectory());

/** A copy of the Workflow library, as Archon makes one when a Run starts. */
const libraryCopy = (mac: Mac): string => {
	const copy = scratchDir("factory-run-source-");
	cpSync(join(factoryOf(mac.home), "archon", "workflows"), copy, { recursive: true });

	return copy;
};

/** What a shell step of factory-build in a copy of the library prints. */
const stepSays = (mac: Mac, copy: string, step: string): string => {
	const command = execFileSync("python3", [
		"-c", "import sys, yaml; print(next(node['bash'] for node in yaml.safe_load(open(sys.argv[1]))['nodes'] if node['id'] == sys.argv[2]))",
		join(copy, "factory", "factory-build", "factory-build.yaml"), step,
	], { encoding: "utf8" });

	const repo = join(mac.home, "a-project");

	if (!existsSync(repo)) {execFileSync("git", ["init", "-q", repo]);}

	// The Run this test may itself run in has a check, a base and an earlier attempt of its own.
	const ownRun = { INPUTS_CHECK_COMMAND: "", FACTORY_BASE_BRANCH: "", FACTORY_BASE_COMMIT: "", ADOPTED_RUN_DIR: "" };
	const done = spawnSync("sh", ["-c", command], { cwd: repo, encoding: "utf8", env: { ...mac.env, ...ownRun, ARTIFACTS_DIR: scratchDir("factory-artifacts-"), WORKFLOW_ID: "a-run", ARGUMENTS: "pm-a · a-1", ARCHON_HOME: join(factoryOf(mac.home), "archon"), FACTORY_CHECK: "true" } });
	assert.equal(done.status, 0, done.stderr);

	return done.stdout.trim().split("\n").at(-1) ?? "";
};

/** Where each command and login job leads, by the paths the Mac holds. */
const lastingPaths = (home: string): Array<string> => [
	...["factory", "pm", "em"].map((name) => readlinkSync(join(home, ".local", "bin", name))),
	...filesIn(join(home, "Library", "LaunchAgents")).map((path) => readFileSync(path, "utf8")),
];

const stampOf = (home: string): string => readFileSync(join(factoryOf(home), "managers-stamp"), "utf8");

/** A Mac where 1.0 and then 1.1 were installed, with what stood there after each. */
const both = once(() => {
	const mac = makeMac({ profile: squashProfile.replaceAll("factory-local/.archon", ".local/share/factory/archon") });
	const repo = projectRepo(mac);

	const installed = (name: string) => {
		const tree = release(name);
		installFrom(mac, tree);

		return { tree, copy: libraryCopy(mac), folder: inUse(mac.home), paths: lastingPaths(mac.home), stamp: stampOf(mac.home) };
	};

	return { mac, repo, "1.0": installed("1.0"), "1.1": installed("1.1") };
});

void test("a Run's steps run the programs of the version it started with, after another was installed", () => {
	const { mac, ...versions } = both();
	assert.equal(stepSays(mac, versions["1.0"].copy, "bead"), "1.0");
	assert.equal(stepSays(mac, versions["1.1"].copy, "bead"), "1.1");
});

void test("the prompts a Run's first step prints name files of the Run's own version, and each is there", () => {
	const { mac, ...versions } = both();

	for (const version of ["1.0", "1.1"] as const) {
		const prompts = Object.values(promised<Record<string, string>>(stepSays(mac, versions[version].copy, "prompts"))).join("\n");
		const named = [...prompts.matchAll(/(?:~|\/[\w./-]*)\/\.local\/share\/factory\/[\w./-]*[\w-]/g)].map(([path]) => path.replace(/^~/, mac.home));
		assert.ok(named.some((path) => path.includes("/prompts/guides/")) && named.some((path) => path.endsWith("/flows")), "the guides and the marker's checks are among them");

		for (const path of new Set(named)) {
			assert.ok(existsSync(path), `${path} exists`);
			assert.ok(realpathSync(path).startsWith(`${versions[version].folder}/`) && path.includes("/versions/"), `${path} is ${version}'s own`);
		}
	}
});

void test("nothing in a version's folder leads to the version in use", () => {
	const versions = both();
	const folders = [versions["1.0"].folder, versions["1.1"].folder];
	const parts = readdirSync(folders[0]).join("|").replaceAll(".", String.raw`\.`);
	const throughTheLink = new RegExp(String.raw`share/factory/(?:versions/in-use|${parts})\b|ARCHON_HOME/workflows}/factory`);
	// What a step of a Run runs or reads. The text for Managers and their skills names the paths that last.
	const forRuns = ["bin/", "prompts/", "workflows/", "skills/record-demo/"];

	for (const folder of folders) {
		const files = filesIn(folder);
		assert.deepEqual(files.filter((path) => lstatSync(path).isSymbolicLink()), []);
		assert.deepEqual(
			files.filter((path) => forRuns.some((part) => path.startsWith(join(folder, part))) && !path.includes("__pycache__") && throughTheLink.test(readFileSync(path, "utf8"))),
			// Each names a program on the other Mac: the one a line to its GM is sent to, and its `factory update`.
			["gm_link.py", "release.py"].map((name) => join(folder, "bin", "factory_core", name)),
		);
	}
});

void test("an extension runs the programs beside it in a Run, and those in use in a Manager, which may outlive its version", () => {
	const { mac, ...versions } = both();
	const extension = (run: NodeJS.ProcessEnv): string => execFileSync("node", ["--input-type=module", "-e", `const { programs } = await import(${JSON.stringify(join(factoryOf(mac.home), "project-manager", "who.ts"))}); console.log(programs());`], { encoding: "utf8", env: { ...mac.env, ...run } }).trim();
	assert.equal(extension({ WORKFLOW_ID: "a-run" }), join(versions["1.1"].folder, "bin"));
	assert.equal(extension({}), join(realpathSync(factoryOf(mac.home)), "bin"));
});

void test("commands, login jobs and launchers keep their paths and reach the new version", () => {
	const { mac, repo, ...versions } = both();
	const factory = factoryOf(mac.home);
	const before = versions["1.0"].paths;
	assert.ok(before.includes(join(factory, "bin", "factory")) && !before.join("\n").includes("versions"), "they name the paths that last");
	assert.deepEqual(versions["1.1"].paths, before);
	assert.notEqual(versions["1.1"].folder, versions["1.0"].folder);
	assert.equal(execFileSync(join(factory, "bin", "bead"), { encoding: "utf8" }), "1.1\n");

	const started = spawnSync(join(mac.home, ".local", "bin", "pm"), [], { cwd: repo, encoding: "utf8", env: mac.env });
	assert.equal(started.status, 0, started.stderr);
	const manager = logOf(mac.logs.pi).trim().split("\n").at(-1) ?? "";
	assert.ok(manager.startsWith(`${realpathSync(factory)}/pm-agent\t`) || manager.startsWith(`${factory}/pm-agent\t`), `the Manager has the Managers' pi folder: ${manager}`);
	assert.match(manager, /factory\/project-manager\/shared\.md/);
});

void test("an install that changes no file a Manager loads restarts none", () => {
	const versions = both();
	assert.equal(versions["1.1"].stamp, versions["1.0"].stamp);
});

void test("the same content installed again makes no version and restarts no Manager", () => {
	const { mac, ...versions } = both();
	const before = versionsOn(mac.home);
	installFrom(mac, versions["1.1"].tree);
	assert.deepEqual(versionsOn(mac.home), before);
	assert.equal(stampOf(mac.home), versions["1.1"].stamp);
});

void test("a whole install deletes an old version, asking the Archon it set up itself, which is on no PATH", () => {
	const { mac, ...versions } = both();
	const before = versionsOn(mac.home);
	const old = join(dirname(inUse(mac.home)), "0123456789ab");
	mkdirSync(old);
	outOfUseFor(old, 31);
	installFrom(mac, versions["1.1"].tree);
	assert.deepEqual(versionsOn(mac.home), before);
});

/** What a Run started now would get: the version's folder, the Workflows, and the set of packages and the list of them. */
const forNewRuns = (home: string) => {
	const pi = join(factoryOf(home), "pi-agent");

	return {
		version: inUse(home),
		workflows: treeContents(join(factoryOf(home), "archon", "workflows", "factory")),
		packages: realpathSync(join(pi, "npm")),
		held: treeContents(dirname(realpathSync(join(pi, "npm")))),
		listed: readFileSync(join(pi, "settings.json"), "utf8"),
	};
};

void test("an install that fails leaves the earlier version, its Workflows and its set of packages in use", () => {
	const mac = installedMac({ profile: squashProfile.replaceAll("factory-local/.archon", ".local/share/factory/archon") });
	const before = forNewRuns(mac.home);
	const tree = release("1.2");
	writeFileSync(mac.profile, `${readFileSync(mac.profile, "utf8")}ADDONS='npm:pi-one-more runs\nnpm:gone-from-npm runs'\n`);

	const failed = spawnSync(join(tree, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env: mac.env });
	assert.notEqual(failed.status, 0);
	assert.match(failed.stderr, /404 gone-from-npm/);
	assert.deepEqual(forNewRuns(mac.home), before);
});

/** A Mac on release 1.1 whose install of 1.2 failed after the switch, with what it had before. The list of projects is whole again, so the next try can go in. */
const afterFailedInstall = () => {
	const mac = makeMac({ profile: squashProfile.replaceAll("factory-local/.archon", ".local/share/factory/archon") });
	projectRepo(mac);
	installFrom(mac, release("1.1"));

	const before = {
		version: inUse(mac.home),
		set: setInUse(mac.home),
		settings: readFileSync(join(factoryOf(mac.home), "pi-agent", "settings.json"), "utf8"),
		workflows: treeContents(join(factoryOf(mac.home), "archon", "workflows", "factory")),
		record: readFileSync(join(factoryOf(mac.home), "version.json"), "utf8"),
	};

	// The next release brings a package and a settings key of its own, and a listed project that
	// setup_project refuses: that failure comes after the switch, in the per-project setup loop.
	const tree = release("1.2");
	const shipped = join(tree, "pi-agent", "settings.json");
	writeFileSync(shipped, `${JSON.stringify({ ...JSON.parse(readFileSync(shipped, "utf8")), fromNewRelease: true })}\n`);
	writeFileSync(mac.profile, `${readFileSync(mac.profile, "utf8")}ADDONS='npm:pi-one-more runs'\n`);
	const broken = join(mac.home, "broken");
	mkdirSync(broken);
	const projects = join(mac.home, ".config", "factory", "projects");
	const listed = readFileSync(projects, "utf8");
	writeFileSync(projects, `${listed}${broken}\n`);

	const failed = spawnSync(join(tree, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env: { ...mac.env, FACTORY_VERSION: "1.2", FACTORY_SOURCE: "a test" } });
	assert.notEqual(failed.status, 0, "the install fails");
	assert.match(failed.stderr, /needs git and Beads/, "at the project setup after the switch");
	assert.equal(setInUse(mac.home), before.set, "the earlier set is in use again");
	writeFileSync(projects, listed);

	return { mac, tree, before };
};

/** What Archon lists while one Run is going. */
const oneRunGoing = JSON.stringify({ runs: [{ id: "run-1", status: "running" }] });

void test("an install that fails after the new version went in puts back all the earlier version had, and the next one keeps the set a Run has loaded since until that Run ends", () => {
	const { mac, tree, before } = afterFailedInstall();
	const pi = join(factoryOf(mac.home), "pi-agent");

	assert.equal(inUse(mac.home), before.version, "the earlier version is in use again");
	assert.equal(execFileSync(join(factoryOf(mac.home), "bin", "bead"), { encoding: "utf8" }), "1.1\n", "and answers as it did");
	assert.equal(existsSync(join(before.set, "npm", "node_modules", "pi-one-more")), false, "the new package is not in it");
	assert.equal(readFileSync(join(pi, "settings.json"), "utf8"), before.settings, "the Runs' settings are as they were");
	assert.deepEqual(treeContents(join(factoryOf(mac.home), "archon", "workflows", "factory")), before.workflows, "the core Workflows are the earlier version's");
	assert.equal(readFileSync(join(factoryOf(mac.home), "version.json"), "utf8"), before.record, "and the version record never claimed the new release");
	assert.match(readFileSync(join(factoryOf(mac.home), "release", "bin", "bead"), "utf8"), /echo 1\.1/, "the release tree is the earlier one again, so an apply retries from it");

	// A Run starts on the set that was put back, and the person tries the same release again.
	mac.env.ARCHON_STUB_RUNS_JSON = oneRunGoing;
	installFrom(mac, tree);
	assert.ok(existsSync(join(setInUse(mac.home), "npm", "node_modules", "pi-one-more")), "the next try puts a new set in use");
	assert.ok(existsSync(before.set), "the set the Run loaded is still there");

	// The Run has ended when the packages change once more.
	delete mac.env.ARCHON_STUB_RUNS_JSON;
	writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace("npm:pi-one-more runs", "npm:pi-one-more runs\nnpm:pi-one-more-again runs"));
	installFrom(mac, tree);
	assert.ok(existsSync(join(setInUse(mac.home), "npm", "node_modules", "pi-one-more-again")), "that install puts a new set in use too");
	assert.equal(existsSync(before.set), false, "and the ended Run's set is gone");
});

void test("the set a Run loaded after a failed install stays when Archon does not answer at the next one, and at the refresh after it", () => {
	const { mac, tree, before } = afterFailedInstall();

	mac.env.ARCHON_STUB_RUNS_JSON = "no answer";
	installFrom(mac, tree);
	const next = setInUse(mac.home);
	assert.notEqual(next, before.set, "the next try puts a new set in use");
	assert.ok(existsSync(before.set), "the set the Run loaded is still there while Archon does not answer");

	mac.env.ARCHON_STUB_RUNS_JSON = oneRunGoing;
	const refreshed = spawnSync(join(factoryOf(mac.home), "bin", "factory"), ["update", "--extensions"], { cwd: mac.home, encoding: "utf8", env: mac.env });
	assert.equal(refreshed.status, 0, refreshed.stderr || refreshed.stdout);
	assert.notEqual(setInUse(mac.home), next, "the refresh puts a new set in use");
	assert.ok(existsSync(before.set), "the set the Run loaded is still there once Archon answers");
});

void test("an install that fails between moving the version link and putting the new set in place puts the earlier version back", () => {
	const mac = makeMac({ profile: squashProfile.replaceAll("factory-local/.archon", ".local/share/factory/archon") });
	projectRepo(mac);
	installFrom(mac, release("1.1"));

	const before = inUse(mac.home);
	const record = readFileSync(join(factoryOf(mac.home), "version.json"), "utf8");

	// The next release's installer fails at putting its set of the Runs' packages in place,
	// after its version link has already moved.
	const tree = release("1.2");
	const packs = join(tree, "bin", "factory_core", "run_packages.py");
	const code = readFileSync(packs, "utf8");
	assert.ok(code.includes("_use_next(with_settings=True)"), "the release's set step is found to fail");
	writeFileSync(packs, code.replace("_use_next(with_settings=True)", 'sys.exit("no space left on device")'));

	const failed = spawnSync(join(tree, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env: { ...mac.env, FACTORY_VERSION: "1.2", FACTORY_SOURCE: "a test" } });
	assert.notEqual(failed.status, 0, "the install fails");
	assert.match(failed.stderr, /no space left on device/, "at putting the new set in place");

	assert.equal(inUse(mac.home), before, "the earlier version is in use again");
	assert.equal(execFileSync(join(factoryOf(mac.home), "bin", "bead"), { encoding: "utf8" }), "1.1\n", "and answers as it did");
	assert.equal(readFileSync(join(factoryOf(mac.home), "version.json"), "utf8"), record, "and the record never claimed the new release");
});

/** Puts a release's files in place on a Mac without the rest of an install. */
const layIn = (home: Home, tree: string): void => {
	const done = spawnSync(join(tree, "scripts", "install-version"), [], { encoding: "utf8", env: home.env });
	assert.equal(done.status, 0, done.stderr);
	assert.equal(realpathSync(done.stdout.trim()), inUse(home.home), "it says where the version is");
};

void test("a program called through the link again and again is found each time while installs move it", async () => {
	const home = factoryHome();
	const trees = [release("1.0"), release("1.1")];
	layIn(home, trees[0]);
	const stop = join(home.home, "stop");

	// A call takes far longer than a link could be missing for, so between calls it looks the program up without a rest.
	const caller = spawn("python3", ["-c", `
import os, subprocess, sys
program, stop = sys.argv[1:]
while not os.path.exists(stop):
    for _look in range(2000):
        if not os.access(program, os.X_OK):
            print("missing", flush=True)
    subprocess.run([program])
`, join(home.factory, "bin", "bead"), stop], { stdio: ["ignore", "pipe", "pipe"] });

	let said = "";
	caller.stdout.on("data", (chunk) => {said += String(chunk);});
	caller.stderr.on("data", (chunk) => {said += String(chunk);});
	const ended = new Promise((resolve) => {caller.on("close", resolve);});

	for (let move = 1; move <= 12; move++) {
		// Beside the caller, not in its way: this test's own thread must read what it says.
		await new Promise((resolve) => {spawn(join(trees[move % 2], "scripts", "install-version"), { env: home.env, stdio: "ignore" }).on("close", resolve);});
	}

	writeFileSync(stop, "");
	await ended;
	const answers = said.trim().split("\n");
	assert.deepEqual([...new Set(answers)].sort(), ["1.0", "1.1"], "it answered from both versions and never failed");
	assert.ok(answers.length > 5, `it was called ${answers.length} times`);
});

/** Has Archon list one Run, whose copy of the Workflows is that of a version's folder. */
const runOn = (home: Home, status: string, version: string): void => {
	const source = scratchDir("factory-run-source-");
	cpSync(join(version, "workflows"), join(source, "global", "workflows"), { recursive: true });
	home.runs([{ id: "r1", status, metadata: { workflow_source: { root: source } } }]);
};

const oldVersions: Array<{ kind: string; daysOut: number; archon: (home: Home, old: string) => void; stays: boolean }> = [
	{ kind: "for 31 days", daysOut: 31, archon: (home) => {home.runs([]);}, stays: false },
	{ kind: "for 31 days, with a going Run on another version", daysOut: 31, archon: (home) => {runOn(home, "running", inUse(home.home));}, stays: false },
	{ kind: "for 29 days", daysOut: 29, archon: (home) => {home.runs([]);}, stays: true },
	{ kind: "for 31 days, with a going Run that started on it", daysOut: 31, archon: (home, old) => {runOn(home, "running", old);}, stays: true },
	{ kind: "for 31 days, with a paused Run that started on it", daysOut: 31, archon: (home, old) => {runOn(home, "paused", old);}, stays: true },
	{ kind: "for 31 days, with a going Run of which Archon names no copy", daysOut: 31, archon: (home) => {home.runs([{ id: "r1", status: "running", metadata: {} }]);}, stays: true },
	{ kind: "for 31 days, while Archon does not answer", daysOut: 31, archon: (home) => {home.stand("archon-broken", "");}, stays: true },
];

for (const { kind, daysOut, archon, stays } of oldVersions) {
	void test(`a version out of use ${kind} ${stays ? "stays" : "is deleted by an install"}`, () => {
		const home = factoryHome();
		const second = release("1.1");
		layIn(home, release("1.0"));
		const old = inUse(home.home);
		layIn(home, second);
		outOfUseFor(old, daysOut);
		archon(home, old);
		layIn(home, second);
		assert.equal(existsSync(old), stays);
		assert.ok(existsSync(join(home.factory, "bin", "factory")), "the version in use stays");
	});
}

void test("a file Finder leaves in a release's folders neither stops an install nor makes another version", () => {
	const home = factoryHome();
	const tree = release("1.0");
	layIn(home, tree);
	const before = versionsOn(home.home);

	// The first bytes of a real one, which are no text.
	for (const folder of ["prompts", "workflows/factory", "bin"]) {writeFileSync(join(tree, folder, ".DS_Store"), Buffer.from([0, 0, 0, 1, 0x42, 0x75, 0x64, 0x31, 0xff, 0xfe, 0x80]));}

	layIn(home, tree);
	assert.deepEqual(versionsOn(home.home), before);
	writeFileSync(join(tree, "bin", "bead"), "#!/bin/sh\necho another\n");
	layIn(home, tree);
	assert.equal(versionsOn(home.home).length, 2);
	assert.deepEqual(filesIn(inUse(home.home)).filter((path) => path.endsWith(".DS_Store")), []);
});

void test("a version in use for longer than 30 days is out of use only from the install that replaced it", () => {
	const home = factoryHome();
	layIn(home, release("1.0"));
	const old = inUse(home.home);
	outOfUseFor(old, 40);
	layIn(home, release("1.1"));
	assert.ok(existsSync(old));
});

void test("folders an earlier install left in the place of the links are replaced by them", () => {
	const home = factoryHome();
	mkdirSync(join(home.factory, "bin"));
	writeFileSync(join(home.factory, "bin", "retired"), "");
	writeFileSync(join(home.factory, "GLOSSARY.md"), "the words of before\n");
	layIn(home, release("1.0"));
	assert.equal(existsSync(join(home.factory, "bin", "retired")), false);
	assert.match(readFileSync(join(home.factory, "GLOSSARY.md"), "utf8"), /Factory/);
	assert.equal(execFileSync(join(home.factory, "bin", "bead"), { encoding: "utf8" }), "1.0\n");
});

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
