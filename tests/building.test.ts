/**
 * `factory build <epic id>` (factory_core/building.py): one command starts and stops the building of
 * an Epic, one piece at a time. The seam is the command run for real on a `factoryHome` against its
 * stand-in bd and Archon: which start Archon was handed, with which message, base and Workflow;
 * which Bead is claimed and which labels an Epic has afterwards; and which one line a refusal or a
 * by-hand piece leaves in the Epic Owner's Notice file.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised, root } from "./fixtures/factory-home.ts";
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
