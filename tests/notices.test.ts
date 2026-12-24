/**
 * Notices: each line of a Project Manager's Notice file arrives in its conversation as a
 * message of its own, never through the text box, and the file outlives the session, so a
 * Notice written before it started or one it was killed inside arrives too (GLOSSARY.md,
 * `Notice`; fac-qpv.2.1, fac-618).
 *
 * The seam is the extension in a Project Manager's session: pi in RPC mode with
 * `project-manager/notices.ts`, a Notice file in a temporary folder and the reply test
 * provider at the edge, which records the conversation each request carried. A test writes
 * the line `bin/tell-pm` writes and reads what reached the conversation: what the extension
 * keeps beside the file is its own to shape, so no test reads it except the fac-1qi tests,
 * which read the status file to check the batch bound and the reap are written back. The platform's change
 * notification is the edge that failed in fac-8xl, so one test breaks it on purpose, and the
 * process is the pane's session, so a test can kill it and start the next one. The sessions
 * themselves are started by tests/fixtures/notices-pi.ts, which stops each session when its
 * test ends, pass or fail, so a test that fails before its own stop cannot leak a pi session
 * and hang the suite (fac-hotw second pass).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
// The pi fixture comes first, so its file-end stop of live sessions is registered before
// the scratch helper's file-end removal: sessions stop before their folders are removed.
import { isRecord, isString, sleep, startPi } from "./fixtures/notices-pi.ts";
import type { PiMachine } from "./fixtures/notices-pi.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** One model request the test provider answered: the text of each message it was sent. */
type Request = { messages: Array<string> };

/** The temporary machine the pi fixture drives: one type, defined beside startPi. */
type Machine = PiMachine;

/** One temporary machine whose Notice file lives in the folder `bin/tell-pm` writes to. */
function makeMachine(): Machine {
	const dir = scratchDir("factory-notices-");
	const home = path.join(dir, "home");
	fs.mkdirSync(home, { recursive: true });

	return {
		dir,
		home,
		agentDir: path.join(dir, "pi-agent"),
		noticeFile: path.join(home, ".local", "share", "factory", "notices", "pm-calc.md"),
		log: path.join(dir, "requests.jsonl"),
		deadWatchLog: path.join(dir, "dead-watches.txt"),
		replyHold: path.join(dir, "reply-hold"),
	};
}

/** The line a Run's last node leaves: one dated line, as bin/tell-pm writes it. */
const writeNotice = (machine: Machine, line: string): void => {
	fs.mkdirSync(path.dirname(machine.noticeFile), { recursive: true });
	fs.appendFileSync(machine.noticeFile, `${line}\n`);
};

/** A guard that checks a parsed request before the test reads its messages. */
function isRequest(value: unknown): value is Request {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The requests the test provider has answered so far, oldest first. */
const readRequests = (log: string): Array<Request> => {
	if (!fs.existsSync(log)) {
		return [];
	}

	return fs
		.readFileSync(log, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const parsed: unknown = JSON.parse(line);

			if (!isRequest(parsed)) {
				throw new Error("the provider did not record a request");
			}

			return parsed;
		});
};

/** Wait until the test provider has answered `count` requests across `logs`, each log's own
 * in the order it arrived, then return them all. */
async function waitForRequestsIn(logs: Array<string>, count: number): Promise<Array<Request>> {
	const start = Date.now();

	for (;;) {
		const requests = logs.flatMap(readRequests);

		if (requests.length >= count) {return requests;}

		if (Date.now() - start > 15_000) {
			throw new Error(`the test provider saw ${requests.length} requests in ${logs.join(", ")}, not ${count}`);
		}

		await sleep(20);
	}
}

/** Wait until the test provider has answered `count` requests, then return them all. */
async function waitForRequests(log: string, count: number): Promise<Array<Request>> {
	return waitForRequestsIn([log], count);
}

/** How long a test waits before saying a Notice did not arrive: the file is read once a
 * second, so two reads pass in this window. */
const QUIET_MS = 1500;

const conversation = (request: Request): string => request.messages.join("\n");

/** A Notice's id, the way the extension names it: the hash of its line. */
const idOf = (line: string): string =>
	createHash("sha256").update(line).digest("hex").slice(0, 16);

/** The status file the extension keeps beside the Notice file, the way the extension names it:
 * `pm-calc.md` has `pm-calc.status`. */
const statusFileOf = (machine: Machine): string => {
	const { dir, name } = path.parse(machine.noticeFile);

	return path.join(dir, `${name}.status`);
};

/** The last status the status file records for each id: the last record for an id wins. */
const readStatuses = (statusFile: string): Map<string, string> => {
	const statuses = new Map<string, string>();

	if (!fs.existsSync(statusFile)) {return statuses;}

	for (const line of fs.readFileSync(statusFile, "utf8").split("\n")) {
		if (!line.trim()) {continue;}

		const parsed: unknown = JSON.parse(line);

		if (!isRecord(parsed)) {continue;}

		const { id, status } = parsed;

		if (isString(id) && isString(status)) {statuses.set(id, status);}
	}

	return statuses;
};

/** The test provider's record of one session's requests, in a folder of its own so a test
 * that runs two sessions can tell them apart. */
const logFile = (machine: Machine, name: string): string => path.join(machine.dir, `${name}.jsonl`);

void test("a report kept for a project below the priority floor arrives at its next session, after that session has taken the pane, and only once", async (t) => {
	// bin/report-pm keeps a report to a project below the Mac's priority floor whose
	// Manager is not running instead of opening that Manager (fac-as77.22.2). The kept
	// report must reach the next session as a Notice even when that session is the
	// pane's first: a Notice already in the file then is recorded as acted on and
	// never read, so the kept report is delivered only after the session has taken
	// the pane's Notices. This test drives both public seams: report-pm with a
	// stand-in herdr on PATH, then a real pi session with this extension.
	const machine = makeMachine();
	const project = path.join(machine.dir, "Projects", "calc");
	fs.mkdirSync(project, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	execFileSync("git", ["-C", project, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", project, "config", "user.email", "factory-test@example.com"]);
	execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: project });

	const created = spawnSync(
		"bd",
		["create", "--silent", "--type=epic", "--title=calc", "--labels=project-root", "-p=3"],
		{ cwd: project, encoding: "utf8" },
	);

	assert.equal(created.status, 0, `bd create: ${created.stderr || created.stdout}`);
	const profileDir = path.join(machine.home, ".config", "factory");
	fs.mkdirSync(profileDir, { recursive: true });
	fs.writeFileSync(path.join(profileDir, "profile"), "PRIORITY_FLOOR=P2\n");
	const stubBin = path.join(machine.dir, "bin");
	fs.mkdirSync(stubBin, { recursive: true });
	const herdrLog = path.join(machine.dir, "herdr.log");
	const stubHerdr = path.join(stubBin, "herdr");
	// The stand-in answers only the pane list report-pm makes before it decides to keep
	// the report: a workspace create would print no pane id and fail this test.
	fs.writeFileSync(
		stubHerdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"pane list")
		printf '{"result":{"panes":[]}}\\n'
		;;
esac
exit 0
`,
	);
	fs.chmodSync(stubHerdr, 0o755);
	// A Notice already in the file when the pane is first taken: the first session
	// records it as acted on, and the kept report must still be read after that.
	const old = "2026-11-18 09:00 Run 50ae54e5 (factory-build) for Bead fac-30 ended merged.";
	writeNotice(machine, old);
	const report = "The board export is broken in calc.";
	const reportPm = path.join(import.meta.dirname, "..", "bin", "report-pm");

	const kept = spawnSync(reportPm, [project, report], {
		cwd: machine.dir,
		encoding: "utf8",
		env: {
			...process.env,
			HOME: machine.home,
			PATH: `${stubBin}:${process.env.PATH ?? ""}`,
			HERDR_LOG: herdrLog,
		},
	});

	assert.equal(kept.status, 0, kept.stderr);
	assert.match(kept.stdout, /next woken/, "report-pm says the report waits until the project is next woken");
	const herdrCalls = fs.readFileSync(herdrLog, "utf8").split("\n").filter(Boolean);
	assert.deepEqual(herdrCalls, ["pane list"], "report-pm opens no herdr space and starts no Manager");
	assert.deepEqual(
		fs.readFileSync(machine.noticeFile, "utf8").split("\n").filter(Boolean),
		[old],
		"the kept report is not in the Notice file before the next session",
	);
	const heldFile = path.join(path.dirname(machine.noticeFile), "pm-calc.held");
	const keptReport = fs.readFileSync(heldFile, "utf8");
	assert.equal(keptReport.trim().split("\n").length, 1, "the report is kept beside the Notice file");
	assert.ok(keptReport.includes(report), "the kept line is the report");

	const firstLog = logFile(machine, "first");
	const first = startPi(machine, { log: firstLog }, t);

	try {
		await first.ready();
		const [request] = await waitForRequests(firstLog, 1);
		assert.ok(conversation(request).includes(report), `the next session is sent the kept report: ${conversation(request)}`);
		assert.ok(!conversation(request).includes(old), "the Notice already in the file at the first take is not delivered");
		await first.idle();
	} finally {
		await first.stop();
	}

	const fresh = "2026-11-19 10:00 Run 72c07607 (factory-build) for Bead fac-31 ended merged.";
	writeNotice(machine, fresh);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();
		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(fresh), "the second session delivers the pending Notice, so it is reading the file");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, "the kept report is delivered once only, not again to the next session");
	} finally {
		await next.stop();
	}
});

void test("a Notice arrives even when the platform tells the session nothing changed", async (t) => {
	// The watcher pi-notices used went silent in one pane with nothing to show it, and three
	// Notices never arrived (fac-8xl). The line below is written while the platform's change
	// notification is broken, so only a reader that looks at the file itself can find it.
	const machine = makeMachine();
	const pi = startPi(machine, { deadChangeNotification: true }, t);

	try {
		await pi.ready();
		const line = "2026-11-19 10:00 Run 50ae54e5 (factory-build-gated) for Bead fac-1 waits for the Human's taste-and-fit check.";
		writeNotice(machine, line);

		const [request] = await waitForRequests(machine.log, 1);

		assert.ok(conversation(request).includes(line), `the turn was sent the Notice: ${conversation(request)}`);
		assert.equal(
			fs.readFileSync(machine.deadWatchLog, "utf8").split("\n")[0],
			"loaded",
			"the platform's change notification was broken for this session, so nothing announced the line",
		);
	} finally {
		await pi.stop();
	}
});

void test("a Notice that arrives while a turn is running waits for that turn to end", async (t) => {
	const machine = makeMachine();
	// The reply waits for this file to go, the way a model that takes time holds its turn open.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what is running?" });
		const [running] = await waitForRequests(machine.log, 1);

		const line = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-2 ended merged.";
		writeNotice(machine, line);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the running turn never saw the Notice");

		fs.rmSync(machine.replyHold);
		const [, after] = await waitForRequests(machine.log, 2);

		assert.ok(!conversation(running).includes(line), "the turn already running was not sent the Notice");
		assert.ok(conversation(after).includes(line), `the turn after it was sent the Notice: ${conversation(after)}`);
	} finally {
		await pi.stop();
	}
});

/** A scratch Factory a real GM session starts through, as install lays it out: the files
 * project-manager/gm reads, the Managers' folder holding the Notices extension linked into
 * extensions/ and the GM's three skills, a Profile naming the reply-test model and a projects
 * folder, and a stand-in herdr first on PATH reporting no running GM. Returns the Factory
 * folder and the stand-in bin folder. */
function makeGmFactory(machine: Machine) {
	const repoRoot = path.join(import.meta.dirname, "..");
	const factory = path.join(machine.dir, "factory-copy");

	for (const file of ["GLOSSARY.md", "bin/manager-skills", "bin/pm-find-manager", "project-manager/gm", "project-manager/gm.md", "project-manager/missing-roles-query.ts", "project-manager/notices.ts", "project-manager/shared.md", "project-manager/skill-args.sh"]) {
		const source = path.join(repoRoot, file);
		const copy = path.join(factory, file);
		fs.mkdirSync(path.dirname(copy), { recursive: true });
		fs.copyFileSync(source, copy);
		fs.chmodSync(copy, fs.statSync(source).mode);
	}

	fs.mkdirSync(path.join(factory, "pm-agent", "extensions"), { recursive: true });
	fs.symlinkSync(path.join(factory, "project-manager", "notices.ts"), path.join(factory, "pm-agent", "extensions", "notices.ts"));

	for (const name of ["gm-council", "setup", "report-factory-fault"]) {
		const skill = path.join(factory, "pm-agent", "skills", name);
		fs.mkdirSync(skill, { recursive: true });
		fs.writeFileSync(path.join(skill, "SKILL.md"), `---\nname: ${name}\n---\n`);
	}

	const projects = path.join(machine.dir, "projects");
	fs.mkdirSync(projects, { recursive: true });
	const profileDir = path.join(machine.home, ".config", "factory");
	fs.mkdirSync(profileDir, { recursive: true });
	fs.writeFileSync(
		path.join(profileDir, "profile"),
		[`GM_MODEL=reply-test/reply`, `PROJECTS_DIR=${projects}`, "BOARD_PORT=3917"].join("\n") + "\n",
	);
	const stubBin = path.join(machine.dir, "bin");
	fs.mkdirSync(stubBin, { recursive: true });
	fs.writeFileSync(
		path.join(stubBin, "herdr"),
		`#!/bin/sh
case "$1 $2" in
	"pane list")
		printf '{"result":{"panes":[]}}\\n'
		;;
esac
exit 0
`,
	);
	fs.chmodSync(path.join(stubBin, "herdr"), 0o755);

	return { factory, stubBin };
}

void test("a GM Notice written while the person is talking to the GM waits for that turn to end", async (t) => {
	// The GM gains the Managers' Notice reader on its own file, gm.md
	// (project-manager/gm exports it as FACTORY_NOTICES_FILE), so a real-time project
	// event reaches it between the person's messages and never inside the turn the
	// person is in (fac-as77.31.4). This drives that reader in a real pi session started
	// through project-manager/gm itself, in a scratch Factory whose Managers' folder
	// holds the Notices extension linked the way install links it: a broken link between
	// the GM's start and its reader — the wrong folder exported, or the Notice file not
	// named — fails here, where a session started by naming the extension directly could
	// not see it. The scratch Profile names the reply-test model directly and the
	// projects folder the launcher starts pi in, and a stand-in herdr first on PATH
	// reports no running GM, so the launcher starts fresh.
	const machine = makeMachine();
	machine.noticeFile = path.join(machine.home, ".local", "share", "factory", "notices", "gm.md");
	const { factory, stubBin } = makeGmFactory(machine);
	// The reply waits for this file to go, the way a turn with the person stays open.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, { gmFactory: factory, pathPrefix: stubBin }, t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what needs me?" });
		const [running] = await waitForRequests(machine.log, 1);

		const line = "2026-12-14 09:00 calc: a new decision Ask waits on the person: Should the total round up?";
		writeNotice(machine, line);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the turn with the person never saw the GM Notice");

		fs.rmSync(machine.replyHold);
		const [, after] = await waitForRequests(machine.log, 2);

		assert.ok(!conversation(running).includes(line), "the turn already running was not sent the GM Notice");
		assert.ok(conversation(after).includes(line), `the turn after it was sent the GM Notice: ${conversation(after)}`);
	} finally {
		await pi.stop();
	}
});

/** A real GM session started through project-manager/gm, with the two accumulated lines
 * already waiting in the GM's second file (gm.accumulated, the file project-manager/gm
 * exports as FACTORY_ACCUMULATED_FILE): work reaching main and a request one Project
 * Manager sent another (fac-as77.31.5), and one line kept for the catch-up waiting in
 * gm.kept beside it, the store only the explicit catch-up take empties
 * (fac-as77.125.4). */
function startGmWithAccumulated(t: TestContext) {
	const machine = makeMachine();
	machine.noticeFile = path.join(machine.home, ".local", "share", "factory", "notices", "gm.md");
	const { factory, stubBin } = makeGmFactory(machine);
	const accumulatedFile = path.join(machine.home, ".local", "share", "factory", "notices", "gm.accumulated");
	const workLine = "2026-12-14 09:00 Work reached main in calc: fac-9 landed on main (squashed onto main and pushed it).";
	const requestLine = "2026-12-14 09:05 pm-calc asked radio-silence: The board export is broken in radio-silence.";
	const keptFile = path.join(machine.home, ".local", "share", "factory", "notices", "gm.kept");
	const keptLine = "2026-12-14 09:02 New question waiting on the person in calc was kept for the catch-up: Should the total round up?";
	fs.mkdirSync(path.dirname(accumulatedFile), { recursive: true });
	fs.writeFileSync(accumulatedFile, `${workLine}\n${requestLine}\n`);
	fs.writeFileSync(keptFile, `${keptLine}\n`);
	const pi = startPi(machine, { gmFactory: factory, pathPrefix: stubBin }, t);

	return { machine, pi, accumulatedFile, workLine, requestLine, keptFile, keptLine };
}

void test("accumulated GM events alone start no turn", async (t) => {
	// Accumulated events are not Notices, so they wake nothing: no turn of their own
	// starts while they wait in gm.accumulated (fac-as77.31.5). This drives a real pi
	// GM started through project-manager/gm in a scratch Factory, so a broken link
	// between the GM's start and the file fails here.
	const { machine, pi } = startGmWithAccumulated(t);

	try {
		await pi.ready();
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 0, "the accumulated lines alone start no turn");
	} finally {
		await pi.stop();
	}
});

void test("a GM Notice turn is not handed the accumulated events, which still wait", async (t) => {
	// A real-time Notice still wakes the GM between the person's messages, but its turn
	// is no message from the person, so the accumulated lines stay waiting in their
	// file, handed to no turn (fac-as77.31.5).
	const { machine, pi, accumulatedFile, workLine, requestLine } = startGmWithAccumulated(t);

	try {
		await pi.ready();
		const noticeLine = "2026-12-14 09:10 New question waiting on the person in calc (fac-10, decision): Should the total round up?";
		writeNotice(machine, noticeLine);
		const [noticeTurn] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(noticeTurn).includes(noticeLine), `the Notice turn was sent the Notice: ${conversation(noticeTurn)}`);
		assert.ok(!conversation(noticeTurn).includes(workLine), "the Notice turn was not handed the accumulated work line");
		assert.ok(!conversation(noticeTurn).includes(requestLine), "the Notice turn was not handed the accumulated request line");
		assert.equal(fs.readFileSync(accumulatedFile, "utf8"), `${workLine}\n${requestLine}\n`, "the file still waits after a Notice turn");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("the person's next message hands the GM the accumulated events and empties their file", async (t) => {
	// The turn the person's next message starts is handed both accumulated lines, and
	// the file is emptied as they are handed over, so they arrive once (fac-as77.31.5).
	const { machine, pi, accumulatedFile, workLine, requestLine } = startGmWithAccumulated(t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what needs me?" });
		const [personTurn] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(personTurn).includes(workLine), `the person's turn was handed the work line: ${conversation(personTurn)}`);
		assert.ok(conversation(personTurn).includes(requestLine), `the person's turn was handed the request line: ${conversation(personTurn)}`);

		// The person's turn reaching the provider proves the handler ran, so the file it emptied while handing its lines over is already gone or empty.
		assert.ok(!fs.existsSync(accumulatedFile) || fs.readFileSync(accumulatedFile, "utf8").trim() === "", "the accumulated file was emptied as its lines were handed over");
	} finally {
		await pi.stop();
	}
});

void test("the person's next message never drains the kept-for-catch-up store", async (t) => {
	// Kept news waits for the explicit catch-up take and for nothing else: the turn
	// the person's ordinary message starts is handed the handed file's lines exactly
	// as today, and the kept store beside it is neither surfaced in that turn nor
	// emptied by it (fac-as77.125.4).
	const { machine, pi, accumulatedFile, workLine, requestLine, keptFile, keptLine } = startGmWithAccumulated(t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what needs me?" });
		const [personTurn] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(personTurn).includes(workLine), `the person's turn was handed the work line: ${conversation(personTurn)}`);
		assert.ok(conversation(personTurn).includes(requestLine), `the person's turn was handed the request line: ${conversation(personTurn)}`);
		assert.ok(!conversation(personTurn).includes(keptLine), "the person's turn was not handed the line kept for the catch-up");
		assert.ok(!fs.existsSync(accumulatedFile) || fs.readFileSync(accumulatedFile, "utf8").trim() === "", "the handed file was emptied as its lines were handed over");
		assert.equal(fs.readFileSync(keptFile, "utf8"), `${keptLine}\n`, "the kept store still waits, untouched, after an ordinary message");
	} finally {
		await pi.stop();
	}
});

void test("a GM Notice turn receives neither the handed file's lines nor the kept store's", async (t) => {
	// A run a Notice starts is no message from the person, so it is handed neither
	// file's lines: the handed file keeps waiting for the person's next message and
	// the kept store keeps waiting for the explicit catch-up take (fac-as77.125.4).
	const { machine, pi, accumulatedFile, workLine, requestLine, keptFile, keptLine } = startGmWithAccumulated(t);

	try {
		await pi.ready();
		const noticeLine = "2026-12-14 09:10 New question waiting on the person in calc (fac-10, decision): Should the total round up?";
		writeNotice(machine, noticeLine);
		const [noticeTurn] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(noticeTurn).includes(noticeLine), `the Notice turn was sent the Notice: ${conversation(noticeTurn)}`);
		assert.ok(!conversation(noticeTurn).includes(workLine), "the Notice turn was not handed the accumulated work line");
		assert.ok(!conversation(noticeTurn).includes(requestLine), "the Notice turn was not handed the accumulated request line");
		assert.ok(!conversation(noticeTurn).includes(keptLine), "the Notice turn was not handed the line kept for the catch-up");
		assert.equal(fs.readFileSync(accumulatedFile, "utf8"), `${workLine}\n${requestLine}\n`, "the handed file still waits after a Notice turn");
		assert.equal(fs.readFileSync(keptFile, "utf8"), `${keptLine}\n`, "the kept store still waits after a Notice turn");
		await pi.idle();
	} finally {
		await pi.stop();
	}
});

void test("Notices already in the file when the Factory first takes a pane are not delivered", async (t) => {
	// An install finds a pane's file holding Notices from Runs handled long ago. The status
	// file has just been made, so its absence is no sign that those are pending: the first
	// session records them as acted on rather than working through them again (fac-618).
	const machine = makeMachine();
	const old = "2026-11-18 09:00 Run 50ae54e5 (factory-build) for Bead fac-12 ended merged.";
	const alsoOld = "2026-11-18 10:00 Run 61bf65f6 (factory-build) for Bead fac-13 ended failed.";
	writeNotice(machine, old);
	writeNotice(machine, alsoOld);
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 0, "no Notice already in the file was delivered");

		// A Notice written once the pane is taken arrives, so the session is reading the file
		// and the quiet above is the recording rather than a reader that never ran.
		const fresh = "2026-11-19 10:00 Run 72c07607 (factory-build) for Bead fac-14 ended merged.";
		writeNotice(machine, fresh);
		const [request] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(request).includes(fresh), `the Notice written after the start arrives: ${conversation(request)}`);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, `only the new Notice was delivered: ${JSON.stringify(readRequests(machine.log))}`);
	} finally {
		await pi.stop();
	}
});

void test("a Notice written while no session was open is delivered when the session starts", async (t) => {
	// The Project Manager's pane can be closed when a Run ends, and the Notice is the Run's
	// ending: the session pulls what is still pending on its way up rather than leaving the
	// Run to the status check.
	const machine = makeMachine();
	// The pane's status file is made by the session that takes the pane; the Notice below
	// belongs to the pane after that, so it is pending rather than one of the file's old ones.
	const first = startPi(machine, { log: logFile(machine, "first") }, t);
	await first.ready();
	await first.stop();

	const line = "2026-11-19 09:00 Run 72c07607 (factory-build) for Bead fac-3 ended merged.";
	writeNotice(machine, line);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the session was sent the pending Notice: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a session that starts when the status file already exists refreshes it, so a report can wait for the new session", async (t) => {
	// bin/report-pm waits for a status file written after it opened the Project Manager.
	// An earlier session's file with no pending Notices would otherwise leave nothing for
	// the new session to record, so the wait would never end: every start refreshes the
	// file's write time, even with nothing to deliver.
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") }, t);
	await first.ready();
	await first.stop();
	const statusFile = statusFileOf(machine);
	assert.ok(fs.existsSync(statusFile), "the first session takes the pane, so the status file exists");
	const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
	fs.utimesSync(statusFile, old, old);
	const stale = fs.statSync(statusFile).mtimeMs;
	const next = startPi(machine, { log: logFile(machine, "next") }, t);

	try {
		await next.ready();
		const start = Date.now();
		let fresh = fs.statSync(statusFile).mtimeMs;

		while (fresh <= stale) {
			if (Date.now() - start > 5000) {break;}

			await sleep(50);
			fresh = fs.statSync(statusFile).mtimeMs;
		}

		assert.ok(fresh > stale, "the new session refreshed the status file left by the earlier session");
		assert.ok(Date.now() - fresh < 60_000, "the refresh is the new session's start, not the old file");
	} finally {
		await next.stop();
	}
});

void test("a Notice a session acted on is not delivered again to the next session", async (t) => {
	// A Notice that reached a turn is in the conversation, and the session after it resuming the
	// pane must not record the same Run twice (fac-618, fac-c94).
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const acted = "2026-11-19 10:00 Run 50ae54e5 (factory-build) for Bead fac-5 ended merged.";
	const first = startPi(machine, { log: firstLog }, t);

	try {
		await first.ready();
		writeNotice(machine, acted);
		await waitForRequests(firstLog, 1);
		await first.idle();
	} finally {
		await first.stop();
	}

	const pending = "2026-11-19 10:20 Run 61bf65f6 (factory-build) for Bead fac-6 ended failed.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `the Notice already acted on was not sent again: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice a session was killed before acting on is delivered again to the next session", async (t) => {
	// The turn that carried a Notice never settled, so nothing says the Project Manager did
	// what a Notice asks: the Notice is pulled again rather than lost with the process.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-7 ended merged.";
	// The reply waits for this file to go, so the Notice's turn is still running when it dies.
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog }, t);
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.crash();
	fs.rmSync(machine.replyHold);

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice the killed session never acted on arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("two sessions under one pane name deliver each Notice once", async (t) => {
	// Two Project Manager sessions have run under one pane name and both acted on every Notice
	// (2026-11-11). Only the session that holds the pane's lock takes them.
	const machine = makeMachine();
	const logs = [logFile(machine, "one"), logFile(machine, "two")];
	// The reply is held, so the Notice's turn is still running in whichever session took it
	// when the other session looks: a second session that read the file too would send it again.
	fs.writeFileSync(machine.replyHold, "");
	const one = startPi(machine, { log: logs[0] }, t);
	const two = startPi(machine, { log: logs[1] }, t);

	try {
		await one.ready();
		await two.ready();
		const line = "2026-11-19 10:15 Run 50ae54e5 (factory-build) for Bead fac-8 ended merged.";
		writeNotice(machine, line);

		const delivered = await waitForRequestsIn(logs, 1);
		assert.ok(conversation(delivered[0]).includes(line), `the Notice reached one of the sessions: ${conversation(delivered[0])}`);
		await sleep(QUIET_MS);
		assert.equal(
			readRequests(logs[0]).length + readRequests(logs[1]).length,
			1,
			`the whole pane was sent the Notice once: ${JSON.stringify(logs.map(readRequests))}`,
		);
	} finally {
		fs.rmSync(machine.replyHold);
		await one.stop();
		await two.stop();
	}
});

void test("the same Notice line written twice reaches the Project Manager once", async (t) => {
	// Two identical lines are one event, named by the hash of the text. A retry that lands in a
	// later minute writes a new date into the line and so a second event; its Bead's record is
	// what keeps the Project Manager from acting on one ending twice (fac-c94).
	const machine = makeMachine();
	const line = "2026-11-19 10:20 Run 83d18718 (factory-build) for Bead fac-9 ended merged.";
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		writeNotice(machine, line);
		writeNotice(machine, line);

		const [request] = await waitForRequests(machine.log, 1);
		assert.ok(conversation(request).includes(line), `the Notice arrives: ${conversation(request)}`);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, `the second copy of the Notice was not sent: ${JSON.stringify(readRequests(machine.log))}`);
	} finally {
		await pi.stop();
	}
});

void test("a Notice whose turn the Human ended early is delivered again to the next session", async (t) => {
	// Esc ends the turn the Notice started, so nothing says the Project Manager did what the
	// Notice asks; the next session pulls it rather than leaving the Run unrecorded.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	// The reply is held, so the Notice's turn is still running when the Human ends it.
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog }, t);
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.request({ type: "abort" });
	await first.idle();
	fs.rmSync(machine.replyHold);
	await first.stop();

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice whose turn was cut short arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice whose turn ends in a provider error is delivered again to the next session", async (t) => {
	// The provider refuses the request the Notice started, so the Project Manager did nothing
	// with the Notice: the next session pulls it rather than leaving the Run unrecorded.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:28 Run 50ae54e5 (factory-build) for Bead fac-15 ended merged.";
	const replyFail = path.join(machine.dir, "fail-replies");
	fs.writeFileSync(replyFail, "");
	const first = startPi(machine, { log: firstLog, replyFail }, t);
	await first.ready();
	writeNotice(machine, line);
	await waitForRequests(firstLog, 1);
	await first.idle();
	await first.stop();
	fs.rmSync(replyFail);

	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(request).includes(line), `the Notice the failed turn never acted on arrives again: ${conversation(request)}`);
	} finally {
		await next.stop();
	}
});

void test("a session restart delivers only a small bounded batch, oldest first", async (t) => {
	// A pane closed with five Notices pending must not wake to five turns at once: the session
	// restarting into a backlog delivers a small batch, oldest first, and delivers nothing
	// more until that batch's run settles, so the backlog paces itself one batch per turn
	// instead of filling the queue in the first seconds (fac-1qi).
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") }, t);
	await first.ready();
	await first.stop();

	const lines = [
		"2026-11-19 10:00 Run 11111111 (factory-build) for Bead fac-20 ended merged.",
		"2026-11-19 10:01 Run 22222222 (factory-build) for Bead fac-21 ended merged.",
		"2026-11-19 10:02 Run 33333333 (factory-build) for Bead fac-22 ended merged.",
		"2026-11-19 10:03 Run 44444444 (factory-build) for Bead fac-23 ended merged.",
		"2026-11-19 10:04 Run 55555555 (factory-build) for Bead fac-24 ended merged.",
	];

	for (const line of lines) {writeNotice(machine, line);}

	// The reply is held, so the first batch's run never settles while later reads happen.
	fs.writeFileSync(machine.replyHold, "");
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();
		await waitForRequests(nextLog, 1);
		// Several reads pass while the first batch's run is still open.
		await sleep(2600);
		assert.equal(readRequests(nextLog).length, 1, "no new turn starts while the first batch's run is still open");
		const delivered = readRequests(nextLog).map(conversation).join("\n");
		assert.ok(delivered.includes(lines[0]), "the oldest pending Notice is in the first batch");
		const statuses = readStatuses(statusFileOf(machine));

		for (const line of lines.slice(0, 3))
			{assert.equal(statuses.get(idOf(line)), "delivered", `the first batch is recorded delivered: ${line}`);}

		for (const line of lines.slice(3))
			{assert.equal(statuses.has(idOf(line)), false, `the rest waits undelivered until the run settles: ${line}`);}

		// Once the run settles the rest arrives in a later batch: paced, not dropped.
		fs.rmSync(machine.replyHold);
		await waitForRequests(nextLog, 5);
		const all = readRequests(nextLog).map(conversation).join("\n");

		for (const line of lines) {assert.ok(all.includes(line), `the paced Notice still arrives: ${line}`);}
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await next.stop();
	}
});

void test("a delivered Notice stranded past its retry window is not delivered again", async (t) => {
	// A Notice whose turn never settled stays at delivered so the next session retries it, but
	// a delivered record days old is a handled Notice the retry already covered: once past its
	// retry window it reads as acted on rather than starting another turn on it, and the
	// reaping is written back so a session with a longer window never replays it (fac-1qi).
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const stranded = "2026-11-19 10:05 Run 61bf65f6 (factory-build) for Bead fac-25 ended merged.";
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog }, t);
	await first.ready();
	writeNotice(machine, stranded);
	await waitForRequests(firstLog, 1);
	await first.crash();
	fs.rmSync(machine.replyHold);
	// The stranded delivery ages past the retry window the next session allows.
	await sleep(1500);

	const fresh = "2026-11-19 10:20 Run 61bf65f6 (factory-build) for Bead fac-26 ended failed.";
	writeNotice(machine, fresh);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog, noticesTtlMs: 1000 }, t);

	try {
		await next.ready();

		await waitForRequests(nextLog, 1);
		await sleep(QUIET_MS);
		const delivered = readRequests(nextLog).map(conversation).join("\n");
		assert.ok(delivered.includes(fresh), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!delivered.includes(stranded), "the Notice stranded past its retry window was not sent again");
		assert.equal(
			readStatuses(statusFileOf(machine)).get(idOf(stranded)),
			"acted on",
			"the reap is written back, so the stranded Notice stays reaped",
		);
	} finally {
		await next.stop();
	}

	// A session with a longer window still never replays it: the reap held in the file.
	const later = "2026-11-19 10:30 Run 61bf65f6 (factory-build) for Bead fac-27 ended merged.";
	writeNotice(machine, later);
	const thirdLog = logFile(machine, "third");
	const third = startPi(machine, { log: thirdLog }, t);

	try {
		await third.ready();
		await waitForRequests(thirdLog, 1);
		await sleep(QUIET_MS);
		const delivered = readRequests(thirdLog).map(conversation).join("\n");
		assert.ok(delivered.includes(later), "the third session delivers its pending Notice, so it is reading the file");
		assert.ok(!delivered.includes(stranded), "the reaped Notice stays reaped under a longer window");
	} finally {
		await third.stop();
	}
});

void test("the session that was holding back takes the pane when the session holding it goes", async (t) => {
	// A second session leaves the Notices to the one holding the pane's lock, and it must not
	// stay deaf for good: when the holder stops, the waiting session takes the pane over.
	const machine = makeMachine();
	const holderLog = logFile(machine, "holder");
	const waitingLog = logFile(machine, "waiting");
	// The reply is held, so the Notice stays delivered and unacted on while the holder stops.
	fs.writeFileSync(machine.replyHold, "");
	const holder = startPi(machine, { log: holderLog }, t);

	try {
		await holder.ready();
		// The pane is taken by the holder's first read, a second after it starts.
		await sleep(QUIET_MS);
		const line = "2026-11-19 10:30 Run 83d18718 (factory-build) for Bead fac-11 ended merged.";
		writeNotice(machine, line);
		await waitForRequests(holderLog, 1);

		// Started after the pane is taken, so it finds a live holder and has to wait.
		const waiting = startPi(machine, { log: waitingLog }, t);

		try {
			await waiting.ready();
			await sleep(QUIET_MS);
			assert.equal(
				readRequests(waitingLog).length,
				0,
				`the session that found a live holder left the Notice to it: ${JSON.stringify(readRequests(waitingLog))}`,
			);

			await holder.stop();
			fs.rmSync(machine.replyHold, { force: true });

			const [taken] = await waitForRequests(waitingLog, 1);
			assert.ok(conversation(taken).includes(line), `the waiting session took the Notice over: ${conversation(taken)}`);
		} finally {
			await waiting.stop();
		}
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await holder.stop();
	}
});

void test("a Notice delivered in an aborted run is acted on when a later run of the same session settles cleanly", async (t) => {
	// The Human ends the Notice's turn, but the session goes on: the Notice stays in the
	// conversation, so the next clean run has held it. That run settles it, and the next
	// session does not pull it again.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog }, t);

	try {
		await first.ready();
		writeNotice(machine, line);
		await waitForRequests(firstLog, 1);
		await first.request({ type: "abort" });
		await first.idle();
		fs.rmSync(machine.replyHold);
		await first.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(firstLog, 2);
		await first.idle();
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await first.stop();
	}

	const pending = "2026-11-19 10:26 Run 83d18718 (factory-build) for Bead fac-16 ended merged.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!conversation(request).includes(line), "the Notice the earlier session held through a clean run is not sent again");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `no later read replays the settled Notice: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a Notice delivered in a provider-error run is acted on when a later run of the same session settles cleanly", async (t) => {
	// The provider refuses the Notice's turn, but the session goes on: the Notice stays in the
	// conversation, so the next clean run has held it. That run settles it, and the next
	// session does not pull it again.
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const line = "2026-11-19 10:28 Run 50ae54e5 (factory-build) for Bead fac-15 ended merged.";
	const replyFail = path.join(machine.dir, "fail-replies");
	fs.writeFileSync(replyFail, "");
	const first = startPi(machine, { log: firstLog, replyFail }, t);

	try {
		await first.ready();
		writeNotice(machine, line);
		await waitForRequests(firstLog, 1);
		await first.idle();
		fs.rmSync(replyFail);
		await first.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(firstLog, 2);
		await first.idle();
	} finally {
		fs.rmSync(replyFail, { force: true });
		await first.stop();
	}

	const pending = "2026-11-19 10:29 Run 61bf65f6 (factory-build) for Bead fac-17 ended failed.";
	writeNotice(machine, pending);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();

		const [request] = await waitForRequests(nextLog, 1);
		assert.ok(conversation(request).includes(pending), "the next session delivers the pending Notice, so it is reading the file");
		assert.ok(!conversation(request).includes(line), "the Notice the earlier session held through a clean run is not sent again");
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, `no later read replays the settled Notice: ${JSON.stringify(readRequests(nextLog))}`);
	} finally {
		await next.stop();
	}
});

void test("a new session in the same process does not settle the earlier session's unsettled Notices", async (t) => {
	// /new starts a fresh conversation in the same process: a clean run there holds only what
	// this session delivered, so the earlier session's aborted Notice stays pending until this
	// session itself holds it.
	const machine = makeMachine();
	const line = "2026-11-19 10:25 Run 72c07607 (factory-build) for Bead fac-10 ended failed.";
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		writeNotice(machine, line);
		await waitForRequests(machine.log, 1);
		await pi.request({ type: "abort" });
		await pi.idle();
		fs.rmSync(machine.replyHold);
		// The new session starts with an empty file, so its first clean run holds no Notice.
		fs.writeFileSync(machine.noticeFile, "");
		await pi.request({ type: "new_session" });
		await pi.request({ type: "prompt", message: "what is next?" });
		await waitForRequests(machine.log, 2);
		await pi.idle();
		// The earlier Notice returns to the file: it is still pending, because the new
		// session's clean run never held it.
		writeNotice(machine, line);
		const [, , delivered] = await waitForRequests(machine.log, 3);
		assert.ok(conversation(delivered).includes(line), `the unsettled Notice still arrives in the new session: ${conversation(delivered)}`);
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await pi.stop();
	}
});
