/**
 * scripts/check --reach runs only the tests a change can reach. The seam is that command, run in a
 * scratch repo laid out like this one: each test file there writes its own name into a log, so a test
 * here reads which files ran and never asks scripts/reach itself. The linter is a stand-in that says
 * it ran. What this misses is how well the choice fits this repo's real tests, which the full check
 * on each Epic shows.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** A test file that notes when it starts and ends, and holds `text` as the names it uses. */
const testFile = (name: string, text: string): string => `import { appendFileSync } from "node:fs";
import { test } from "node:test";
/* ${text} */
void test("${name}", async () => {
	appendFileSync(process.env.RAN ?? "", "start ${name}\\n");
	await new Promise((resolve) => setTimeout(resolve, 200));
	appendFileSync(process.env.RAN ?? "", "end ${name}\\n");
});
`;

/** The test files of the scratch repo by name, with the text each holds. */
const testTexts = {
	"core-names": "",
	"flows-marker": "",
	instructions: "",
	"prompt-arguments": "",
	skills: "",
	"version-set": "",
	alone: "names no file here, though it holds the words land and start",
	"names-full-check": `spawn("full-check")`,
	"names-land": `"bin/land"`,
	"joins-land": `join(repo, "bin", "land")`,
	"joins-land-to-bin": "`${bin}/land`",
	"names-finish-tool": `spawn("finish-tool")`,
	"uses-stand-in": `from "./fixtures/stand-in.ts"`,
	"uses-home": `from "./fixtures/home-maker.ts"`,
	"reads-setup": `join(repoRoot, "SETUP.md")`,
	"imports-dotted": "from factory_core.settings import read",
	"imports-page-server": "import factory_core.page.server",
	"imports-several": "from factory_core import asks, quiet as still, settings, runs",
	"imports-on-lines": "from factory_core import (\n    asks,\n    settings,\n)",
	"imports-others": "from factory_core import asks, quiet as settings; settings.read()",
	"names-bin": `join(repoRoot, "bin")`,
	"names-core-folder": `join(repoRoot, "bin", "factory_core")`,
	"names-page-folder": "bin/factory_core/page/",
};

const always = ["core-names", "flows-marker", "instructions", "prompt-arguments", "skills", "version-set"];

const everyTest = Object.keys(testTexts).sort();

type Repo = {
	dir: string;
	home: string;
	git: (...args: Array<string>) => string;
	write: (path: string, text: string) => void;
	commit: () => string;
	check: (options: Array<string>, env?: NodeJS.ProcessEnv) => { status: number | null; output: string; ran: Array<string>; atOnce: number };
};

/** A repo laid out like this one, with one commit on main and `work` cut from it and checked out. */
const scratchRepo = (): Repo => {
	const holder = scratchDir("factory-check-reach-");
	const dir = join(holder, "repo");
	const home = join(holder, "home");
	const stubs = join(holder, "stubs");
	const log = join(holder, "ran.log");

	const write = (path: string, text: string): void => {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	};

	const program = (path: string, text: string): void => {
		write(path, text);
		chmodSync(join(dir, path), 0o755);
	};

	const git = (...args: Array<string>): string =>
		execFileSync("git", ["-C", dir, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.invalid", ...args], { encoding: "utf8" }).trim();

	const commit = (): string => {
		git("add", "-A");
		git("commit", "-q", "-m", "a change");

		return git("rev-parse", "HEAD");
	};

	mkdirSync(home, { recursive: true });
	mkdirSync(stubs, { recursive: true });
	// Ten cores, so a check that runs half of them at a time runs more than two files at once on any Mac.
	writeFileSync(join(stubs, "sysctl"), "#!/bin/sh\necho 10\n", { mode: 0o755 });

	for (const path of ["scripts/check", "scripts/reach", "bin/shared-deps", "bin/full-check", "bin/factory_core"]) {
		cpSync(join(root, path), join(dir, path), { recursive: true, filter: (from) => !from.endsWith("__pycache__") });
	}

	program("node_modules/.bin/oxlint", "#!/bin/sh\necho 'the linter ran'\n");
	write(".gitignore", "node_modules\n__pycache__/\n");
	program("bin/land", "#!/bin/sh\necho land\n");
	program("bin/finish-tool", "#!/bin/sh\nbin/land\n");
	write("SETUP.md", "How to set it up.\n");
	write("tests/fixtures/stand-in.ts", "export const standIn = 1;\n");
	write("tests/fixtures/home-maker.ts", `export { standIn } from "./stand-in.ts";\n`);

	for (const [name, text] of Object.entries(testTexts)) {write(`tests/${name}.test.ts`, testFile(name, text));}

	git("init", "-q", "-b", "main");
	commit();
	git("switch", "-q", "-c", "work", "main");

	const check: Repo["check"] = (options, env = {}) => {
		rmSync(log, { force: true });
		const clean: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${stubs}:${process.env.PATH}`, RAN: log };

		for (const name of ["FACTORY_FULL_CHECK_HELD", "FACTORY_FULL_CHECK_BY_HAND", "FACTORY_BASE_BRANCH", "FACTORY_BASE_COMMIT", "ARTIFACTS_DIR", "NODE_TEST_CONTEXT"]) {delete clean[name];}

		const done = spawnSync("sh", [join(dir, "scripts", "check"), ...options], { cwd: dir, encoding: "utf8", env: { ...clean, ...env } });
		const lines = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
		const going = lines.map((_line, at) => lines.slice(0, at + 1).reduce((sum, line) => sum + (line.startsWith("start") ? 1 : -1), 0));

		return {
			status: done.status,
			output: done.stdout + done.stderr,
			ran: lines.filter((line) => line.startsWith("start ")).map((line) => line.slice("start ".length)).sort(),
			atOnce: Math.max(0, ...going),
		};
	};

	return { dir, home, git, write, commit, check };
};

/** The tests that ran after a change to one file, without those that always run. */
const reachedBy = (path: string, text: string): Array<string> => {
	const repo = scratchRepo();
	repo.write(path, text);
	const { status, output, ran } = repo.check(["--reach"]);
	assert.equal(status, 0, output);

	return ran.filter((name) => !always.includes(name));
};

void test("a test file that changed runs, and one that names no changed file does not", () => {
	assert.deepEqual(reachedBy("tests/alone.test.ts", testFile("alone", "changed")), ["alone"]);
});

void test("a test file that names a changed program runs", () => {
	assert.deepEqual(reachedBy("bin/full-check", "#!/bin/sh\necho changed\n"), ["names-full-check"]);
});

void test("a test file that uses a changed fixture runs, through another fixture too", () => {
	assert.deepEqual(reachedBy("tests/fixtures/stand-in.ts", "export const standIn = 2;\n"), ["uses-home", "uses-stand-in"]);
});

void test("a program named by a common word picks the tests that name it with its folder, however they write it, and neither one that holds the word nor one that names a program using it", () => {
	assert.deepEqual(reachedBy("bin/land", "#!/bin/sh\necho changed\n"), ["joins-land", "joins-land-to-bin", "names-land"]);
});

void test("a changed Python module picks the tests that import it, by its dotted name or among several names", () => {
	assert.deepEqual(
		reachedBy("bin/factory_core/settings.py", "read = None\n").filter((name) => name.startsWith("imports-")),
		["imports-dotted", "imports-on-lines", "imports-several"],
	);
});

void test("a changed file picks the tests that name the folder it stands directly in, and not one further up", () => {
	assert.deepEqual(reachedBy("bin/factory_core/page/main.js", "// changed\n"), ["names-page-folder"]);
	assert.deepEqual(reachedBy("bin/factory_core/place.py", "changed = 1\n"), ["names-core-folder"]);
});

void test("a changed Markdown file at the root picks nothing by itself", () => {
	assert.deepEqual(reachedBy("SETUP.md", "Changed.\n"), []);
});

void test("the linter and the tests that always run do so when nothing changed", () => {
	const { status, output, ran } = scratchRepo().check(["--reach"]);
	assert.equal(status, 0, output);
	assert.match(output, /the linter ran/);
	assert.deepEqual(ran, always);
});

void test("a shell script with a syntax error fails the check", () => {
	const repo = scratchRepo();
	repo.write("bin/broken", "#!/bin/sh\nif then\n");
	const { status, output } = repo.check(["--reach"]);
	assert.notEqual(status, 0, output);
	assert.match(output, /bin\/broken/);
});

void test("changed means since FACTORY_BASE_COMMIT, with uncommitted, untracked and deleted files", () => {
	const repo = scratchRepo();
	repo.write("bin/full-check", "#!/bin/sh\necho before the base\n");
	const base = repo.commit();
	repo.write("bin/land", "#!/bin/sh\necho committed\n");
	repo.commit();
	repo.write("tests/alone.test.ts", testFile("alone", "uncommitted"));
	repo.write("tests/new.test.ts", testFile("new", "untracked"));
	renameSync(join(repo.dir, "tests/fixtures/home-maker.ts"), join(repo.dir, "elsewhere.ts"));

	const { status, output, ran } = repo.check(["--reach"], { FACTORY_BASE_COMMIT: base });
	assert.equal(status, 0, output);
	assert.deepEqual(ran, [...always, "alone", "joins-land", "joins-land-to-bin", "names-land", "new", "uses-home"].sort());
});

void test("by hand, changed means since this branch left the branch it was cut from, also after that one was merged in", () => {
	const repo = scratchRepo();
	repo.write("bin/land", "#!/bin/sh\necho committed\n");
	repo.commit();
	repo.git("switch", "-q", "main");
	repo.write("bin/full-check", "#!/bin/sh\necho someone else's\n");
	repo.commit();
	repo.git("switch", "-q", "work");
	const wanted = [...always, "joins-land", "joins-land-to-bin", "names-land"].sort();
	assert.deepEqual(repo.check(["--reach"]).ran, wanted);

	repo.git("merge", "-q", "--no-edit", "main");
	assert.deepEqual(repo.check(["--reach"]).ran, wanted);
});

void test("a branch cut from wherever its checkout stood is compared with the commit it began at", () => {
	const repo = scratchRepo();
	repo.write("bin/full-check", "#!/bin/sh\necho of the first branch\n");
	repo.commit();
	repo.git("switch", "-q", "-c", "second");
	repo.write("bin/land", "#!/bin/sh\necho of the second\n");
	repo.commit();
	assert.deepEqual(repo.check(["--reach"]).ran, [...always, "joins-land", "joins-land-to-bin", "names-land"].sort());
});

/** Every test file ran, and exactly one line of the output says why. */
const ranEverything = (outcome: ReturnType<Repo["check"]>): void => {
	assert.equal(outcome.status, 0, outcome.output);
	assert.deepEqual(outcome.ran, everyTest);
	assert.equal(outcome.output.split("\n").filter((line) => line.includes("every test file runs")).length, 1, outcome.output);
};

void test("every test runs, and one line says so, where the commit named is not here", () => {
	ranEverything(scratchRepo().check(["--reach"], { FACTORY_BASE_COMMIT: "0123456789012345678901234567890123456789" }));
});

void test("every test runs, and one line says so, on a branch that was cut from none", () => {
	const repo = scratchRepo();
	repo.git("switch", "-q", "main");
	ranEverything(repo.check(["--reach"]));
});

void test("every test runs, and one line says so, on a branch made from its own copy on a remote", () => {
	const repo = scratchRepo();
	repo.git("update-ref", "refs/remotes/origin/shared", "HEAD");
	repo.git("branch", "-q", "shared", "origin/shared");
	repo.git("switch", "-q", "shared");
	ranEverything(repo.check(["--reach"]));
});

void test("test files run at most two at a time", () => {
	const { status, output, atOnce } = scratchRepo().check(["--reach"]);
	assert.equal(status, 0, output);
	assert.ok(atOnce <= 2, `${atOnce} test files ran at once`);
});

void test("the output names each picked test file and why it was picked", () => {
	const repo = scratchRepo();
	repo.write("bin/land", "#!/bin/sh\necho changed\n");
	repo.write("tests/alone.test.ts", testFile("alone", "changed"));
	const { status, output } = repo.check(["--reach"]);
	assert.equal(status, 0, output);
	assert.match(output, /tests\/names-land\.test\.ts: it names bin\/land/);
	assert.match(output, /tests\/alone\.test\.ts: it changed/);
	assert.match(output, /tests\/core-names\.test\.ts: it always runs/);
});

void test("with the option no full-check slot is taken", () => {
	const repo = scratchRepo();
	const { status, output } = repo.check(["--reach"]);
	assert.equal(status, 0, output);
	assert.equal(existsSync(join(repo.home, ".local", "share", "factory", "check-slots")), false);
});

void test("without the option every test file runs, under a full-check slot", () => {
	const repo = scratchRepo();
	const { status, output, ran } = repo.check([]);
	assert.equal(status, 0, output);
	assert.deepEqual(ran, everyTest);
	assert.equal(existsSync(join(repo.home, ".local", "share", "factory", "check-slots")), true);
});

void test("an option scripts/check does not know is refused before anything runs", () => {
	const { status, output, ran } = scratchRepo().check(["--raech"]);
	assert.equal(status, 2, output);
	assert.deepEqual(ran, []);
});
