/**
 * `factory build <epic id>` (factory_core/building.py): one command starts and stops the building of
 * an Epic, one piece at a time. The seam is the command run for real on a `factoryHome` against its
 * stand-in bd and Archon: which start Archon was handed, with which message, base and Workflow;
 * which Bead is claimed and which labels an Epic has afterwards; and which one line a refusal or a
 * by-hand piece leaves in the Epic Owner's Notice file.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised, recordManagers, root, stopManager } from "./fixtures/factory-home.ts";
import type { Answer, Bead, Home } from "./fixtures/factory-home.ts";

const EPIC = "app-1";
const BRANCH = "app-1-work";
const OWNER = "eo-app-app-1";

/** An Epic being built on its branch, or not marked, as the labels given say. */
const epicBead = (labels: Array<string> = []): Bead => ({ id: EPIC, title: "An Epic", issue_type: "epic", parent: "app-root", labels: [`epic-branch:${BRANCH}`, ...labels] });

/** One piece of the Epic, with the labels given. */
const piece = (id: string, labels: Array<string> = [], status?: string): Bead => {
	const made: Bead = { id, title: id, parent: EPIC, labels };

	if (status) {made.status = status;}

	return made;
};

/** A home with the Epic's project, an origin holding its branch, and the Epic's own worktree. */
const withEpic = (beads: Array<Bead>, state?: string) => {
	const mac = factoryHome();
	const folder = mac.project("app", state ? { state, beads } : { beads });
	mac.origin("app", ["main", BRANCH]);
	const worktree = join(mac.factory, "epics", "app", EPIC);
	mac.git(folder, "worktree", "add", "-q", worktree, BRANCH);

	return { mac, folder, worktree };
};

/** `factory build` for this Epic in its project, with the arguments given. */
const build = (mac: Home, folder: string, ...args: Array<string>): Answer => mac.run("factory", ["build", EPIC, ...args], { cwd: folder });

/** Every start Archon was handed, as its arguments: the new Run's Workflow line only. */
const startsOf = (mac: Home): Array<Array<string>> =>
	mac
		.log("archon")
		.split("\n")
		.filter(Boolean)
		.map((line) => promised<Array<string>>(line))
		.filter((args) => args[1] === "run");

/** The labels the Epic stands with now. */
const epicLabels = (mac: Home): Array<string> => mac.beads("app").find(({ id }) => id === EPIC)?.labels ?? [];

/** What `factory epic` shows for the building mark: "yes" while marked, "" once it is gone. */
const buildingField = (mac: Home, folder: string): string => mac.run("factory", ["epic", EPIC, "building"], { cwd: folder }).stdout.trim();

/** The Run whose ending bin/finish reports in the tests below. */
const RUN = "11111111-1111-1111-1111-111111111111";

/** An artifacts folder for bin/finish, holding the notes given, as a Run's nodes left them. */
const finishArtifacts = (mac: Home, name: string, notes: Record<string, string>): string => {
	const artifacts = join(mac.home, name);
	mkdirSync(artifacts, { recursive: true });

	for (const [file, text] of Object.entries(notes)) {writeFileSync(join(artifacts, file), text);}

	return artifacts;
};

/** Runs the real ending program, bin/finish, in the Epic's worktree as Archon runs its last node. */
const runFinish = (mac: Home, worktree: string, artifacts: string, pieceId: string, extraEnv: Record<string, string> = {}): Answer => mac.run("finish", ["factory-build"], { cwd: worktree, env: { ARGUMENTS: `${OWNER} · ${pieceId}`, WORKFLOW_ID: RUN, ARTIFACTS_DIR: artifacts, FACTORY_FINISH_RESUME_WAIT_SECONDS: "60", ...extraEnv } });

/** Waits until Archon was handed the starts expected, as a told ending's next start follows its telling. */
const waitStarts = async (mac: Home, count: number): Promise<void> => {
	for (let waited = 0; waited < 100 && startsOf(mac).length !== count; waited += 1) {await new Promise((resolve) => {setTimeout(resolve, 200);});}
};

/** Waits until any Notice file holds the lines expected, as a deferred resume's telling follows its ending. */
const waitNotices = async (mac: Home, count: number): Promise<void> => {
	for (let waited = 0; waited < 100 && anyNotices(mac).length !== count; waited += 1) {await new Promise((resolve) => {setTimeout(resolve, 200);});}
};

/** Waits until Archon was handed the resumes expected, as a deferred resume reaches Archon only once its Run has ended. */
const waitResumes = async (mac: Home, count: number): Promise<void> => {
	for (let waited = 0; waited < 75 && resumesOf(mac).length !== count; waited += 1) {await new Promise((resolve) => {setTimeout(resolve, 200);});}
};

/** Gives a told ending's call for the next piece its moment to start one, where none must start beside a Run that is still going. */
const waitNoStart = async (mac: Home): Promise<void> => {
	for (let waited = 0; waited < 25 && startsOf(mac).length === 0; waited += 1) {await new Promise((resolve) => {setTimeout(resolve, 200);});}
};

/** Every Notice line in any pane's file, without the dates tell-pm adds. */
const anyNotices = (mac: Home): Array<string> => {
	const folder = join(mac.factory, "notices");

	return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".md")).flatMap((name) => readFileSync(join(folder, name), "utf8").split("\n").filter(Boolean).map((line) => line.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, ""))) : [];
};

/** Every resume Archon was handed, as the Run id it resumes. */
const resumesOf = (mac: Home): Array<string> => mac.log("archon").split("\n").filter(Boolean).map((line) => promised<Array<string>>(line)).filter((args) => args[1] === "resume").map((args) => args[2] ?? "");

/** The one-line Notices in a Manager pane's file, without the dates tell-pm adds. */
const noticesOf = (mac: Home, pane = OWNER): Array<string> => {
	const path = join(mac.factory, "notices", `${pane}.md`);

	return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => line.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} /, "")) : [];
};

/** The stand-in Archon a home's PATH finds first, as bin/run-slots is handed it. */
const archonOf = (mac: Home): string => join((mac.env.PATH ?? "").split(":")[0] ?? "", "archon");

/** Queues a start for a Bead through the real bin/run-slots, its one place taken by a Run of another. */
const queueStart = (mac: Home, folder: string, bead: string): void => {
	mac.profile("MAX_RUNS=1\n");
	mac.runs([{ id: "99999999-9999-9999-9999-999999999999", status: "running", workflow_name: "factory-research", user_message: "pm-app · app-9" }]);

	const asked = mac.run("run-slots", ["--", archonOf(mac), "workflow", "run", "factory-build", "--detach", `${OWNER} · ${bead}`], {
		cwd: folder,
		env: { FACTORY_RUN_SPACING_SECONDS: "0" },
	});

	assert.equal(asked.status, 0, asked.stderr);
};

/** The waiting starts `factory runs --json` lists, best first. */
const waitingBeads = (mac: Home): Array<string> => promised<{ waiting: Array<{ bead: string }> }>(mac.run("factory", ["runs", "--json"]).stdout).waiting.map((each) => each.bead);

/** Runs `factory build` without waiting for it, as a second call at the same moment does. */
const buildInBackground = (mac: Home, folder: string): Promise<Answer> =>
	new Promise((resolve, reject) => {
		const child = spawn(join(root, "bin", "factory"), ["build", EPIC], { cwd: folder, env: mac.env, stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk: Buffer) => (stdout += String(chunk)));
		child.stderr.on("data", (chunk: Buffer) => (stderr += String(chunk)));
		child.once("error", reject);
		child.once("close", (status) => resolve({ status, stdout, stderr }));
	});

void test("on an Epic with two ready pieces the command hands Archon one start for the first, and claims it", () => {
	const { mac, folder, worktree } = withEpic([epicBead(), piece(`${EPIC}.1`, ["workflow:custom-build"]), piece(`${EPIC}.2`)]);

	const done = build(mac, folder);

	assert.equal(done.status, 0, done.stderr);
	const starts = startsOf(mac);
	assert.equal(starts.length, 1, "exactly one start");
	const [args] = starts;
	assert.equal(args[args.indexOf("run") + 1], "custom-build", "the Workflow the first piece's label names");
	assert.ok(args.includes("--base"), "a base branch is handed over");
	assert.equal(args[args.indexOf("--base") + 1], BRANCH, "the Epic's branch is the base");
	assert.equal(args.at(-1), `${OWNER} · ${EPIC}.1`, "the message names the Owner and the first piece");
	const beads = mac.beads("app");
	assert.equal(beads.find(({ id }) => id === `${EPIC}.1`)?.status, "in_progress", "the first piece is claimed");
	assert.notEqual(beads.find(({ id }) => id === `${EPIC}.2`)?.status, "in_progress", "the second piece is not claimed");
	assert.equal(buildingField(mac, folder), "yes", "factory epic shows the Epic being built");

	const runs = promised<Array<{ id: string }>>(readFileSync(join(mac.env.STAND_INS ?? "", "runs.json"), "utf8"));
	const started = promised<{ env: Record<string, string>; folder: string }>(readFileSync(join(mac.env.STAND_INS ?? "", `started-${runs[0]?.id}.json`), "utf8"));
	assert.equal(started.folder, worktree, "the start is asked for from the Epic's own worktree");
	assert.deepEqual(
		[started.env.FACTORY_PM_AGENT, started.env.FACTORY_EO_EPIC, started.env.FACTORY_PM_BRANCH],
		[OWNER, EPIC, BRANCH],
		"the environment is the Owner pane's",
	);
});

void test("two calls at the same moment hand Archon one start", async () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	// Holding Archon's answer to a start makes the moment overlap: without the per-Epic lock both
	// calls would read nothing going and each hand Archon a start.
	mac.stand("archon-slow", "2");

	const [one, other] = await Promise.all([buildInBackground(mac, folder), buildInBackground(mac, folder)]);

	assert.equal(one.status, 0, one.stderr);
	assert.equal(other.status, 0, other.stderr);
	assert.equal(startsOf(mac).length, 1, "one start between the two calls");
});

void test("a call while a build of the Epic is going hands Archon no start", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	mac.runs([{ id: "11111111-1111-1111-1111-111111111111", status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.2` }]);

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "the going build stands alone");
});

void test("a call while the final review of the Epic is going hands Archon no start", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.runs([{ id: "33333333-3333-3333-3333-333333333333", status: "running", workflow_name: "factory-epic-review", user_message: `${OWNER} · ${EPIC}` }]);

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "the going review stands alone");
});

void test("a call while a start of the Epic waits hands Archon no start", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	queueStart(mac, folder, `${EPIC}.2`);
	assert.deepEqual(waitingBeads(mac), [`${EPIC}.2`], "the start waits");

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "the waiting start stands alone");
	assert.deepEqual(waitingBeads(mac), [`${EPIC}.2`], "and it still waits");
});

void test("a ready piece labelled by-hand is claimed, told to the Owner in one line, and the next piece starts", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`, ["by-hand"]), piece(`${EPIC}.2`, ["workflow:custom-build"])]);

	const done = build(mac, folder);

	assert.equal(done.status, 0, done.stderr);
	const starts = startsOf(mac);
	assert.equal(starts.length, 1, "the next piece is started");
	assert.equal(starts[0]?.at(-1), `${OWNER} · ${EPIC}.2`);
	const beads = mac.beads("app");
	assert.equal(beads.find(({ id }) => id === `${EPIC}.1`)?.status, "in_progress", "the by-hand piece is claimed");
	const lines = noticesOf(mac);
	assert.equal(lines.length, 1, "one line in the Owner's Notice file");
	assert.match(lines[0] ?? "", new RegExp(`${EPIC}\\.1`), "the line names the piece");
});

void test("when every piece is closed or waits only for the landing, the final review starts and the mark is gone", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`, [], "closed"), piece(`${EPIC}.2`, ["by-hand", "after-landing"])]);

	const done = build(mac, folder);

	assert.equal(done.status, 0, done.stderr);
	const starts = startsOf(mac);
	assert.equal(starts.length, 1, "one start");
	const [args] = starts;
	assert.equal(args[args.indexOf("run") + 1], "factory-epic-review", "the final review is started");
	assert.equal(args[args.indexOf("--from") + 1], BRANCH, "from the Epic's branch");
	assert.equal(args[args.indexOf("--base") + 1], "main", "with the landing branch as its base");
	assert.equal(args.at(-1), `${OWNER} · ${EPIC}`, "its message names the Owner and the Epic");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "the building mark is gone");
	assert.equal(buildingField(mac, folder), "", "factory epic no longer shows the Epic being built");
});

void test("stopping removes the mark, takes back a waiting start and leaves a going build alone", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	const going = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: going, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1` }]);
	// The going build takes the one place, so a start for the next piece waits.
	mac.profile("MAX_RUNS=1\n");

	const asked = mac.run("run-slots", ["--", archonOf(mac), "workflow", "run", "factory-build", "--detach", `${OWNER} · ${EPIC}.2`], {
		cwd: folder,
		env: { FACTORY_RUN_SPACING_SECONDS: "0" },
	});

	assert.equal(asked.status, 0, asked.stderr);
	assert.deepEqual(waitingBeads(mac), [`${EPIC}.2`], "a start waits before the stop");
	assert.equal(buildingField(mac, folder), "yes", "factory epic shows the mark before");

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder });

	assert.equal(done.status, 0, done.stderr);
	assert.equal(buildingField(mac, folder), "", "and not after");
	assert.deepEqual(waitingBeads(mac), [], "the waiting start is taken back");
	const runs = promised<{ runs: Array<{ id: string; status: string }> }>(mac.run("factory", ["runs", "--json"]).stdout).runs;
	assert.deepEqual(runs.map((run) => [run.id, run.status]), [[going, "running"]], "the going build runs on");
});

void test("in a paused or retired project nothing starts", () => {
	for (const state of ["paused", "retired"]) {
		const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`)], state);

		const done = build(mac, folder);

		assert.equal(done.status, 0, done.stderr);
		assert.deepEqual(startsOf(mac), [], `a ${state} project starts nothing`);
	}
});

void test("when Beads cannot be read nothing starts", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`)]);
	writeFileSync(join(folder, ".beads", "broken"), "");

	const done = build(mac, folder);

	assert.notEqual(done.status, 0, "the command says Beads could not be read");
	assert.deepEqual(startsOf(mac), [], "nothing was started");
});

void test("when Archon cannot be read nothing starts", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.stand("archon-broken", "");

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was started");
});

void test("a start Archon refuses leaves one line for the Epic's agent and no Run", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	mac.runs([]);
	mac.stand("archon-refuses", `${EPIC}.1`);

	const done = build(mac, folder);

	assert.equal(done.status, 0, done.stderr);
	const runs = promised<Array<{ id: string }>>(readFileSync(join(mac.env.STAND_INS ?? "", "runs.json"), "utf8"));
	assert.deepEqual(runs, [], "Archon handed no Run");
	const lines = noticesOf(mac);
	assert.equal(lines.length, 1, "one line in the Owner's Notice file");
	assert.match(lines[0] ?? "", /refused/, "the line says the start was refused");
	assert.match(lines[0] ?? "", new RegExp(`${EPIC}\\.1`), "and names the piece");
	assert.match(lines[0] ?? "", /stays claimed/, "and says the piece stays claimed, to be set open again");
});

void test("the Factory's own call, --next, starts nothing on an Epic that is not marked as being built", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`)]);

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing starts");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and no mark is put on");
});

/** Every start or resume Archon was handed, by the Bead its message ends in. */
const handedOf = (mac: Home): Array<string> =>
	mac
		.log("archon")
		.split("\n")
		.filter(Boolean)
		.map((line) => promised<Array<string>>(line))
		.filter((args) => args[1] === "run" || args[1] === "resume")
		.map((args) => (args.find((each) => each.includes(" · ")) ?? args[2] ?? "").split(" · ").at(-1) ?? "");

void test("a waiting start begun by the Run queue between the looks is never missed by a second start", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	queueStart(mac, folder, `${EPIC}.1`);
	mac.runs([]);

	// A wrapper Archon that, right after answering the last listing of going Runs, makes the real
	// Run queue look: the waiting start for the first piece begins there, after factory build has
	// asked what is going. Reading what waits first is what keeps the second build from starting.
	const bin = (mac.env.PATH ?? "").split(":")[0] ?? "";
	const standIn = join(bin, "archon-stand-in");
	putProgram(standIn, readFileSync(join(bin, "archon"), "utf8"));

	const wrapper = `#!/bin/sh
out="$STAND_INS/archon-out"
"${standIn}" "$@" >"$out" 2>"$out.err"
status=$?
cat "$out"
cat "$out.err" >&2
case " $* " in
*" --status running "*)
count_file="$STAND_INS/running-listings"
n=0
[ -f "$count_file" ] && n=$(cat "$count_file")
n=$((n + 1))
printf %s "$n" >"$count_file"
if [ "$n" = 2 ] && [ ! -e "$STAND_INS/looked" ]; then
touch "$STAND_INS/looked"
FACTORY_RUN_SPACING_SECONDS=0 ${JSON.stringify(join(root, "bin", "run-slots"))} -- "${standIn}" factory look >"$STAND_INS/look-out" 2>&1 || true
fi
;;
esac
exit $status
`;

	putProgram(join(bin, "archon"), wrapper);

	const done = build(mac, folder, "--next");

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(handedOf(mac), [`${EPIC}.1`], "the queued start began, and no second start was handed over");
});

void test("a waiting resume counts as a start of its Epic, whether Archon can name its Bead or not", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	const failed = "44444444-4444-4444-4444-444444444444";
	mac.runs([
		{ id: "99999999-9999-9999-9999-999999999999", status: "running", workflow_name: "factory-research", user_message: "pm-app · app-9" },
		{ id: failed, status: "failed", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: folder },
	]);
	mac.profile("MAX_RUNS=1\n");
	// Asked for while Archon cannot say what the failed Run was started with, so the queued resume
	// names no Bead yet, as bin/run-slots leaves it then.
	mac.stand("archon-broken-args", "workflow get");

	const asked = mac.run("run-slots", ["--", archonOf(mac), "workflow", "resume", failed, "--detach"], { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0" } });

	assert.equal(asked.status, 0, asked.stderr);
	mac.stand("archon-broken-args", "workflow get");
	mac.runs([{ id: failed, status: "failed", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: folder }]);

	const unknown = build(mac, folder, "--next");

	assert.equal(unknown.status, 0, unknown.stderr);
	assert.deepEqual(handedOf(mac), [], "while the resume's Bead is unknown, nothing starts beside it");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	const known = build(mac, folder, "--next");

	assert.equal(known.status, 0, known.stderr);
	assert.deepEqual(handedOf(mac), [], "and once Archon names it as this Epic's piece, still nothing starts");
});

void test("stopping ends nonzero and says so where the mark cannot be taken off", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder, env: { BD_FAIL_LABEL: "building" } });

	assert.notEqual(done.status, 0, "the stop ends nonzero");
	assert.doesNotMatch(done.stdout, /no longer being built/, "it does not report itself stopped");
	assert.equal(buildingField(mac, folder), "yes", "and the mark still stands, said plainly");
});

void test("stopping takes back the readable waiting starts beside a file that cannot be read, and ends nonzero", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	const going = "22222222-2222-2222-2222-222222222222";
	mac.runs([{ id: going, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1` }]);
	mac.profile("MAX_RUNS=1\n");

	const asked = mac.run("run-slots", ["--", archonOf(mac), "workflow", "run", "factory-build", "--detach", `${OWNER} · ${EPIC}.2`], {
		cwd: folder,
		env: { FACTORY_RUN_SPACING_SECONDS: "0" },
	});

	assert.equal(asked.status, 0, asked.stderr);
	writeFileSync(join(mac.factory, "run-requests", "unreadable.json"), "not a whole request\n");

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder });

	assert.notEqual(done.status, 0, "the stop ends nonzero, saying a waiting start could not be read");
	assert.deepEqual(waitingBeads(mac), [], "yet the readable start was taken back");
	assert.equal(buildingField(mac, folder), "", "and the mark came off");
});

void test("stopping ends nonzero where a marked waiting start cannot be settled, and that start stays", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	queueStart(mac, folder, `${EPIC}.2`);

	// Mark the queued start as one a look began handing to Archon, as a cut-off look leaves it:
	// taking it back then needs Archon's answer, which this test withholds.
	const folderOfRequests = join(mac.factory, "run-requests");

	for (const name of readdirSync(folderOfRequests).filter((each) => each.endsWith(".json"))) {
		const path = join(folderOfRequests, name);
		const request = promised<{ bead?: string; starting_at?: number }>(readFileSync(path, "utf8"));

		if (request.bead === `${EPIC}.2`) {writeFileSync(path, JSON.stringify({ ...request, starting_at: 1_700_000_000 }));}
	}

	mac.stand("archon-broken", "");

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder });

	assert.notEqual(done.status, 0, "the stop ends nonzero");
	assert.match(done.stderr, /not fully stopped/, "saying what it could not do");
	const still = readdirSync(folderOfRequests).filter((each) => each.endsWith(".json")).map((name) => promised<{ bead?: string }>(readFileSync(join(folderOfRequests, name), "utf8")));
	assert.ok(still.some((each) => each.bead === `${EPIC}.2`), "the marked start still waits");
	assert.equal(buildingField(mac, folder), "", "while the mark came off");
});

void test("where the landing cannot be checked the command passes the check's own lines on, never a guess", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`, [], "closed")]);
	const bare = mac.git(folder, "remote", "get-url", "origin");
	mac.git(folder, "remote", "set-url", "origin", join(mac.home, "no-such.git"));

	const unreachable = build(mac, folder);

	assert.equal(unreachable.status, 0, unreachable.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing starts");
	assert.match(unreachable.stderr, /origin could not be fetched/, "the check's own reason reaches the person");
	assert.doesNotMatch(`${unreachable.stdout}\n${unreachable.stderr}`, /not ready to land:\n/, "never reported as merely not ready");
	assert.equal(buildingField(mac, folder), "yes", "the mark stands for the next call");

	mac.git(folder, "remote", "set-url", "origin", bare);
	mac.git(join(mac.factory, "epics", "app", EPIC), "commit", "--allow-empty", "-q", "-m", "unpushed");

	const differing = build(mac, folder);

	assert.equal(differing.status, 0, differing.stderr);
	assert.deepEqual(startsOf(mac), [], "still nothing starts");
	assert.match(differing.stderr, /push or pull/, "and the differing tips are named with their remedy");
});

void test("a final review whose mark cannot come off is told to the Owner, and the mark stands to be settled", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);

	const done = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { BD_FAIL_LABEL: "building" } });

	assert.equal(done.status, 0, done.stderr);
	assert.equal(startsOf(mac).length, 1, "the review was started");
	assert.equal(buildingField(mac, folder), "yes", "but the mark stands");
	const lines = noticesOf(mac);
	assert.equal(lines.length, 1, "with one line for the Owner");
	assert.match(lines[0] ?? "", /mark could not be taken off/, "saying what is left to settle");
});

void test("a closed Epic, the root Bead and an Epic with no pieces start no review", () => {
	const closed = withEpic([{ ...epicBead(), status: "closed" }, piece(`${EPIC}.1`)]);

	const shut = build(closed.mac, closed.folder);

	assert.notEqual(shut.status, 0, "a closed Epic is refused");
	assert.deepEqual(startsOf(closed.mac), [], "and starts nothing");

	const root = withEpic([epicBead(), piece(`${EPIC}.1`)]);

	const rooted = root.mac.run("factory", ["build", "app-root"], { cwd: root.folder });

	assert.notEqual(rooted.status, 0, "the root Bead is refused");
	assert.match(rooted.stderr, /root Bead/, "saying why");
	assert.deepEqual(startsOf(root.mac), [], "and starts nothing");

	const bare = withEpic([epicBead()]);

	const nothing = build(bare.mac, bare.folder);

	assert.equal(nothing.status, 0, nothing.stderr);
	assert.deepEqual(startsOf(bare.mac), [], "an Epic with no pieces yet starts no review");
	assert.match(nothing.stdout, /no pieces yet/, "saying why");
});

void test("a piece whose claim bd refuses is not started", () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);

	const done = mac.run("factory", ["build", EPIC], { cwd: folder, env: { BD_FAIL_CLAIM: `${EPIC}.1` } });

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was handed over");
	assert.notEqual(mac.beads("app").find(({ id }) => id === `${EPIC}.1`)?.status, "in_progress", "the piece was not claimed");
});

/** Every written waiting request now standing, as the queue holds them. */
const queuedRequests = (mac: Home): Array<{ bead?: string; resumes?: string }> => {
	const folder = join(mac.factory, "run-requests");

	return existsSync(folder) ? readdirSync(folder).filter((each) => each.endsWith(".json")).map((name) => promised<{ bead?: string; resumes?: string }>(readFileSync(join(folder, name), "utf8"))) : [];
};

void test("stopping takes back a waiting resume whose Bead its request does not hold, beside an ordinary start", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	const failed = "44444444-4444-4444-4444-444444444444";
	mac.runs([
		{ id: "99999999-9999-9999-9999-999999999999", status: "running", workflow_name: "factory-research", user_message: "pm-app · app-9" },
		{ id: failed, status: "failed", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: folder },
	]);
	mac.profile("MAX_RUNS=1\n");

	const ordinary = mac.run("run-slots", ["--", archonOf(mac), "workflow", "run", "factory-build", "--detach", `${OWNER} · ${EPIC}.1`], { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0" } });

	assert.equal(ordinary.status, 0, ordinary.stderr);
	mac.stand("archon-broken-args", "workflow get");

	const resumed = mac.run("run-slots", ["--", archonOf(mac), "workflow", "resume", failed, "--detach"], { cwd: folder, env: { FACTORY_RUN_SPACING_SECONDS: "0" } });

	assert.equal(resumed.status, 0, resumed.stderr);
	assert.ok(queuedRequests(mac).some((each) => each.resumes === failed && !each.bead), "the resume waits holding no Bead");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-broken-args"));

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder });

	assert.equal(done.status, 0, done.stderr);
	assert.match(done.stdout, new RegExp(`took ${EPIC}\\.1 out of the queue`), "both starts for the piece were taken back");
	assert.deepEqual(queuedRequests(mac), [], "nothing waits any longer");
	assert.equal(buildingField(mac, folder), "", "and the mark came off");
});

void test("stopping ends nonzero and leaves the start where its Bead could not be read", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	queueStart(mac, folder, `${EPIC}.2`);

	// The stop then reads Beads from a store where the waiting piece's own record cannot be read,
	// as a locked database gives it for a moment: the Epic reads, the piece does not.
	const state = join(mac.home, "bd-state.json");
	writeFileSync(state, JSON.stringify({ beads: mac.beads("app"), unreadable: [`${EPIC}.2`] }));

	const done = mac.run("factory", ["build", EPIC, "--stop"], { cwd: folder, env: { BD_STATE: state } });

	assert.notEqual(done.status, 0, "the stop ends nonzero");
	assert.match(done.stderr, /not fully stopped/, "saying what it could not do");
	assert.ok(queuedRequests(mac).some((each) => each.bead === `${EPIC}.2`), "the start still waits");
	assert.equal(mac.run("factory", ["epic", EPIC, "building"], { cwd: folder, env: { BD_STATE: state } }).stdout.trim(), "", "while the mark came off");
});

void test("a call that cannot take the Epic's lock in time does nothing and says so", async () => {
	const { mac, folder } = withEpic([epicBead(), piece(`${EPIC}.1`), piece(`${EPIC}.2`)]);
	mac.stand("archon-slow", "3");
	const held = buildInBackground(mac, folder);
	const log = join(mac.env.STAND_INS ?? "", "archon.log");

	for (let waited = 0; waited < 50 && !(existsSync(log) && readFileSync(log, "utf8").includes('"run"')); waited += 1) {await new Promise((resolve) => {setTimeout(resolve, 100);});}

	const refused = mac.run("factory", ["build", EPIC], { cwd: folder, env: { FACTORY_BUILD_LOCK_SECONDS: "0.2" } });

	assert.notEqual(refused.status, 0, "the second call ends nonzero");
	assert.match(refused.stderr, /still running/, "saying another call holds the Epic");

	const done = await held;

	assert.equal(done.status, 0, done.stderr);
	assert.equal(startsOf(mac).length, 1, "only the holding call handed Archon a start");
});

void test("a landed build that closed its piece leaves no line and hands Archon the next ready piece", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed"), piece(`${EPIC}.2`)]);
	// The ending Run itself, still going while its last node runs, as Archon lists it then.
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree }]);

	const artifacts = finishArtifacts(mac, "landed", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line in any Notice file");
	const starts = startsOf(mac);
	assert.equal(starts.length, 1, "the next piece was handed to Archon");
	assert.equal(starts[0]?.at(-1), `${OWNER} · ${EPIC}.2`, "for the next ready piece");
	assert.equal(mac.beads("app").find(({ id }) => id === `${EPIC}.2`)?.status, "in_progress", "and claimed");
});

void test("a landed build of a building Epic starts the final review when no piece is left", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const artifacts = finishArtifacts(mac, "landed-last", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line in any Notice file");
	const starts = startsOf(mac);
	assert.equal(starts.length, 1, "one start");
	assert.equal(starts[0]?.[starts[0].indexOf("run") + 1], "factory-epic-review", "the final review");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and the building mark is gone");
});

void test("the person's yes to a demo leaves no line and the next piece starts", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["demo"], "closed"), piece(`${EPIC}.2`)]);
	mac.runs([]);

	const artifacts = finishArtifacts(mac, "demo-yes", {
		held: "the pull request https://github.com/example/app/pull/7 into app-1-work\n",
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line in any Notice file");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "the next piece was handed to Archon");
});

void test("the person's no to a demo leaves one line with his words and the next piece starts", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["demo"], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([]);

	const artifacts = finishArtifacts(mac, "demo-no", {
		held: "the pull request https://github.com/example/app/pull/7 into app-1-work\n",
		landing: "opened the pull request https://github.com/example/app/pull/7 into app-1-work, which the gate decides\n",
		rejected: "The output format feels wrong.\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /rejected at the gate and did not land: The output format feels wrong\./, "with the person's words");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a landing refused after the person's yes to a demo leaves one line with the refusal, and the next piece starts", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["demo"], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree }]);

	// bin/land leaves its held note beside the later refusal: the gate already answered yes, so the hold is spent and the refusal is the ending.
	const artifacts = finishArtifacts(mac, "yes-then-refused", {
		held: "the squash onto app-1-work, held for the gate\n",
		landing: "refused to land: the Run's commits do not apply cleanly to app-1-work\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /refused to land: the Run's commits do not apply cleanly/, "with bin/land's refusal");
	assert.deepEqual(resumesOf(mac), [], "and it was not resumed: a refusal needs judgment");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a land node that died after the person's yes is resumed once with no line, and failing again leaves one line", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["demo"], "in_progress"), piece(`${EPIC}.2`)]);
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);

	// The yes came, then the land node died before writing any new note: landing still says the gate holds it, which reaches this node only as a failure.
	const artifacts = finishArtifacts(mac, "yes-then-died", {
		held: "the squash onto app-1-work, held for the gate\n",
		landing: "squashed onto app-1-work and checked it, and holds it for the gate\n",
	});

	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line on the first failure");
	assert.deepEqual(resumesOf(mac), [], "and nothing was resumed while the Run itself still ran");

	mac.runs([{ ...going, status: "failed" }]);
	await waitResumes(mac, 1);

	assert.deepEqual(anyNotices(mac), [], "still no line once the ended Run was resumed");
	assert.deepEqual(resumesOf(mac), [RUN], "the build was resumed once");
	assert.deepEqual(startsOf(mac), [], "and no other piece was started beside it");

	const second = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(second.status, 0, second.stderr);
	assert.equal(anyNotices(mac).length, 1, "one line on the second failure");
	assert.deepEqual(resumesOf(mac), [RUN], "and it was not resumed again");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon after the told ending");
});

void test("a failed build that changed a git setting leaves one line naming the key, and is not resumed", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree }]);

	const artifacts = finishArtifacts(mac, "failed-git-config", {
		"git-config-changed.txt": 'user.name "bradley-mankoff" -> "Bradley Mankoff"\n',
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /shared git config keys changed and were restored: user\.name/, "naming the changed key");
	assert.deepEqual(resumesOf(mac), [], "and it was not resumed silently past the change");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a refusal leaves one line and an independent ready piece is started after it", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree }]);
	const artifacts = finishArtifacts(mac, "refused", { withheld: "the spec review\n" });

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /withheld approval/, "saying the review refused");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a refused landing leaves one line and an independent ready piece is started after it", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([]);
	const artifacts = finishArtifacts(mac, "landing-refused", { landing: "refused to land: the check failed on the squashed tree, so app-1-work is not pushed\n" });

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /refused to land/, "saying the landing was refused");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a landing whose piece has steps left leaves one line and an independent ready piece is started after it", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["after-landing"], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([]);

	const artifacts = finishArtifacts(mac, "steps-left", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "left the Bead open for its after-landing steps\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /left the Bead open for its after-landing steps/, "saying the steps are left");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a changed git setting leaves one line though the build landed and closed its piece", () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed"), piece(`${EPIC}.2`)]);
	mac.runs([]);

	const artifacts = finishArtifacts(mac, "git-config", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
		"git-config-changed.txt": 'user.name "bradley-mankoff" -> "Bradley Mankoff"\n',
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(done.status, 0, done.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line");
	assert.match(lines[0] ?? "", /shared git config keys changed and were restored: user\.name/, "saying which key changed");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon");
});

void test("a build that failed without a refusal is resumed once with no line, and failing again leaves one line and is not resumed", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	// The ending Run itself, still running while bin/finish runs, as Archon lists it then: a resume asked for now is refused there.
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);

	const artifacts = finishArtifacts(mac, "failed", {});

	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line on the first failure");
	assert.deepEqual(resumesOf(mac), [], "and nothing was resumed while the Run itself still ran");

	mac.runs([{ ...going, status: "failed" }]);
	await waitResumes(mac, 1);

	assert.deepEqual(anyNotices(mac), [], "still no line once the ended Run was resumed");
	assert.deepEqual(resumesOf(mac), [RUN], "the build was resumed once");
	assert.deepEqual(startsOf(mac), [], "and no other piece was started beside it");

	const second = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(second.status, 0, second.stderr);
	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line on the second failure");
	assert.match(lines[0] ?? "", /ended without a landing/, "saying how it ended");
	assert.deepEqual(resumesOf(mac), [RUN], "and it was not resumed again");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon after the told ending");
});

void test("a build whose demo left no demo is resumed once with no line, like any failure without a refusal", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["demo"], "in_progress"), piece(`${EPIC}.2`)]);
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);

	const artifacts = finishArtifacts(mac, "demo-failed", {
		held: "the pull request https://github.com/example/app/pull/7 into app-1-work\n",
		"demo-failed": "the demo node failed to leave a demo\n",
	});

	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line on the first failure");
	assert.deepEqual(resumesOf(mac), [], "and nothing was resumed while the Run itself still ran");

	mac.runs([{ ...going, status: "failed" }]);
	await waitResumes(mac, 1);

	assert.deepEqual(resumesOf(mac), [RUN], "the build was resumed once");

	const second = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(second.status, 0, second.stderr);
	assert.equal(anyNotices(mac).length, 1, "one line on the second failure");
	assert.deepEqual(resumesOf(mac), [RUN], "and it was not resumed again");
});

void test("a final review started though its mark could not come off is not started again by a later call", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const first = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { BD_FAIL_LABEL: "building" } });

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the review was started");
	assert.equal(buildingField(mac, folder), "yes", "but the mark stands, because bd refused its removal");
	assert.equal(noticesOf(mac).length, 1, "with one line for the Owner");

	mac.runs([]);

	const second = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { BD_FAIL_LABEL: "building" } });

	assert.equal(second.status, 0, second.stderr);
	assert.equal(startsOf(mac).length, 1, "no later call starts a second review");
	assert.equal(noticesOf(mac).length, 1, "and no second line is left");
});

void test("a final review Archon gave no answer to is not started again by a later call", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);
	mac.stand("archon-hang-args", "factory-epic-review");

	const first = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { FACTORY_BUILD_START_SECONDS: "2" } });

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the review's start was handed to Archon once");
	assert.equal(noticesOf(mac).length, 1, "with one line saying Archon gave no answer");
	assert.match(noticesOf(mac)[0] ?? "", /did not answer/, "the line says so");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	const second = build(mac, folder, "--next");

	assert.equal(second.status, 0, second.stderr);
	assert.equal(startsOf(mac).length, 1, "no later call asks Archon again, though the first answer never came");
	assert.equal(noticesOf(mac).length, 1, "and no second line is left");
});

void test("a command by hand while the final review is going does not let a later call by itself start a second one", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const first = build(mac, folder, "--next");

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the program's own call started the review");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and took the building mark off");

	// The command by hand while that review is still going: it puts the mark back on and starts nothing.
	mac.runs([{ id: "44444444-4444-4444-4444-444444444444", status: "running", workflow_name: "factory-epic-review", user_message: `${OWNER} · ${EPIC}`, working_path: worktree }]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 1, "the command by hand started nothing while the review was going");
	assert.equal(buildingField(mac, folder), "yes", "but it put the building mark back on");

	// The review ends with no new piece, and the program's own call must not start another.
	mac.runs([]);

	const next = build(mac, folder, "--next");

	assert.equal(next.status, 0, next.stderr);
	assert.equal(startsOf(mac).length, 1, "no later call by itself starts a second review");
});

void test("a command by hand after Archon gave no answer to the final review does not let a later call by itself start a second one", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);
	mac.stand("archon-hang-args", "factory-epic-review");

	const first = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { FACTORY_BUILD_START_SECONDS: "2" } });

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the review's start was handed to Archon once");
	assert.equal(noticesOf(mac).length, 1, "with one line saying Archon gave no answer");
	assert.match(noticesOf(mac)[0] ?? "", /did not answer/, "the line says so");

	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-args"));

	// The command by hand, as that line invites, while the review it may have started is going.
	mac.runs([{ id: "44444444-4444-4444-4444-444444444444", status: "running", workflow_name: "factory-epic-review", user_message: `${OWNER} · ${EPIC}`, working_path: worktree }]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 1, "the command by hand started nothing while the review was going");

	mac.runs([]);

	const next = build(mac, folder, "--next");

	assert.equal(next.status, 0, next.stderr);
	assert.equal(startsOf(mac).length, 1, "no later call by itself starts a second review");
	assert.equal(noticesOf(mac).length, 1, "and no second line is left");
});

void test("a push Archon is never reached for leaves one line, and the same failure at the next call leaves no second", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.runs([]);
	mac.git(worktree, "remote", "set-url", "origin", join(mac.home, "no-such.git"));

	const first = build(mac, folder, "--next");

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was handed to Archon");
	assert.equal(noticesOf(mac).length, 1, "one line for the Epic's agent");
	assert.match(noticesOf(mac)[0] ?? "", /could not be pushed/, "saying the push was refused");
	assert.notEqual(mac.beads("app").find(({ id }) => id === `${EPIC}.1`)?.status, "in_progress", "the piece was not claimed");

	const second = build(mac, folder, "--next");

	assert.equal(second.status, 0, second.stderr);
	assert.equal(noticesOf(mac).length, 1, "and the same failure gives no second line");
});

void test("a claim bd refuses leaves one line, and the same failure at the next call leaves no second", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.runs([]);
	const refused = { cwd: folder, env: { BD_FAIL_CLAIM: `${EPIC}.1` } };

	const first = mac.run("factory", ["build", EPIC, "--next"], refused);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was handed to Archon");
	assert.equal(noticesOf(mac).length, 1, "one line for the Epic's agent");
	assert.match(noticesOf(mac)[0] ?? "", /could not be claimed/, "saying the claim was refused");

	const second = mac.run("factory", ["build", EPIC, "--next"], refused);

	assert.equal(second.status, 0, second.stderr);
	assert.equal(noticesOf(mac).length, 1, "and the same failure gives no second line");
});

void test("an Epic worktree that is missing leaves one line, and the same failure at the next call leaves no second", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.runs([]);
	rmSync(worktree, { recursive: true, force: true });

	const first = build(mac, folder, "--next");

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was handed to Archon");
	assert.equal(noticesOf(mac).length, 1, "one line for the Epic's agent");
	assert.match(noticesOf(mac)[0] ?? "", /worktree is not at/, "saying where the worktree should be");

	const second = build(mac, folder, "--next");

	assert.equal(second.status, 0, second.stderr);
	assert.equal(noticesOf(mac).length, 1, "and the same failure gives no second line");
});

void test("an Epic with no branch leaves one line, and the same failure at the next call leaves no second", () => {
	const { mac, folder } = withEpic([{ id: EPIC, title: "An Epic", issue_type: "epic", parent: "app-root", labels: ["building"] }, piece(`${EPIC}.1`)]);
	mac.runs([]);

	const first = build(mac, folder, "--next");

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(startsOf(mac), [], "nothing was handed to Archon");
	assert.equal(noticesOf(mac).length, 1, "one line for the Epic's agent");
	assert.match(noticesOf(mac)[0] ?? "", /names no Epic branch/, "saying the Epic names no branch");

	const second = build(mac, folder, "--next");

	assert.equal(second.status, 0, second.stderr);
	assert.equal(noticesOf(mac).length, 1, "and the same failure gives no second line");
});

void test("two failures met in one call are each told once, and neither is repeated at the next call", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["by-hand"]), piece(`${EPIC}.2`)]);
	mac.runs([]);
	mac.git(worktree, "remote", "set-url", "origin", join(mac.home, "no-such.git"));
	const refused = { cwd: folder, env: { BD_FAIL_CLAIM: `${EPIC}.1` } };

	for (let call = 0; call < 3; call += 1) {
		const done = mac.run("factory", ["build", EPIC, "--next"], refused);

		assert.equal(done.status, 0, done.stderr);
	}

	const lines = noticesOf(mac);
	assert.equal(lines.length, 2, "one line for each failure, and no repeats");
	assert.ok(lines.some((line) => /could not be claimed/.test(line) && line.includes(`${EPIC}.1`)), "the by-hand claim told once");
	assert.ok(lines.some((line) => /could not be pushed/.test(line)), "and the refused push told once");
	assert.deepEqual(startsOf(mac), [], "nothing was handed to Archon");
});

void test("the person's own factory build starts the final review again, though --next may not", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const first = build(mac, folder, "--next");

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the program's own call started the review");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and took the building mark off");

	mac.runs([]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 2, "the command given by hand started it again");
	const second = startsOf(mac).at(-1);
	assert.equal(second?.[(second?.indexOf("run") ?? -1) + 1], "factory-epic-review", "a second final review");
});

void test("a final review started by --next is not started again after the review itself moved the Epic head", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);
	const stuck = { cwd: folder, env: { BD_FAIL_LABEL: "building" } };

	const first = mac.run("factory", ["build", EPIC, "--next"], stuck);

	assert.equal(first.status, 0, first.stderr);
	assert.equal(startsOf(mac).length, 1, "the review was started and the mark could not come off");

	// The review's own fix commit, as its approve-epic node puts one on the Epic branch.
	mac.git(worktree, "commit", "--allow-empty", "-q", "-m", "the review fix");
	mac.git(worktree, "push", "-q", "origin", BRANCH);
	mac.runs([]);

	const second = mac.run("factory", ["build", EPIC, "--next"], stuck);

	assert.equal(second.status, 0, second.stderr);
	assert.equal(startsOf(mac).length, 1, "no later call of the program by itself starts another, whatever the head");
});

void test("a line told from inside a Run opens the closed Owner it goes to", async () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`)]);
	mac.runs([]);
	mac.git(worktree, "remote", "set-url", "origin", join(mac.home, "no-such.git"));
	const [standing] = recordManagers(mac.home, [{ label: OWNER, role: "eo", folder, epic: EPIC }]);
	await stopManager(standing);

	// WORKFLOW_ID is what a Run's node carries: bin/finish runs this program inside one, and a
	// telling that may not open a closed Manager from inside a Run would leave the line unread.
	const done = mac.run("factory", ["build", EPIC, "--next"], { cwd: folder, env: { WORKFLOW_ID: RUN } });

	assert.equal(done.status, 0, done.stderr);
	assert.equal(noticesOf(mac).length, 1, "one line for the Epic's agent");
	assert.match(mac.log("herdr"), /^workspace create/m, "and the stopped Owner was opened to read it");
});

void test("a resume Archon refuses is told with today's line exactly once, and the next piece starts", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);
	mac.stand("archon-refuses", "resume");
	const artifacts = finishArtifacts(mac, "resume-refused", {});

	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line while the Run itself still runs");

	mac.runs([{ ...going, status: "failed" }]);
	await waitNotices(mac, 1);
	await waitStarts(mac, 1);

	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line once the resume was refused");
	assert.match(lines[0] ?? "", /ended without a landing/, "today's line for the failure");
	assert.deepEqual(resumesOf(mac), [RUN], "and the resume was asked for exactly once, not retried until the wait ran out");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon after the told ending");
});

void test("a resume still waiting when its wait ends is told with today's line, and nothing starts beside it", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree }]);
	const artifacts = finishArtifacts(mac, "resume-wait-ended", {});

	// The Run is never flipped to failed: Archon still calls it running when the wait runs out, so
	// nothing may start beside it, for an Epic never has two builds going.
	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`, { FACTORY_FINISH_RESUME_WAIT_SECONDS: "3" });

	assert.equal(first.status, 0, first.stderr);
	await waitNotices(mac, 1);
	await waitNoStart(mac);

	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line when the wait ended");
	assert.match(lines[0] ?? "", /ended without a landing/, "today's line for the failure");
	assert.deepEqual(resumesOf(mac), [], "and nothing was resumed while the Run still ran");
	assert.deepEqual(startsOf(mac), [], "and nothing started beside the Run Archon still calls running");
});

void test("a resume Archon never answered is told as not known, and nothing starts beside the Run it may have resumed", async () => {
	const { mac, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);
	// The stand-in accepts the resume -- the Run stands running again -- and then never answers.
	mac.stand("archon-hang-start", "accepted");
	const artifacts = finishArtifacts(mac, "resume-unanswered", {});

	const first = runFinish(mac, worktree, artifacts, `${EPIC}.1`, { FACTORY_FINISH_RESUME_SECONDS: "2" });

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line while the Run itself still runs");

	mac.runs([{ ...going, status: "failed" }]);
	await waitNotices(mac, 1);
	await waitNoStart(mac);

	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line once the resume went unanswered");
	assert.match(lines[0] ?? "", /ended without a landing/, "today's line for the failure");
	assert.match(lines[0] ?? "", /did not answer[^.]*not known/, "and the line says the resume's answer is missing, so whether it began is not known");
	assert.deepEqual(resumesOf(mac), [RUN], "the resume was asked for exactly once");
	assert.deepEqual(startsOf(mac), [], "and nothing started beside the Run the unanswered resume may have begun again");
});

void test("a told ending whose Run worktree is gone still hands Archon the next piece, from the project's main checkout", async () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "in_progress"), piece(`${EPIC}.2`)]);
	const going = { id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.1`, working_path: worktree };
	mac.runs([going]);
	mac.stand("archon-refuses", "resume");
	// The failed Run's own folder, inside the main checkout as a linked worktree stands to it:
	// bin/finish runs there, and the deferred resume inherits it.
	const runFolder = join(folder, "run-worktree");
	mkdirSync(runFolder, { recursive: true });
	const artifacts = finishArtifacts(mac, "resume-worktree-gone", {});

	const first = runFinish(mac, runFolder, artifacts, `${EPIC}.1`);

	assert.equal(first.status, 0, first.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line while the Run itself still runs");

	// The Run's folder is removed before the deferred resume acts on the ended Run.
	rmSync(runFolder, { recursive: true, force: true });
	mac.runs([{ ...going, status: "failed" }]);
	await waitNotices(mac, 1);
	await waitStarts(mac, 1);

	const lines = anyNotices(mac);
	assert.equal(lines.length, 1, "one line once the resume was refused");
	assert.match(lines[0] ?? "", /ended without a landing/, "today's line for the failure");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "an independent piece was handed to Archon after the told ending, though the Run's folder is gone");
});

void test("a failure told once is not told again after another piece has started and landed in between", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, ["by-hand"]), piece(`${EPIC}.2`), piece(`${EPIC}.3`)]);
	mac.runs([]);
	const refused = { cwd: folder, env: { BD_FAIL_CLAIM: `${EPIC}.1` } };

	const first = mac.run("factory", ["build", EPIC, "--next"], refused);

	assert.equal(first.status, 0, first.stderr);
	assert.equal(noticesOf(mac).length, 1, "the refused by-hand claim told once");
	assert.match(noticesOf(mac)[0] ?? "", /could not be claimed/, "saying the claim was refused");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "and the next piece started");

	// That build ended and its piece landed: a success for another piece settles only its own lines.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(mac.beads("app").map((bead) => bead.id === `${EPIC}.2` ? { ...bead, status: "closed" } : bead)));
	mac.runs([]);

	const second = mac.run("factory", ["build", EPIC, "--next"], refused);

	assert.equal(second.status, 0, second.stderr);
	assert.equal(noticesOf(mac).length, 1, "and the same failure gives no second line after the success in between");
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.3`, "and the following piece started");
});

void test("after a withheld final review, a piece given by hand and landed starts the second final review by itself", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const review = build(mac, folder, "--next");

	assert.equal(review.status, 0, review.stderr);
	assert.equal(startsOf(mac).length, 1, "the first final review started");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and the building mark came off");

	// The review withheld approval and its findings became a piece, which the command given by hand now builds.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify([...mac.beads("app"), piece(`${EPIC}.2`)]));
	mac.runs([]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).at(-1)?.at(-1), `${OWNER} · ${EPIC}.2`, "the command by hand started the new piece");
	assert.equal(buildingField(mac, folder), "yes", "and the Epic is being built again");

	// That piece landed and closed, as its build's bin/finish found it.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(mac.beads("app").map((bead) => bead.id === `${EPIC}.2` ? { ...bead, status: "closed" } : bead)));
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.2`, working_path: worktree }]);

	const artifacts = finishArtifacts(mac, "second-piece-landed", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.2`);

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line for the landed piece");
	const starts = startsOf(mac);
	assert.equal(starts.length, 3, "the second final review was handed to Archon");
	const last = starts.at(-1);
	assert.equal(last?.[(last?.indexOf("run") ?? -1) + 1], "factory-epic-review", "by the ending program itself");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and the building mark came off again");
});

void test("after a withheld final review, a by-hand piece claimed by hand and done lets the second final review start by itself", () => {
	const { mac, folder } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const review = build(mac, folder, "--next");

	assert.equal(review.status, 0, review.stderr);
	assert.equal(startsOf(mac).length, 1, "the first final review started");

	// The review withheld approval and one finding became a piece for an agent's hand.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify([...mac.beads("app"), piece(`${EPIC}.2`, ["by-hand"])]));
	mac.runs([]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 1, "no Run was started for the by-hand piece");
	assert.equal(mac.beads("app").find(({ id }) => id === `${EPIC}.2`)?.status, "in_progress", "the by-hand piece was claimed for the Epic's agent");
	assert.equal(noticesOf(mac).length, 1, "with one line for the Epic's agent");

	// The agent did the piece and closed it; the program's own call now starts the second review.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(mac.beads("app").map((bead) => bead.id === `${EPIC}.2` ? { ...bead, status: "closed" } : bead)));
	mac.runs([]);

	const next = build(mac, folder, "--next");

	assert.equal(next.status, 0, next.stderr);
	const starts = startsOf(mac);
	assert.equal(starts.length, 2, "the second final review was handed to Archon");
	assert.equal(starts.at(-1)?.[(starts.at(-1)?.indexOf("run") ?? -1) + 1], "factory-epic-review", "by the program's own call");
});

void test("after a withheld final review, a piece whose start Archon never answered and that landed starts the second final review by itself", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const review = build(mac, folder, "--next");

	assert.equal(review.status, 0, review.stderr);
	assert.equal(startsOf(mac).length, 1, "the first final review started");

	// The review withheld approval and its finding became a piece. The command by hand asks
	// Archon for its build; Archon accepts the start, the Run stands going, and no answer comes.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify([...mac.beads("app"), piece(`${EPIC}.2`)]));
	mac.runs([]);
	mac.stand("archon-hang-start", "accepted");

	const byHand = mac.run("factory", ["build", EPIC], { cwd: folder, env: { FACTORY_BUILD_START_SECONDS: "2" } });

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 2, "the piece's start was handed to Archon once");
	assert.equal(noticesOf(mac).length, 1, "with one line saying Archon gave no answer");
	rmSync(join(mac.env.STAND_INS ?? "", "archon-hang-start"));

	// That build ran and landed, closing the piece, as its bin/finish found it.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(mac.beads("app").map((bead) => bead.id === `${EPIC}.2` ? { ...bead, status: "closed" } : bead)));
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.2`, working_path: worktree }]);

	const artifacts = finishArtifacts(mac, "unanswered-piece-landed", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.2`);

	assert.equal(done.status, 0, done.stderr);
	assert.equal(anyNotices(mac).length, 1, "no new line for the landed piece");
	const starts = startsOf(mac);
	assert.equal(starts.length, 3, "the second final review was handed to Archon");
	assert.equal(starts.at(-1)?.[(starts.at(-1)?.indexOf("run") ?? -1) + 1], "factory-epic-review", "by the ending program itself");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and the building mark came off again");
});

void test("after a withheld final review, a piece the Owner started by hand and that landed starts the second final review by itself", () => {
	const { mac, folder, worktree } = withEpic([epicBead(["building"]), piece(`${EPIC}.1`, [], "closed")]);
	mac.runs([]);

	const review = build(mac, folder, "--next");

	assert.equal(review.status, 0, review.stderr);
	assert.equal(startsOf(mac).length, 1, "the first final review started");

	// The review withheld approval; the Owner started the finding piece's build by hand,
	// outside this program, and the command by hand sees that build going and starts nothing.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify([...mac.beads("app"), piece(`${EPIC}.2`)]));
	mac.runs([{ id: RUN, status: "running", workflow_name: "factory-build", user_message: `${OWNER} · ${EPIC}.2`, working_path: worktree }]);

	const byHand = build(mac, folder);

	assert.equal(byHand.status, 0, byHand.stderr);
	assert.equal(startsOf(mac).length, 1, "the command by hand started nothing while that build was going");
	assert.equal(buildingField(mac, folder), "yes", "and the Epic is being built again");

	// That build landed and closed the piece, as its bin/finish found it.
	writeFileSync(join(folder, ".beads", "stand-in.json"), JSON.stringify(mac.beads("app").map((bead) => bead.id === `${EPIC}.2` ? { ...bead, status: "closed" } : bead)));

	const artifacts = finishArtifacts(mac, "hand-started-piece-landed", {
		landing: "squashed onto app-1-work and pushed it\n",
		landed: "yes\n",
		"bead-state": "closed the Bead\n",
	});

	const done = runFinish(mac, worktree, artifacts, `${EPIC}.2`);

	assert.equal(done.status, 0, done.stderr);
	assert.deepEqual(anyNotices(mac), [], "no line for the landed piece");
	const starts = startsOf(mac);
	assert.equal(starts.length, 2, "the second final review was handed to Archon");
	assert.equal(starts.at(-1)?.[(starts.at(-1)?.indexOf("run") ?? -1) + 1], "factory-epic-review", "by the ending program itself");
	assert.deepEqual(epicLabels(mac), [`epic-branch:${BRANCH}`], "and the building mark came off again");
});
