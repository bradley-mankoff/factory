import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is the pm launcher given `update --extensions`, with stand-ins for pi and
// archon on PATH and temporary folders. The refresh moved to
// `factory update --extensions` (fac-as77.66.1), whose behaviour the tests in
// factory-update.test.ts prove at the installed factory command; here the old
// spelling only points to it. The stand-ins write down every call they receive, so
// a test reads that no pi and no archon ran, instead of looking inside the launcher.
const repoRoot = path.resolve(import.meta.dirname, "..");

type Harness = {
	outside: string;
	runPm: (cwd?: string) => { status: number | null; stdout: string; stderr: string };
	piCalls: () => Array<string>;
	archonCalls: () => Array<string>;
};

/** The lines a stand-in wrote to its log, or none when it never ran. */
function readLog(file: string): Array<string> {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

function makeHarness(): Harness {
	const root = fs.realpathSync(scratchDir("factory-pm-update-"));
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const outside = path.join(root, "outside");
	const bin = path.join(root, "bin");
	const factory = path.join(root, "factory");
	const piLog = path.join(root, "pi.log");
	const archonLog = path.join(root, "archon.log");

	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(path.join(factory, "project-manager"), { recursive: true });
	fs.mkdirSync(path.join(factory, "commands"), { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	fs.mkdirSync(outside, { recursive: true });
	spawnSync("git", ["init", "-q", "-b", "main", repo]);

	// The installed layout the launcher runs from: itself and its shorthand, and
	// the Factory's own pi beside them. Nothing else stands in the layout,
	// because the pointer line runs before the launcher reads a Profile, a repo
	// or either pi folder, so a file nothing reads here could only make an empty
	// pi or Archon log look proved by setup the seam never reached.
	for (const file of ["start", "pm"]) {
		fs.copyFileSync(path.join(repoRoot, "project-manager", file), path.join(factory, "project-manager", file));
	}

	// Stand-ins at the edge: the Factory's own pi and the pi and archon on PATH each
	// write down the call they were handed, so an empty log proves none of them ran.
	const piStub = `#!/bin/sh\nprintf '%s %s\\n' "$PI_CODING_AGENT_DIR" "$*" >> ${JSON.stringify(piLog)}\nexit 0\n`;
	fs.writeFileSync(path.join(factory, "commands", "pi"), piStub);
	fs.chmodSync(path.join(factory, "commands", "pi"), 0o755);
	fs.writeFileSync(path.join(bin, "pi"), piStub);
	fs.chmodSync(path.join(bin, "pi"), 0o755);
	fs.writeFileSync(path.join(bin, "archon"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(archonLog)}\nexit 0\n`);
	fs.chmodSync(path.join(bin, "archon"), 0o755);

	/** What the command reported: its exit code and its output. */
	type RunResult = { status: number | null; stdout: string; stderr: string };

	function runPm(cwd?: string): RunResult {
		const result = spawnSync(path.join(factory, "project-manager", "pm"), ["update", "--extensions"], {
			cwd: cwd ?? repo,
			encoding: "utf8",
			env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` },
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	return {
		outside,
		runPm,
		piCalls: () => readLog(piLog),
		archonCalls: () => readLog(archonLog),
	};
}

void test("pm update --extensions prints one line naming factory update --extensions, exits 2 and runs no pi and no archon", () => {
	const h = makeHarness();
	const result = h.runPm();

	assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
	const printed = `${result.stdout}${result.stderr}`.trim();
	assert.deepEqual(printed.split("\n"), [printed], "the pointer is one line");
	assert.match(printed, /factory update --extensions/, "the one line names the command that owns the refresh now");
	assert.deepEqual(h.piCalls(), [], "nothing is refreshed: no pi ran");
	assert.deepEqual(h.archonCalls(), [], "no Archon ran either");
});

void test("pm update --extensions points to factory update --extensions from outside any repo too", () => {
	const h = makeHarness();
	const result = h.runPm(h.outside);

	assert.equal(result.status, 2, `${result.stdout}${result.stderr}`);
	assert.match(`${result.stdout}${result.stderr}`, /factory update --extensions/, "the pointer works from any folder, before any repo check");
	assert.deepEqual(h.piCalls(), [], "nothing is refreshed outside a repo either");
	assert.deepEqual(h.archonCalls(), [], "no Archon ran outside a repo");
});
