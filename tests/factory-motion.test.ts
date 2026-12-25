/**
 * `factory motion` (fac-as77.135.1): which projects hold a place under the Mac's project
 * limit, why each holds one, how many that is, the limit and how many places are free, so
 * the GM sets going only as many projects as there are free places. The seam is the factory
 * command, run against a temporary HOME with stand-ins at the system's edges only: a
 * stand-in herdr answering `pane list` from a fixture, a stand-in Archon answering each
 * project's Runs and the registered projects (every Run for a folder it has not registered,
 * the way real Archon answers there), and a stand-in bd that refuses, because motion reads
 * no Beads. A test reads only what the command printed and its exit status.
 */
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");

/** One herdr pane as `herdr pane list` prints it. */
type Pane = {
	label: string;
	agent?: string;
	agent_status?: string;
	cwd?: string;
	pane_id?: string;
};

/** One Archon Run row as `archon workflow runs --json` prints it. */
type Run = {
	id: string;
	status: string;
	codebase_id?: string;
	codebase_name?: string;
	working_path?: string;
};

/** The JSON values a parsed response body can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

type JsonRecord = Record<string, JsonValue>;

function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a text value parsed as JSON before the test reads it. */
function isText(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a number value parsed as JSON before the test reads it. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** A guard that checks a boolean value parsed as JSON before the test reads it. */
function isBoolean(value: unknown): value is boolean {
	return typeof value === "boolean";
}

/** A guard that checks a text-or-nothing value parsed as JSON before the test reads it. */
function isTextOrNothing(value: unknown): value is string | null {
	return typeof value === "string" || value === null;
}

/** A guard that checks a number-or-nothing value parsed as JSON before the test reads it. */
function isNumberOrNothing(value: unknown): value is number | null {
	return typeof value === "number" || value === null;
}

/** A guard that checks a list of text values parsed as JSON before the test reads it. */
function isTextList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isText);
}

/** One holder entry in `factory motion --json`. */
type Holder = {
	project: string;
	reasons: Array<string>;
	in_motion: boolean;
	epic_managers_up: number;
	runs_in_motion: number;
};

/** `factory motion --json` as a reader takes it. */
type MotionJson = {
	projects: Array<Holder>;
	count: number;
	in_motion_count: number;
	limit: number | null;
	free: number | null;
	invalid_value: string | null;
};

/** A guard that checks one holder in `factory motion --json` before the test reads it. */
function isHolder(value: unknown): value is Holder {
	return (
		isRecord(value) &&
		isText(value.project) &&
		isTextList(value.reasons) &&
		isBoolean(value.in_motion) &&
		isNumber(value.epic_managers_up) &&
		isNumber(value.runs_in_motion)
	);
}

/** A guard that checks `factory motion --json` before the test reads it. */
function isMotionJson(value: unknown): value is MotionJson {
	return (
		isRecord(value) &&
		Array.isArray(value.projects) &&
		value.projects.every(isHolder) &&
		isNumber(value.count) &&
		isNumber(value.in_motion_count) &&
		isNumberOrNothing(value.limit) &&
		isNumberOrNothing(value.free) &&
		isTextOrNothing(value.invalid_value)
	);
}

/** `factory motion --json`, parsed once at the boundary the command answers on. */
const motionJsonOf = (body: string): MotionJson => {
	const parsed: unknown = JSON.parse(body);

	if (!isMotionJson(parsed)) {
		throw new Error("factory motion did not answer with the holders, the count, the limit and the free places");
	}

	return parsed;
};

type Machine = {
	dir: string;
	home: string;
	/** One scratch project folder, as the projects file would name it. */
	scratch: (name: string) => string;
	/** The folder an Epic Manager or Epic Owner for this Epic stands in, under the scratch home. */
	epicDir: (project: string, epic: string) => string;
	setProjects: (repos: Array<string>) => void;
	setProfile: (text: string) => void;
	setPanes: (panes: Array<Pane>) => void;
	failPanes: () => void;
	/** Archon's Runs for one project folder, as its list there answers. */
	setRuns: (project: string, runs: Array<Run>) => void;
	/** The Runs Archon lists for a folder it has not registered: every project's Runs. */
	setAllRuns: (runs: Array<Run>) => void;
	/** The projects Archon has registered, by their folders. */
	setRegistrations: (repos: Array<string>) => void;
	failRuns: () => void;
	/** Archon answers the Runs with an error object and exit 0, holding no list of Runs. */
	answerRunsWithErrorObject: () => void;
	run: (args?: Array<string>) => { status: number | null; stdout: string; stderr: string };
};

/** The stand-in `herdr`: answers `pane list` from its fixture; fails when its state says so. */
const herdrStub = `#!/bin/sh
[ -e "$MOTION_HERDR_DIR/fail" ] && { echo "herdr: could not read panes" >&2; exit 1; }
case "$1 $2" in
	"pane list") cat "$MOTION_HERDR_DIR/panes.json" ;;
	*) echo "herdr: unexpected call" >&2; exit 1 ;;
esac
`;

/** The stand-in `archon`: each folder's Runs from its fixture, every Run for a folder with
 * none of its own (the way real Archon answers an unregistered folder), the fixture kept
 * to the status and limit asked for, as real Archon keeps them, and the registered
 * projects; fails when its state says so. */
const archonStub = `#!/bin/sh
[ -e "$MOTION_ARCHON_DIR/fail" ] && { echo "archon: could not read Runs" >&2; exit 1; }
case "$1 $2" in
	"project list") cat "$MOTION_ARCHON_DIR/projects.json" ;;
	"workflow runs")
		[ -e "$MOTION_ARCHON_DIR/error-object" ] && { printf '{"error":"db locked"}\n'; exit 0; }
		f="$MOTION_ARCHON_DIR/runs/$(basename "$PWD").json"
		[ -f "$f" ] || f="$MOTION_ARCHON_DIR/runs/all.json"
		[ -f "$f" ] || { printf '{"runs":[]}\n'; exit 0; }
		python3 -c '
import json, sys
path_arg, args = sys.argv[1], sys.argv[2:]
runs = json.load(open(path_arg))["runs"]
status = None
limit = None
i = 0
while i < len(args):
    if args[i] == "--status" and i + 1 < len(args):
        status = args[i + 1]
        i += 2
        continue
    if args[i] == "--limit" and i + 1 < len(args):
        limit = int(args[i + 1])
        i += 2
        continue
    i += 1
if status is not None:
    runs = [r for r in runs if isinstance(r, dict) and r.get("status") == status]
if limit is not None:
    runs = runs[:limit]
print(json.dumps({"runs": runs}))
' "$f" "$@"
		exit 0 ;;
	*) printf '{}\\n' ;;
esac
`;

/** The stand-in `bd`: motion reads no Beads, so it refuses every read. */
const bdStub = `#!/bin/sh
echo "bd: the stand-in bd was not meant to be read" >&2
exit 1
`;

const makeMachine = (): Machine => {
	const dir = scratchDir("factory-motion-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const herdrDir = join(dir, "herdr-state");
	const archonDir = join(dir, "archon-state");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(bin, { recursive: true });
	mkdirSync(herdrDir, { recursive: true });
	mkdirSync(join(archonDir, "runs"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), "");
	writeFileSync(join(herdrDir, "panes.json"), `${JSON.stringify({ result: { panes: [] } })}\n`);
	writeFileSync(join(archonDir, "projects.json"), `${JSON.stringify({ projects: [] })}\n`);
	writeFileSync(join(bin, "herdr"), herdrStub, { mode: 0o755 });
	writeFileSync(join(bin, "archon"), archonStub, { mode: 0o755 });
	writeFileSync(join(bin, "bd"), bdStub, { mode: 0o755 });

	// No inherited HERDR_ variable reaches bin/factory: a Run inherits its Manager's
	// pane id, and the stand-ins above must be the only herdr and Archon answered.
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` };

	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}

	delete env.BEADS_DIR;
	delete env.FACTORY_PM_AGENT;
	env.MOTION_HERDR_DIR = herdrDir;
	env.MOTION_ARCHON_DIR = archonDir;

	const profilePath = join(home, ".config", "factory", "profile");

	return {
		dir,
		home,
		scratch: (name: string): string => {
			const repo = join(dir, name);
			mkdirSync(repo, { recursive: true });
			execFileSync("git", ["init", "-q", "-b", "main", repo]);

			return repo;
		},
		epicDir: (project: string, epic: string): string => {
			const folder = join(home, ".local", "share", "factory", "epics", project, epic);
			mkdirSync(folder, { recursive: true });

			return folder;
		},
		setProjects: (repos: Array<string>) => {
			writeFileSync(join(home, ".config", "factory", "projects"), repos.map((repo) => `${repo}\n`).join(""));
		},
		setProfile: (text: string) => {
			writeFileSync(profilePath, text);
		},
		setPanes: (panes: Array<Pane>) => {
			writeFileSync(join(herdrDir, "panes.json"), `${JSON.stringify({ result: { panes } })}\n`);
		},
		failPanes: () => {
			writeFileSync(join(herdrDir, "fail"), "fail\n");
		},
		setRuns: (project: string, runs: Array<Run>) => {
			writeFileSync(join(archonDir, "runs", `${project}.json`), `${JSON.stringify({ runs })}\n`);
		},
		setAllRuns: (runs: Array<Run>) => {
			writeFileSync(join(archonDir, "runs", "all.json"), `${JSON.stringify({ runs })}\n`);
		},
		setRegistrations: (repos: Array<string>) => {
			writeFileSync(join(archonDir, "projects.json"), `${JSON.stringify({
				projects: repos.map((repo) => ({
					id: `codebase-${repo.split("/").pop()}`,
					name: `bradley-mankoff/${repo.split("/").pop()}`,
					default_cwd: repo,
				})),
			})}\n`);
		},
		failRuns: () => {
			writeFileSync(join(archonDir, "fail"), "fail\n");
		},
		answerRunsWithErrorObject: () => {
			writeFileSync(join(archonDir, "error-object"), "error\n");
		},
		run: (args: Array<string> = ["motion"]) =>
			spawnSync(factoryCommand, args, { cwd: home, encoding: "utf8", env }),
	};
};

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (body: (machine: Machine) => void): void => {
	const machine = makeMachine();

	try {
		body(machine);
	} finally {
		rmSync(machine.dir, { recursive: true, force: true });
	}
};

/** An Epic Manager pane standing in its Epic's folder, up with its agent in it. */
const emPane = (machine: Machine, project: string, epic: string, overrides: Partial<Pane> = {}): Pane => ({
	label: `em-${project}-${epic}`,
	agent: "pi",
	agent_status: "idle",
	cwd: machine.epicDir(project, epic),
	pane_id: `w1:em-${project}`,
	...overrides,
});

/** A Project Manager pane for a project, idle at its prompt unless told otherwise. */
const pmPane = (repo: string, overrides: Partial<Pane> = {}): Pane => ({
	label: `pm-${repo.split("/").pop()}`,
	agent: "pi",
	agent_status: "idle",
	cwd: repo,
	pane_id: `w1:pm-${repo.split("/").pop()}`,
	...overrides,
});

/** An Epic Owner pane standing in its Epic's folder. */
const eoPane = (machine: Machine, project: string, epic: string, overrides: Partial<Pane> = {}): Pane => ({
	label: `eo-${project}-${epic}`,
	agent: "pi",
	agent_status: "idle",
	cwd: machine.epicDir(project, epic),
	pane_id: `w1:eo-${project}`,
	...overrides,
});

/** A running Run of a registered project, told apart by its registration. */
const runningRun = (repo: string, id: string): Run => ({
	id,
	status: "running",
	codebase_id: `codebase-${repo.split("/").pop()}`,
	codebase_name: `bradley-mankoff/${repo.split("/").pop()}`,
	working_path: repo,
});

void test("motion prints the projects holding a place and why, the count, the limit and the free places", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		const beta = machine.scratch("beta");
		machine.setProjects([alpha, beta]);
		machine.setProfile("PM_MODEL=chain/pm\n");
		machine.setRegistrations([alpha, beta]);
		machine.setRuns("alpha", []);
		machine.setRuns("beta", [runningRun(beta, "run-beta-1")]);
		machine.setPanes([emPane(machine, "alpha", "fac-1"), pmPane(beta)]);

		const result = machine.run();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /^alpha — .*Epic Manager is up/m, "alpha holds a place because an Epic Manager is up");
		assert.match(result.stdout, /^beta — .*Run is running/m, "beta holds a place because a Run is running");
		assert.match(result.stdout, /2 projects hold a place/, "it counts the projects holding a place");
		assert.match(result.stdout, /limit is 4/, "with MAX_PROJECTS missing the limit is 4");
		assert.match(result.stdout, /2 places are free/, "two of the four places are free");
	});
});

void test("motion --json gives the same facts for a program", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		const beta = machine.scratch("beta");
		machine.setProjects([alpha, beta]);
		machine.setProfile("PM_MODEL=chain/pm\n");
		machine.setRegistrations([alpha, beta]);
		machine.setRuns("alpha", []);
		machine.setRuns("beta", [runningRun(beta, "run-beta-1")]);
		machine.setPanes([emPane(machine, "alpha", "fac-1"), pmPane(beta)]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["alpha", "beta"], "the holders are alpha and beta");
		assert.deepEqual(parsed.projects[0]?.reasons, ["an Epic Manager is up"], "alpha's reason is its Epic Manager");
		assert.deepEqual(parsed.projects[1]?.reasons, ["a Run is running"], "beta's reason is its running Run");
		assert.equal(parsed.count, 2, "two projects hold a place");
		assert.equal(parsed.in_motion_count, 2, "both holders are in motion");
		assert.equal(parsed.limit, 4, "the limit defaults to 4");
		assert.equal(parsed.free, 2, "two places are free");
		assert.equal(parsed.invalid_value, null, "no wrong value is named");
	});
});

void test("a positive whole MAX_PROJECTS is the limit", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=2\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([emPane(machine, "alpha", "fac-1")]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.equal(parsed.limit, 2, "the Profile's number is the limit");
		assert.equal(parsed.free, 1, "one of the two places is free");
	});
});

void test("MAX_PROJECTS=none means there is no limit", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=none\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([emPane(machine, "alpha", "fac-1")]);

		const text = machine.run();
		assert.equal(text.status, 0, text.stderr || text.stdout);
		assert.match(text.stdout, /there is no limit/i, "the text form says there is no limit");
		assert.doesNotMatch(text.stdout, /places? (are|is) free/, "with no limit no number of free places is given");

		const result = machine.run(["motion", "--json"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.equal(parsed.limit, null, "none is no limit in the JSON form too");
		assert.equal(parsed.free, null, "and no number of free places");
		assert.equal(parsed.count, 1, "alpha still holds its place");
	});
});

void test("an empty MAX_PROJECTS means there is no limit", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([emPane(machine, "alpha", "fac-1")]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.equal(parsed.limit, null, "an explicitly empty value is no limit");
		assert.equal(parsed.free, null, "and no number of free places");
	});
});

void test("a mistyped MAX_PROJECTS counts as 4 and is named with what is allowed", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=abc\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([emPane(machine, "alpha", "fac-1")]);

		const text = machine.run();
		assert.equal(text.status, 0, text.stderr || text.stdout);
		assert.match(text.stdout, /MAX_PROJECTS is 'abc'/, "the text form names the wrong value");
		assert.match(text.stdout, /positive whole number or none/, "and says what a value may be");
		assert.match(text.stdout, /limit is 4/, "the wrong value counts as 4");

		const result = machine.run(["motion", "--json"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.equal(parsed.limit, 4, "the JSON form counts the wrong value as 4 too");
		assert.equal(parsed.invalid_value, "abc", "and names the wrong value for a program");
	});
});

void test("a paused Run holds a place", () => {
	onMac((machine) => {
		const gamma = machine.scratch("gamma");
		machine.setProjects([gamma]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([gamma]);
		machine.setRuns("gamma", [{ ...runningRun(gamma, "run-gamma-1"), status: "paused" }]);
		machine.setPanes([]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["gamma"], "gamma holds a place");
		assert.deepEqual(parsed.projects[0]?.reasons, ["a Run is paused"], "because a Run is paused");
		assert.equal(parsed.projects[0]?.in_motion, true, "a paused Run is in motion");
	});
});

void test("a paused Run behind 100 newer finished Runs still holds a place", () => {
	onMac((machine) => {
		const gamma = machine.scratch("gamma");
		machine.setProjects([gamma]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([gamma]);

		const finished = Array.from({ length: 100 }, (_unused, index) => ({
			...runningRun(gamma, `run-gamma-done-${index + 1}`),
			status: "completed",
		}));

		machine.setRuns("gamma", [...finished, { ...runningRun(gamma, "run-gamma-paused-old"), status: "paused" }]);
		machine.setPanes([]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["gamma"], "gamma holds a place for its long-paused Run");
		assert.deepEqual(parsed.projects[0]?.reasons, ["a Run is paused"], "because a Run is paused");
		assert.equal(parsed.projects[0]?.runs_in_motion, 1, "the one paused Run counts, the 100 finished Runs do not");
	});
});

void test("a working Project Manager alone holds a place, though nothing is in motion", () => {
	onMac((machine) => {
		const beta = machine.scratch("beta");
		machine.setProjects([beta]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([beta]);
		machine.setRuns("beta", []);
		machine.setPanes([pmPane(beta, { agent_status: "working" })]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["beta"], "beta holds a place");
		assert.deepEqual(parsed.projects[0]?.reasons, ["the Project Manager is working"], "because its Project Manager is working");
		assert.equal(parsed.projects[0]?.in_motion, false, "a working Project Manager alone is not in motion");
		assert.equal(parsed.in_motion_count, 0, "so nothing is in motion");
	});
});

void test("an idle Project Manager alone holds nothing", () => {
	onMac((machine) => {
		const beta = machine.scratch("beta");
		machine.setProjects([beta]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([beta]);
		machine.setRuns("beta", []);
		machine.setPanes([pmPane(beta, { agent_status: "idle" })]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects, [], "no project holds a place");
		assert.equal(parsed.count, 0, "the count is zero");
		assert.equal(parsed.free, 4, "every place is free");
	});
});

void test("a working Epic Owner alone holds a place", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([eoPane(machine, "alpha", "fac-1", { agent_status: "working" })]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["alpha"], "alpha holds a place");
		assert.deepEqual(parsed.projects[0]?.reasons, ["an Epic Owner is working"], "because an Epic Owner is working");
		assert.equal(parsed.projects[0]?.in_motion, false, "a working Epic Owner alone is not in motion");
	});
});

void test("Runs listed for an unregistered folder do not count for the wrong project", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		const gamma = machine.scratch("gamma");
		machine.setProjects([alpha, gamma]);
		machine.setProfile("MAX_PROJECTS=4\n");
		// Only alpha is registered; Archon lists every project's Runs for gamma's folder.
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", [runningRun(alpha, "run-alpha-1")]);
		machine.setAllRuns([runningRun(alpha, "run-alpha-1")]);
		machine.setPanes([]);

		const result = machine.run(["motion", "--json"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.deepEqual(parsed.projects.map((entry) => entry.project), ["alpha"], "only alpha holds a place; gamma's listed Runs are alpha's");
		assert.equal(parsed.count, 1, "the other project's Run counts once, for its own project");
	});
});

void test("a count above the limit gives zero free places", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		const beta = machine.scratch("beta");
		machine.setProjects([alpha, beta]);
		machine.setProfile("MAX_PROJECTS=1\n");
		machine.setRegistrations([alpha, beta]);
		machine.setRuns("alpha", []);
		machine.setRuns("beta", [runningRun(beta, "run-beta-1")]);
		machine.setPanes([emPane(machine, "alpha", "fac-1")]);

		const text = machine.run();
		assert.equal(text.status, 0, text.stderr || text.stdout);
		assert.match(text.stdout, /2 projects hold a place/, "both projects hold a place over the limit");
		assert.match(text.stdout, /no places are free/, "over the limit no place is free");

		const result = machine.run(["motion", "--json"]);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const parsed = motionJsonOf(result.stdout);
		assert.equal(parsed.count, 2, "the count stays above the limit");
		assert.equal(parsed.free, 0, "and the free places are zero, never negative");
	});
});

void test("when the herdr panes cannot be read, motion exits nonzero, names the panes and gives no free places", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.failPanes();

		const result = machine.run();

		assert.notEqual(result.status, 0, "an unreadable Mac is a failure, never an idle one");
		assert.match(result.stderr + result.stdout, /could not read.*panes/i, "it names what could not be read");
		assert.doesNotMatch(result.stdout, /places? (are|is) free/, "it gives no number of free places");
	});
});

void test("when the Runs cannot be read, motion exits nonzero, names the Runs and gives no free places", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([]);
		machine.failRuns();

		const result = machine.run();

		assert.notEqual(result.status, 0, "an unreadable Mac is a failure, never an idle one");
		assert.match(result.stderr + result.stdout, /could not read.*Runs/i, "it names what could not be read");
		assert.doesNotMatch(result.stdout, /places? (are|is) free/, "it gives no number of free places");
	});
});

void test("when Archon answers the Runs with an error object and no failure, motion exits nonzero, names the project and gives no free places", () => {
	onMac((machine) => {
		const alpha = machine.scratch("alpha");
		machine.setProjects([alpha]);
		machine.setProfile("MAX_PROJECTS=4\n");
		machine.setRegistrations([alpha]);
		machine.setRuns("alpha", []);
		machine.setPanes([]);
		machine.answerRunsWithErrorObject();

		const result = machine.run();

		assert.notEqual(result.status, 0, "an answer holding no list of Runs is a failed read, whatever Archon's exit status");
		assert.match(result.stderr + result.stdout, /could not read Archon's Runs for alpha/, "it names the project whose Runs could not be read");
		assert.doesNotMatch(result.stdout, /places? (are|is) free/, "it gives no number of free places");
	});
});

void test("motion takes no argument but --json", () => {
	onMac((machine) => {
		machine.setProjects([]);
		machine.setProfile("MAX_PROJECTS=4\n");

		const result = machine.run(["motion", "bogus"]);

		assert.notEqual(result.status, 0, "an argument motion does not take is refused");
		assert.match(result.stderr + result.stdout, /motion/, "the refusal names the command");
	});
});

void test("the shipped Profile carries MAX_PROJECTS=4 beside MAX_RUNS", () => {
	const lines = readFileSync(join(root, "config", "profile"), "utf8").split("\n");
	const runsAt = lines.indexOf("MAX_RUNS=4");
	assert.notEqual(runsAt, -1, "the shipped Profile names MAX_RUNS=4");
	const projectsAt = lines.indexOf("MAX_PROJECTS=4");
	assert.ok(projectsAt > runsAt, "MAX_PROJECTS=4 stands after MAX_RUNS");
	assert.ok(projectsAt - runsAt <= 30, "MAX_PROJECTS=4 stands beside MAX_RUNS, in the same settings neighbourhood");
});
