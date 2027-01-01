/**
 * scripts/check --reach runs only the tests a change can reach. The seam is that command, run in a
 * scratch repo laid out like this one: each test file there writes its own name into a log, so a test
 * here reads which files ran and never asks scripts/reach itself. The linter is a stand-in that says
 * it ran. What this misses is how well the choice fits this repo's real tests, which the full check
 * on each Epic shows.
 *
 * A change to scripts/check, scripts/reach, scripts/check-reporter.mjs, bin/full-check,
 * bin/shared-deps, bin/factory_core/reads.py, bin/factory_core/landing.py or
 * tests/em.test.ts picks this file: the scratch repo copies scripts/check and scripts/reach
 * and the reporter whole, runs scripts/check through bin/full-check's slot with Node loading
 * that reporter, prepares its lint tools through bin/shared-deps, scripts/reach imports
 * factory_core.reads, and this file names bin/factory_core/landing.py and tests/em.test.ts
 * for the landing-module test described below.
 *
 * The sample programs, modules and fixtures below have invented names no file in this repo has
 * (bin/zorpland stands for a program like the real land), so a real change to a program they stand
 * for does not pick this test. The scratch repo copies bin and scripts whole and the samples stand
 * beside the real programs under those invented names, so no sample names a real folder inside
 * them — naming one would make every change in that folder pick this test.
 *
 * Two tests here do not use only the invented samples: the landing-module test copies the four
 * real landing tests and tests/em.test.ts into the scratch repo, commits them there, and changes
 * the landing module alone, so it reads whether scripts/reach lists those five by name; the
 * processor-time test runs the one line scripts/check prints that sum on, with a fixed times
 * file, because two whole checks never report the same times.
 *
 * A stand-in for Node writes down each test file it is handed, end as well as start, in every
 * test but the three that are about how Node itself runs files: how many run at once, every
 * file under no option, and a failing file's closing report. A handed file holding
 * `process.exit(1)` fails either one, as a failing test would fail Node. The report's own
 * findings — which file took longest — are asserted only where real Node and the real
 * reporter ran.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { scratchDir, trackScratch } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** What an ordinary sample waits for, over the counts in its log (`starts`, `ends` and `running` are their numbers, and `togetherPeak` the most ever running at one poll): at least `wanted` files running together at some poll — SAMPLE_HOLD_STARTS, three unless the test names fewer — with no new file started for a second since, so every file Node started together is in the log before any of them ends and a fourth or fifth cannot hide; or every file of its run started, SAMPLE_TOTAL, which the test names. After that second arm no file can start to join it, so it is what ends the last files of a run, which may never see that many running together once an earlier file of their wave has ended. */
const togetherOrAllStarted = "(total > 0 && starts >= total) || (togetherPeak >= wanted && Date.now() - lastStartAt >= 1000)";

/** A test file that notes when it starts and ends and holds `text` as the names it uses. Between them it waits until `condition` holds over those counts, polling the log it writes itself. A deadline — `deadlineMs`, ten seconds unless the sample waits across every wave — ends a wait whose condition can no longer hold because the files that would satisfy it are waiting for a slot this file's ending would free: only a broken concurrency reaches it, never a run that goes well, where the condition or, for an ordinary file, every file having started ends the wait. */
const sampleFile = (name: string, text: string, condition: string, deadlineMs = 10_000): string => `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
/* ${text} */
void test("${name}", async () => {
	const log = process.env.RAN ?? "";
	const wanted = Number(process.env.SAMPLE_HOLD_STARTS ?? "3");
	const total = Number(process.env.SAMPLE_TOTAL ?? "0");
	appendFileSync(log, "start ${name}\\n");
	const until = Date.now() + ${deadlineMs};
	let togetherPeak = 0;
	let lastStartCount = -1;
	let lastStartAt = Date.now();
	while (Date.now() < until) {
		const seen = existsSync(log) ? readFileSync(log, "utf8").split("\\n") : [];
		const starts = seen.filter((line) => line.startsWith("start ")).length;
		const ends = seen.filter((line) => line.startsWith("end ")).length;
		const running = starts - ends;
		if (running > togetherPeak) {togetherPeak = running;}
		if (starts !== lastStartCount) {lastStartCount = starts; lastStartAt = Date.now();}
		if (${condition}) {break;}
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	appendFileSync(log, "end ${name}\\n");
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
	alone: "names no file here, though it holds the words zorpland and start",
	"names-samplecheck": `spawn("sample-check")`,
	"names-zorpland": `"bin/zorpland"`,
	"joins-zorpland": `join(repo, "bin", "zorpland")`,
	"joins-zorpland-to-bin": "`${bin}/zorpland`",
	"names-zorpfinish": `spawn("zorpfinish")`,
	"uses-sample-stand": `from "./fixtures/sample-stand.ts"`,
	"uses-sample-home": `from "./fixtures/sample-home.ts"`,
	"reads-samplesetup": `join(repoRoot, "SAMPLESETUP.md")`,
	"imports-dotted": "from samplecore.sampled import read",
	"imports-page-server": "import samplecore.samplepage.sampleserver",
	"imports-several": "from samplecore import sampleasked, samplequiet as still, sampled, sampleruns",
	"imports-on-lines": "from samplecore import (\n    sampleasked,\n    sampled,\n)",
	"imports-others": "from samplecore import sampleasked, samplequiet as sampled; sampled.read()",
	"names-bin": `join(repoRoot, "bin")`,
	"names-samplecore-folder": `join(repoRoot, "bin", "samplecore")`,
	"names-samplepage-folder": "bin/samplecore/samplepage/",
	"aaa-slow": "",
};

const always = ["core-names", "flows-marker", "instructions", "prompt-arguments", "skills", "version-set"];

const everyTest = Object.keys(testTexts).sort();

/** The closing report in a check's output: from its slowest-files line to the end, without the picked-files lines the harness joins on from its other stream. */
const closingLines = (output: string): Array<string> => {
	const lines = output.split("\n");
	const at = lines.findIndex((line) => line.includes("five slowest test files"));

	return lines.slice(at).filter((line) => line !== "" && !line.startsWith("reach:"));
};

/** How many of the closing report's lines name a test file with its time. */
const namedSlowest = (output: string): number => closingLines(output).filter((line) => /^check: tests\/[^ ]+\.test\.ts \(\d+ms\)$/.test(line)).length;

type Repo = {
	dir: string;
	home: string;
	git: (...args: Array<string>) => string;
	write: (path: string, text: string) => void;
	commit: () => string;
	check: (options: Array<string>, env?: NodeJS.ProcessEnv) => { status: number | null; output: string; ran: Array<string>; atOnce: number };
};

/** Stands in for Node's test runner: it writes down each test file it is handed, as one that starts and ends at once. What Node would report about those files — their durations above all — it does not stand in for. */
const runnerStandIn = [
	"#!/bin/sh",
	"fail=0",
	'for arg in "$@"; do',
	'\tcase "$arg" in',
	"\t\t*.test.ts|*.test.mjs)",
	"\t\t\tname=${arg##*/}; name=${name%.test.ts}; name=${name%.test.mjs}",
	"\t\t\tprintf 'start %s\\n' \"$name\" >> \"${RAN:-/dev/null}\"",
	"\t\t\tprintf 'end %s\\n' \"$name\" >> \"${RAN:-/dev/null}\"",
	"\t\t\tif grep -q 'process\\.exit(1)' \"$arg\"; then fail=1; fi ;;",
	"\tesac",
	"done",
	'exit "$fail"',
	"",
].join("\n");

/** A repo laid out like this one, with one commit on main and `work` cut from it and checked out. Its test files are
 * run by Node only where a test asks how Node runs them, because twenty starts of Node cost more than all the rest. */
const scratchRepo = ({ realNode = false, cores = 10 } = {}): Repo => {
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
	// The cores the stand-in sysctl names, so a check that runs a third of them at a time runs three files at once on ten and, clamped, two on three, on any Mac.
	writeFileSync(join(stubs, "sysctl"), `#!/bin/sh\necho ${cores}\n`, { mode: 0o755 });

	if (!realNode) {writeFileSync(join(stubs, "node"), runnerStandIn, { mode: 0o755 });}

	for (const path of ["bin", "scripts"]) {
		cpSync(join(root, path), join(dir, path), { recursive: true, filter: (from) => !from.endsWith("__pycache__") });
	}

	program("node_modules/.bin/oxlint", "#!/bin/sh\necho 'the linter ran'\n");
	write(".gitignore", "node_modules\n__pycache__/\n");
	program("bin/zorpland", "#!/bin/sh\necho zorpland\n");
	program("bin/zorpfinish", "#!/bin/sh\nbin/zorpland\n");
	program("bin/sample-check", "#!/bin/sh\necho sample-check\n");
	write("bin/samplecore/sampled.py", "read = 1\n");
	write("bin/samplecore/sampleasked.py", "sampleasked = None\n");
	write("bin/samplecore/samplequiet.py", "samplequiet = None\n");
	write("bin/samplecore/sampleruns.py", "sampleruns = None\n");
	write("bin/samplecore/samplepage/sampleserver.py", "");
	write("bin/samplecore/samplepage/samplepage.js", "// a sample page\n");
	write("SAMPLESETUP.md", "How to set it up.\n");
	write("tests/fixtures/sample-stand.ts", "export const sampleStand = 1;\n");
	write("tests/fixtures/sample-home.ts", `export { sampleStand } from "./sample-stand.ts";\n`);

	// aaa-slow is alphabetically first, so Node starts it in the first wave, and it waits until every other sample has ended, so its file takes longest however the Mac is loaded; its deadline spans every wave.
	for (const [name, text] of Object.entries(testTexts)) {write(`tests/${name}.test.ts`, name === "aaa-slow" ? sampleFile(name, text, `ends >= ${Object.keys(testTexts).length - 1}`, 30_000) : sampleFile(name, text, togetherOrAllStarted));}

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
	assert.deepEqual(reachedBy("tests/alone.test.ts", sampleFile("alone", "changed", togetherOrAllStarted)), ["alone"]);
});

void test("a test file that names a changed program runs", () => {
	assert.deepEqual(reachedBy("bin/sample-check", "#!/bin/sh\necho changed\n"), ["names-samplecheck"]);
});

void test("a test file that uses a changed fixture runs, through another fixture too", () => {
	assert.deepEqual(reachedBy("tests/fixtures/sample-stand.ts", "export const sampleStand = 2;\n"), ["uses-sample-home", "uses-sample-stand"]);
});

void test("a program named by a common word picks the tests that name it with its folder, however they write it, and neither one that holds the word nor one that names a program using it", () => {
	assert.deepEqual(reachedBy("bin/zorpland", "#!/bin/sh\necho changed\n"), ["joins-zorpland", "joins-zorpland-to-bin", "names-zorpland"]);
});

void test("a changed Python module picks the tests that import it, by its dotted name or among several names", () => {
	assert.deepEqual(
		reachedBy("bin/samplecore/sampled.py", "read = None\n").filter((name) => name.startsWith("imports-")),
		["imports-dotted", "imports-on-lines", "imports-several"],
	);
});

void test("a changed file picks the tests that name the folder it stands directly in, and not one further up", () => {
	assert.deepEqual(reachedBy("bin/samplecore/samplepage/samplepage.js", "// changed\n"), ["names-samplepage-folder"]);
	assert.deepEqual(reachedBy("bin/samplecore/sampleplace.py", "changed = 1\n"), ["names-samplecore-folder"]);
});

void test("a changed Markdown file at the root picks nothing by itself", () => {
	assert.deepEqual(reachedBy("SAMPLESETUP.md", "Changed.\n"), []);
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
	repo.write("bin/sample-check", "#!/bin/sh\necho before the base\n");
	const base = repo.commit();
	repo.write("bin/zorpland", "#!/bin/sh\necho committed\n");
	repo.commit();
	repo.write("tests/alone.test.ts", sampleFile("alone", "uncommitted", togetherOrAllStarted));
	repo.write("tests/new.test.ts", sampleFile("new", "untracked", togetherOrAllStarted));
	renameSync(join(repo.dir, "tests/fixtures/sample-home.ts"), join(repo.dir, "elsewhere.ts"));

	const { status, output, ran } = repo.check(["--reach"], { FACTORY_BASE_COMMIT: base });
	assert.equal(status, 0, output);
	assert.deepEqual(ran, [...always, "alone", "joins-zorpland", "joins-zorpland-to-bin", "names-zorpland", "new", "uses-sample-home"].sort());
});

void test("by hand, changed means since this branch left the branch it was cut from, also after that one was merged in", () => {
	const repo = scratchRepo();
	repo.write("bin/zorpland", "#!/bin/sh\necho committed\n");
	repo.commit();
	repo.git("switch", "-q", "main");
	repo.write("bin/sample-check", "#!/bin/sh\necho someone else's\n");
	repo.commit();
	repo.git("switch", "-q", "work");
	const wanted = [...always, "joins-zorpland", "joins-zorpland-to-bin", "names-zorpland"].sort();
	assert.deepEqual(repo.check(["--reach"]).ran, wanted);

	repo.git("merge", "-q", "--no-edit", "main");
	assert.deepEqual(repo.check(["--reach"]).ran, wanted);
});

void test("a branch cut from wherever its checkout stood is compared with the commit it began at", () => {
	const repo = scratchRepo();
	repo.write("bin/sample-check", "#!/bin/sh\necho of the first branch\n");
	repo.commit();
	repo.git("switch", "-q", "-c", "second");
	repo.write("bin/zorpland", "#!/bin/sh\necho of the second\n");
	repo.commit();
	assert.deepEqual(repo.check(["--reach"]).ran, [...always, "joins-zorpland", "joins-zorpland-to-bin", "names-zorpland"].sort());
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

void test("with --reach test files run three at a time on ten cores, a third of them and never fewer than two", () => {
	const ten = scratchRepo({ realNode: true }).check(["--reach"], { SAMPLE_TOTAL: String(always.length) });
	assert.equal(ten.status, 0, ten.output);
	assert.equal(ten.atOnce, 3, `${ten.atOnce} test files ran at once on ten cores`);
	assert.equal(namedSlowest(ten.output), 5, "five slowest test files are named under --reach too");

	const three = scratchRepo({ realNode: true, cores: 3 }).check(["--reach"], { SAMPLE_HOLD_STARTS: "2", SAMPLE_TOTAL: String(always.length) });
	assert.equal(three.status, 0, three.output);
	assert.equal(three.atOnce, 2, `${three.atOnce} test files ran at once on three cores`);
});

void test("the output names each picked test file and why it was picked", () => {
	const repo = scratchRepo();
	repo.write("bin/zorpland", "#!/bin/sh\necho changed\n");
	repo.write("tests/alone.test.ts", sampleFile("alone", "changed", togetherOrAllStarted));
	const { status, output } = repo.check(["--reach"]);
	assert.equal(status, 0, output);
	assert.match(output, /tests\/names-zorpland\.test\.ts: it names bin\/zorpland/);
	assert.match(output, /tests\/alone\.test\.ts: it changed/);
	assert.match(output, /tests\/core-names\.test\.ts: it always runs/);
});

void test("with the option no full-check slot is taken", () => {
	const repo = scratchRepo();
	const { status, output } = repo.check(["--reach"]);
	assert.equal(status, 0, output);
	assert.equal(existsSync(join(repo.home, ".local", "share", "factory", "check-slots")), false);
});

void test("a failing test still closes with the report, and the check keeps its failing status", () => {
	const repo = scratchRepo({ realNode: true });
	repo.write("tests/alone.test.ts", `${sampleFile("alone", "changed, so it runs", togetherOrAllStarted)}\nprocess.exit(1);\n`);
	// alone exits at the top level, before its test body can log a start, so the log holds six starts: SAMPLE_TOTAL counts the files that log.
	const { status, output } = repo.check(["--reach"], { SAMPLE_TOTAL: String(always.length) });
	assert.equal(status, 1, output);
	const lines = closingLines(output);
	assert.match(lines.join("\n"), /five slowest test files.*can share one/);
	assert.equal(namedSlowest(output), 5, "five slowest test files are named after a failure");
	assert.match(lines.at(-1) ?? "", /check: processor time: [0-9.]+s/);
});

void test("without the option every test file runs, under a full-check slot", () => {
	const repo = scratchRepo({ realNode: true });
	const { status, output, ran } = repo.check([], { SAMPLE_TOTAL: String(everyTest.length) });
	assert.equal(status, 0, output);
	assert.deepEqual(ran, everyTest);
	assert.equal(existsSync(join(repo.home, ".local", "share", "factory", "check-slots")), true);

	const lines = closingLines(output);
	assert.match(lines.join("\n"), /five slowest test files.*can share one/);
	assert.equal(namedSlowest(output), 5, "five slowest test files are named");
	assert.match(lines[lines.findIndex((line) => line.includes("five slowest")) + 1], /tests\/aaa-slow\.test\.ts \(\d+ms\)/, "the slowest file is the one that ended last");
	assert.match(lines.join("\n"), /check: processor time: [0-9.]+s/);
});

void test("a check that cannot remove an ended check's folder says nothing about it and ends with its closing report", () => {
	// The folder an ended check left holds a file with the user-immutable flag, which rm may
	// not delete, so the start sweep meets it and cannot take it. The next check removes it
	// once the flag is cleared, so nobody can use the sweep's message; the check prints
	// nothing about it and ends with its closing report. The flag is cleared again in the
	// finally, so the folder goes however the check went.
	const repo = scratchRepo();
	// A holder made directly in the folder above this run's topmost check parent, as
	// tests/scratch.test.ts makes one: a simulated outer $TMPDIR rooted under this run's
	// own check parent has that live check above it, and the sweep steps out beside that
	// one instead of sweeping the simulated folder.
	let above = tmpdir();

	while (/^factory-check-\d+-/.test(basename(above))) {above = dirname(above);}

	const holder = trackScratch(mkdtempSync(join(above, "factory-check-reach-tmp-")));
	const outerTmp = join(holder, "tmp");
	mkdirSync(outerTmp, { recursive: true });
	const dead = join(outerTmp, "factory-check-999999-seeded0");
	mkdirSync(dead);
	const locked = join(dead, "locked");
	writeFileSync(locked, "left by a check that has ended\n");
	assert.equal(spawnSync("chflags", ["uchg", locked]).status, 0, "the file takes the user-immutable flag rm may not delete");

	try {
		const { status, output } = repo.check(["--reach"], { TMPDIR: outerTmp });
		assert.equal(status, 0, output);
		assert.doesNotMatch(output, /rm:/, "the check says nothing about the folder it could not remove");
		assert.doesNotMatch(output, /Directory not empty|Operation not permitted/, "no part of rm's refusal reaches the output");
		assert.match(closingLines(output).at(-1) ?? "", /check: processor time: [0-9.]+s/, "the closing report is the last thing the check prints");
	} finally {
		spawnSync("chflags", ["nouchg", locked]);
		rmSync(holder, { recursive: true, force: true });
	}
});

void test("a change to the landing module alone lists the tests that name it", () => {
	const repo = scratchRepo();
	const namingLanding = ["land-epic", "land-promote", "land-resolver", "factory-acted", "em"];

	for (const name of namingLanding) {copyFileSync(join(root, "tests", `${name}.test.ts`), join(repo.dir, "tests", `${name}.test.ts`));}

	// Committed first, so the copies count as standing here and not as changed: what changed since this base is the landing module alone.
	const base = repo.commit();
	repo.write("bin/factory_core/landing.py", "# changed\n");

	const { status, output, ran } = repo.check(["--reach"], { FACTORY_BASE_COMMIT: base });

	assert.equal(status, 0, output);

	for (const name of namingLanding) {assert.ok(ran.includes(name), `${name}.test.ts is listed for a landing-module change alone (ran: ${ran.join(", ")})`);}
});

void test("the processor-time line holds a decimal point and the same sum under a comma-decimal language as under C, for the same times", () => {
	const line = readFileSync(join(root, "scripts", "check"), "utf8").split("\n").find((each) => each.includes('printf "check: processor time:')) ?? "";
	assert.notEqual(line, "", "scripts/check prints its processor time on one line this test can run");
	const timesPath = join(scratchDir("factory-processor-time-"), "times");
	const command = line.trim().replace('"$factory_check_tmp/times"', JSON.stringify(timesPath));
	assert.notEqual(command, line.trim(), "the line reads the times file this test substitutes");

	// 1.250, 0.250, 2.500 and 0.500 seconds: a sum of 4.500 seconds, written with a point as this Mac's shell writes it and with a comma as another shell writes it.
	for (const contents of ["0m1.250s 0m0.250s\n0m2.500s 0m0.500s\n", "0m1,250s 0m0,250s\n0m2,500s 0m0,500s\n"]) {
		writeFileSync(timesPath, contents);

		for (const locale of ["C", "de_DE.UTF-8"]) {
			const done = spawnSync("sh", ["-c", command], { encoding: "utf8", env: { ...process.env, LC_ALL: locale } });
			assert.equal(done.status, 0, done.stderr);
			assert.equal(done.stdout, "check: processor time: 4.500s\n", `under ${locale} for times ${JSON.stringify(contents)}`);
		}
	}
});

void test("an option scripts/check does not know is refused before anything runs", () => {
	const { status, output, ran } = scratchRepo().check(["--raech"]);
	assert.equal(status, 2, output);
	assert.deepEqual(ran, []);
});
