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
 * keeps beside the file is its own to shape, so a test reads the status file only where what is
 * recorded is itself the promise: the batch bound, the reap, and delivered and acted on. The
 * platform's change notification is the edge that failed in fac-8xl, so one test breaks it on purpose, and the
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
// The pi fixture comes first, so its file-end stop of live sessions is registered before
// the scratch helper's file-end removal: sessions stop before their folders are removed.
import { isRecord, isString, sleep, startPi } from "./fixtures/notices-pi.ts";
import type { PiMachine } from "./fixtures/notices-pi.ts";
import { putStandInBd } from "./fixtures/copy-template.ts";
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

/** The times, in milliseconds, at which the prepare-failure stand-in was asked to prepare a
 * Notice's run and failed, oldest first, as that stand-in recorded them. */
const readAttempts = (log: string): Array<number> => {
	if (!fs.existsSync(log)) {return [];}

	return fs
		.readFileSync(log, "utf8")
		.split("\n")
		.filter(Boolean)
		.map(Number)
		.filter((at) => Number.isFinite(at));
};

/** Wait until the prepare-failure stand-in has recorded `count` failed tries, then return the
 * times it recorded. */
async function waitForAttempts(log: string, count: number, timeoutMs: number): Promise<Array<number>> {
	const start = Date.now();

	for (;;) {
		const attempts = readAttempts(log);

		if (attempts.length >= count) {return attempts;}

		if (Date.now() - start > timeoutMs) {
			throw new Error(`the prepare-failure stand-in recorded ${attempts.length} failed tries in ${log}, not ${count}`);
		}

		await sleep(20);
	}
}

/** Wait until the requests in `log` hold every one of `lines`, or `timeoutMs` passes, then
 * return what they held, for the caller to assert on. */
async function waitForLines(log: string, lines: ReadonlyArray<string>, timeoutMs: number): Promise<string> {
	const deadline = Date.now() + timeoutMs;

	for (;;) {
		const delivered = readRequests(log).map(conversation).join("\n");

		if (lines.every((line) => delivered.includes(line)) || Date.now() > deadline) {return delivered;}

		await sleep(20);
	}
}

/** How long a test waits before saying a Notice did not arrive: the file is read ten times a
 * second here (tests/fixtures/notices-pi.ts), so several reads pass in this window. */
const QUIET_MS = 500;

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

/** Every record in the status file, oldest first. A run's end shows here as Notices recorded
 * `acted on` before later ones are recorded `delivered`. */
const readStatusRecords = (statusFile: string): Array<{ id: string; status: string }> => {
	const records: Array<{ id: string; status: string }> = [];

	if (!fs.existsSync(statusFile)) {return records;}

	for (const line of fs.readFileSync(statusFile, "utf8").split("\n")) {
		if (!line.trim()) {continue;}

		const parsed: unknown = JSON.parse(line);

		if (!isRecord(parsed)) {continue;}

		const { id, status } = parsed;

		if (isString(id) && isString(status)) {records.push({ id, status });}
	}

	return records;
};

/** The last status the status file records for each id: the last record for an id wins. */
const readStatuses = (statusFile: string): Map<string, string> =>
	new Map(readStatusRecords(statusFile).map(({ id, status }) => [id, status]));

/** The test provider's record of one session's requests, in a folder of its own so a test
 * that runs two sessions can tell them apart. */
const logFile = (machine: Machine, name: string): string => path.join(machine.dir, `${name}.jsonl`);

void test("a report to a project below the priority floor waits in its Notice file and arrives at its next session, and only once", async (t) => {
	// bin/report-pm leaves a report to a project below the Mac's priority floor in its
	// Notice file instead of opening that Manager (fac-as77.22.2, fac-as77.179.6). The
	// line must reach the next session as a Notice even when that session is the pane's
	// first, like any other waiting line. This test drives both public seams:
	// report-pm with a stand-in herdr on PATH, then a real pi session with this extension.
	const machine = makeMachine();
	const project = path.join(machine.dir, "Projects", "calc");
	fs.mkdirSync(project, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", project]);
	execFileSync("git", ["-C", project, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", project, "config", "user.email", "factory-test@example.com"]);
	const stubBin = path.join(machine.dir, "bin");
	fs.mkdirSync(stubBin, { recursive: true });
	putStandInBd(stubBin);
	execFileSync(path.join(stubBin, "bd"), ["init", "--non-interactive", "--quiet"], { cwd: project });

	const created = spawnSync(
		path.join(stubBin, "bd"),
		["create", "--silent", "--type=epic", "--title=calc", "--labels=project-root", "-p=3"],
		{ cwd: project, encoding: "utf8" },
	);

	assert.equal(created.status, 0, `bd create: ${created.stderr || created.stdout}`);
	const profileDir = path.join(machine.home, ".config", "factory");
	fs.mkdirSync(profileDir, { recursive: true });
	fs.writeFileSync(path.join(profileDir, "profile"), "PRIORITY_FLOOR=P2\n");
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
	// delivers it like any other waiting line, and the kept report too.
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
	assert.match(kept.stdout, /the line is in pm-calc's Notice file, but nobody reads it yet:/);
	const herdrCalls = fs.existsSync(herdrLog) ? fs.readFileSync(herdrLog, "utf8").split("\n").filter(Boolean) : [];
	assert.deepEqual(herdrCalls, [], "report-pm opens no herdr space and starts no Manager");
	const waiting = fs.readFileSync(machine.noticeFile, "utf8").split("\n").filter(Boolean);
	assert.equal(waiting.length, 2, "the report waits in the Notice file itself, after the line already there");
	assert.equal(waiting[0], old);
	assert.ok(waiting[1].includes(report), "the waiting line is the report");
	assert.equal(fs.existsSync(path.join(path.dirname(machine.noticeFile), "pm-calc.held")), false, "no second file keeps the line");

	const firstLog = logFile(machine, "first");
	const first = startPi(machine, { log: firstLog }, t);

	try {
		await first.ready();
		const delivered = await waitForLines(firstLog, [old, report], 15_000);

		assert.ok(delivered.includes(report), `the next session is sent the waiting report: ${delivered}`);
		assert.ok(delivered.includes(old), `the Notice already in the file at the first take is delivered too: ${delivered}`);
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
		assert.equal(readRequests(nextLog).length, 1, "the waiting report is delivered once only, not again to the next session");
	} finally {
		await next.stop();
	}
});

void test("a line an earlier version left in a held file beside the Notice file reaches its next session once, also from a claim", async (t) => {
	// Nothing writes `<pane>.held` any more, but a Run finishes on the version it started
	// with, whose programs still write that file after this version is installed. The
	// session therefore still takes such lines into its Notice file on its reads for this
	// version (docs/adr/008-versions-side-by-side.md; fac-as77.179.6): a claim a crashed
	// session left holds the older line, so it reaches the conversation first.
	const machine = makeMachine();
	const dir = path.dirname(machine.noticeFile);
	fs.mkdirSync(dir, { recursive: true });
	const claimLine = "2026-11-18 09:00 An answer kept by the version before.";
	const heldLine = "2026-11-18 10:00 A report kept after this version was installed.";
	fs.writeFileSync(path.join(dir, "pm-calc.held.424242"), `${claimLine}\n`);
	fs.writeFileSync(path.join(dir, "pm-calc.held"), `${heldLine}\n`);
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const delivered = await waitForLines(machine.log, [claimLine, heldLine], 15_000);

		assert.ok(delivered.includes(claimLine), `the claimed line reaches the session: ${delivered}`);
		assert.ok(delivered.includes(heldLine), `the held line reaches the session: ${delivered}`);
		await pi.idle();
		await sleep(QUIET_MS);

		assert.deepEqual(
			fs.readFileSync(machine.noticeFile, "utf8").split("\n").filter(Boolean),
			[claimLine, heldLine],
			"the lines stand in the Notice file, the claim's first",
		);
		assert.equal(fs.existsSync(path.join(dir, "pm-calc.held")), false, "the held file is taken up");
		assert.equal(fs.existsSync(path.join(dir, "pm-calc.held.424242")), false, "the claim is taken up");
		const statuses = readStatuses(statusFileOf(machine));
		assert.equal(statuses.get(idOf(claimLine)), "acted on", "the claimed line is recorded acted on");
		assert.equal(statuses.get(idOf(heldLine)), "acted on", "the held line is recorded acted on");
	} finally {
		await pi.stop();
	}

	const nextLog = logFile(machine, "next-held");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();
		await sleep(QUIET_MS * 2);
		assert.equal(readRequests(nextLog).length, 0, "neither line is delivered again to the next session");
	} finally {
		await next.stop();
	}
});

void test("lines a Run started before the rename left in the eo Notice file reach the renamed agent's session, acted-on ones do not, and neither reaches the next session again", async (t) => {
	// A Run finishes on the version it started with (ADR 008): its last node still writes
	// the pane it started from by the eo label, after this install renamed that pane to em.
	// The renamed agent's session therefore takes the eo file beside its own on its reads,
	// moving only the lines no session acted on (by the eo file's own status) into its file,
	// as for a kept `.held` file above. This drives that seam: a real pi session with this
	// extension, its Notice file the em one, the old lines beside it.
	const base = makeMachine();
	const dir = path.dirname(base.noticeFile);
	const machine: Machine = { ...base, noticeFile: path.join(dir, "em-calc-calc-1.md") };
	fs.mkdirSync(dir, { recursive: true });
	const acted = "2026-11-18 09:00 A Run ended before the rename, already acted on.";
	const unread = "2026-11-18 10:00 A Run started before the rename ended after it.";
	fs.writeFileSync(path.join(dir, "eo-calc-calc-1.md"), `${acted}\n${unread}\n`);
	fs.writeFileSync(path.join(dir, "eo-calc-calc-1.status"), `${JSON.stringify({ id: idOf(acted), status: "acted on", at: Date.now() })}\n`);

	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const delivered = await waitForLines(machine.log, [unread], 15_000);

		assert.ok(delivered.includes(unread), `the unread old-label line reaches the renamed session: ${delivered}`);
		await pi.idle();
		await sleep(QUIET_MS);
		assert.ok(!readRequests(machine.log).map(conversation).join("\n").includes(acted), "the acted-on old-label line is not delivered again");
		assert.equal(fs.existsSync(path.join(dir, "eo-calc-calc-1.md")), false, "the old file is taken up");
		assert.deepEqual(fs.readFileSync(machine.noticeFile, "utf8").split("\n").filter(Boolean), [unread], "only the waiting line stands in the renamed agent's file");

		// And while that session stands, another old Run writes the old file again.
		const later = "2026-11-18 11:00 Another ending from a Run started before the rename.";
		fs.writeFileSync(path.join(dir, "eo-calc-calc-1.md"), `${later}\n`);
		const deliveredLater = await waitForLines(machine.log, [later], 15_000);

		assert.ok(deliveredLater.includes(later), `the later old-label line reaches the standing renamed session: ${deliveredLater}`);
		await pi.idle();
	} finally {
		await pi.stop();
	}

	const nextLog = logFile(machine, "next-legacy");
	const next = startPi(machine, { log: nextLog }, t);

	try {
		await next.ready();
		await sleep(QUIET_MS * 2);
		assert.equal(readRequests(nextLog).length, 0, "neither old-label line is delivered again to the next session");
	} finally {
		await next.stop();
	}
});

void test("a Notice arrives even when the platform tells the session nothing changed", async (t) => {
	// The watcher pi-notices used went silent in one pane with nothing to show it, and three
	// Notices never arrived (fac-8xl). The line below is written while the platform's change
	// notification is broken, so only a reader that looks at the file itself can find it.
	const machine = makeMachine();
	// It is also the one test at the shipped pace, a read a second.
	const pi = startPi(machine, { deadChangeNotification: true, shippedPace: true }, t);

	try {
		await pi.ready();
		const line = "2026-11-19 10:00 Run 50ae54e5 (factory-build) for Bead fac-1 waits for the Human's taste-and-fit check.";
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

/** Leaves a line as an agent does, with the real bin/tell-pm, and returns it as it stands in the Notice file. */
const tellNow = (machine: Machine, words: string): string => {
	const told = spawnSync(path.join(import.meta.dirname, "..", "bin", "tell-pm"), ["--now", "pm-calc", words], {
		cwd: machine.dir,
		encoding: "utf8",
		env: { ...process.env, HOME: machine.home },
	});

	assert.equal(told.status, 0, told.stderr);

	return fs.readFileSync(machine.noticeFile, "utf8").trim().split("\n").at(-1) ?? "";
};

/** Leaves a line with bin/tell-pm under the options given (none for an ordinary line), as an agent does, and returns it as it stands in the Notice file. */
const tellWith = (machine: Machine, words: string, options: Array<string>): string => {
	const told = spawnSync(path.join(import.meta.dirname, "..", "bin", "tell-pm"), [...options, "pm-calc", words], {
		cwd: machine.dir,
		encoding: "utf8",
		env: { ...process.env, HOME: machine.home },
	});

	assert.equal(told.status, 0, told.stderr);

	return fs.readFileSync(machine.noticeFile, "utf8").trim().split("\n").at(-1) ?? "";
};

/** A reply plan whose first answer runs a command that stays under way until `release`, and what the model then reads of it. */
const longCommand = (machine: Machine) => {
	const replyScript = path.join(machine.dir, "replies.json");
	const runs = path.join(machine.dir, "command-runs");
	fs.writeFileSync(replyScript, JSON.stringify([{ bash: `touch '${runs}'; while [ -e '${runs}' ]; do sleep 0.05; done; echo the command ended by itself` }]));

	return {
		replyScript,
		underWay: async (): Promise<void> => {
			const deadline = Date.now() + 15_000;

			while (!fs.existsSync(runs)) {
				assert.ok(Date.now() < deadline, "the command never started");
				await sleep(20);
			}
		},
		release: (): void => {fs.rmSync(runs);},
	};
};

const timesIn = (request: Request | undefined, line: string): number => (request ? conversation(request).split(line).length - 1 : 0);

void test("a line left with tell-pm --later to an idle Manager starts no turn and stands in its Notice file", async (t) => {
	const machine = makeMachine();
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const line = tellWith(machine, "The landing in calc is done.", ["--later"]);
		assert.ok(line.includes("[later] The landing in calc is done."), `the line stands in the Notice file as a later line: ${line}`);
		await sleep(QUIET_MS * 2);
		assert.equal(readRequests(machine.log).length, 0, "the idle Manager was given no turn by the later line");
	} finally {
		await pi.stop();
	}
});

void test("the next ordinary line brings an earlier --later line in the same turn, in the order they were sent", async (t) => {
	const machine = makeMachine();
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const later = tellWith(machine, "The landing in calc is done.", ["--later"]);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 0, "nothing has woken the Manager yet");
		const ordinary = tellWith(machine, "Run 61bf65f6 ended merged and asks for a decision.", []);
		await waitForLines(machine.log, [later, ordinary], 15_000);
		const requests = readRequests(machine.log);
		const at = requests.findIndex((request) => conversation(request).includes(ordinary));
		assert.ok(at >= 0, "the ordinary line arrived");
		const request = requests[at];
		assert.deepEqual([timesIn(request, later), timesIn(request, ordinary)], [1, 1], `the turn holding the ordinary line holds the earlier later line too: ${conversation(request)}`);
		assert.ok(conversation(request).indexOf(later) < conversation(request).indexOf(ordinary), "the earlier line stands first");
		await pi.idle();
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, at + 1, "the later line started no turn of its own afterwards");
	} finally {
		await pi.stop();
	}
});

void test("a session opened while only --later lines wait in the Notice file starts no turn", async (t) => {
	const machine = makeMachine();
	const line = "2026-12-30 09:00 [later] The landing elsewhere is done.";
	writeNotice(machine, line);
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await sleep(QUIET_MS * 2);
		assert.equal(readRequests(machine.log).length, 0, "opening the pane without a message gave the later lines no turn");
		assert.deepEqual(fs.readFileSync(machine.noticeFile, "utf8").trim().split("\n"), [line], "the later line still stands in the file");
	} finally {
		await pi.stop();
	}
});

void test("a --later line already waiting joins the turn the person's prompt starts", async (t) => {
	const machine = makeMachine();
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const later = tellWith(machine, "The landing in calc is done.", ["--later"]);
		await sleep(QUIET_MS);
		await pi.request({ type: "prompt", message: "what should I do next?" });
		const [request] = await waitForRequests(machine.log, 1);
		assert.equal(timesIn(request, later), 1, `the prompt's turn holds the waiting line: ${conversation(request)}`);
		assert.ok(conversation(request).includes("what should I do next?"), "and the person's prompt");
		await pi.idle();
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the later line started no second turn");
	} finally {
		await pi.stop();
	}
});

void test("an ordinary line sent to a busy Manager brings an earlier --later line in the same turn, in order", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "run the long command" });
		await command.underWay();
		const later = tellWith(machine, "Later one: the landing in calc is done.", ["--later"]);
		await sleep(QUIET_MS);
		const ordinary = tellWith(machine, "Ordinary one: Run 61bf65f6 ended merged.", []);
		command.release();
		await waitForLines(machine.log, [later, ordinary], 15_000);
		await pi.idle();
		const requests = readRequests(machine.log);
		const withOrdinary = requests.find((request) => conversation(request).includes(ordinary));
		assert.ok(withOrdinary !== undefined, `the ordinary line arrived: ${requests.map(conversation).join("\n")}`);
		assert.equal(timesIn(withOrdinary, later), 1, "the same turn holds the earlier later line");
		assert.ok(conversation(withOrdinary).indexOf(later) < conversation(withOrdinary).indexOf(ordinary), "in the order they were sent");
		assert.equal(timesIn(withOrdinary, ordinary), 1, "each line stands once in that request");
	} finally {
		await pi.stop();
	}
});

void test("a --now line sent to a busy Manager brings an earlier --later line into the running turn, in order", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "run the long command" });
		await command.underWay();
		const later = tellWith(machine, "Later one: the landing in calc is done.", ["--later"]);
		await sleep(QUIET_MS);
		const nowLine = tellNow(machine, "Stop: the person changed his mind.");
		command.release();
		const [, next] = await waitForRequests(machine.log, 2);
		assert.deepEqual([timesIn(next, later), timesIn(next, nowLine)], [1, 1], `the running turn's next request holds both: ${conversation(next)}`);
		assert.ok(conversation(next).indexOf(later) < conversation(next).indexOf(nowLine), "in the order they were sent");
		await pi.idle();
		await sleep(QUIET_MS);
		assert.equal(timesIn(readRequests(machine.log).at(-1), later), 1, "the later line arrived once, in that turn");
	} finally {
		await pi.stop();
	}
});

for (const [starter, begin] of [
	["an ordinary Notice", async (machine: Machine) => {writeNotice(machine, "2026-12-30 09:00 Run aaaaa020 ended merged.");}],
	["a --now Notice", async (machine: Machine) => {tellNow(machine, "Run aaaaa020 ended merged.");}],
] as const) {
	void test(`a --now line sent while a turn started by ${starter} is running brings an earlier --later line into that turn, in order`, async (t) => {
		const machine = makeMachine();
		const command = longCommand(machine);
		const pi = startPi(machine, { replyScript: command.replyScript }, t);

		try {
			await pi.ready();
			await begin(machine);
			await command.underWay();
			const later = tellWith(machine, "Later one: the landing in calc is done.", ["--later"]);
			await sleep(QUIET_MS);
			const nowLine = tellNow(machine, "Stop: the person changed his mind.");
			command.release();
			const [, next] = await waitForRequests(machine.log, 2);
			assert.deepEqual([timesIn(next, later), timesIn(next, nowLine)], [1, 1], `the running turn's next request holds both: ${conversation(next)}`);
			assert.ok(conversation(next).indexOf(later) < conversation(next).indexOf(nowLine), "in the order they were sent");
			await pi.idle();
			await sleep(QUIET_MS);
			assert.equal(timesIn(readRequests(machine.log).at(-1), later), 1, "the later line arrived once, in that turn");
		} finally {
			await pi.stop();
		}
	});
}

void test("a session opened with an ordinary line, a --later line and another ordinary line waiting reads them in file order", async (t) => {
	const machine = makeMachine();
	const first = "2026-12-30 09:00 First ordinary line.";
	const second = "2026-12-30 09:01 [later] Second later line.";
	const third = "2026-12-30 09:02 Third ordinary line.";

	for (const line of [first, second, third]) {writeNotice(machine, line);}

	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await waitForLines(machine.log, [first, second, third], 15_000);
		await pi.idle();
		const joined = readRequests(machine.log).map(conversation).join("\n");
		const places = [first, second, third].map((line) => joined.indexOf(line));
		assert.ok(places.every((place) => place >= 0), `every line arrived: ${joined}`);
		assert.deepEqual(places, [...places].sort((a, b) => a - b), "each line first stands in the order sent");
		const withThird = readRequests(machine.log).find((request) => conversation(request).includes(third));
		assert.ok(withThird !== undefined && conversation(withThird).indexOf(first) < conversation(withThird).indexOf(second) && conversation(withThird).indexOf(second) < conversation(withThird).indexOf(third), "the turn holding the last line holds all three in order");
	} finally {
		await pi.stop();
	}
});

void test("a line left with tell-pm --now while a tool call is under way stands in that turn's next model request", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);
	await pi.ready();
	await pi.request({ type: "prompt", message: "run the long command" });
	await command.underWay();

	// The command ends the moment the line is written, so nothing but the end of the call can bring it in time.
	const line = tellNow(machine, "Stop: the person changed his mind.");
	command.release();
	const [, next] = await waitForRequests(machine.log, 2);
	assert.equal(timesIn(next, line), 1, `the next request holds the line: ${conversation(next)}`);
	assert.match(conversation(next), /the command ended by itself/, "the command already running was not stopped");
	await pi.idle();
	await sleep(QUIET_MS);
	assert.equal(readRequests(machine.log).length, 2, "the line started no turn of its own as well");
});

void test("every --now line left during one tool call stands in the next model request, in order, whatever the person typed before", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);
	await pi.ready();
	await pi.request({ type: "prompt", message: "run the long command" });
	await command.underWay();
	await pi.request({ type: "steer", message: "typed by the person" });
	const first = tellNow(machine, "First stop.");
	await sleep(QUIET_MS);
	const second = tellNow(machine, "Second stop.");
	command.release();
	const [, next] = await waitForRequests(machine.log, 2);
	assert.deepEqual([timesIn(next, first), timesIn(next, second)], [1, 1], conversation(next));
	assert.ok(conversation(next).indexOf(first) < conversation(next).indexOf(second), "in the order they were left");
	await pi.idle();
	await sleep(QUIET_MS);
	const last = readRequests(machine.log).at(-1);
	assert.deepEqual([timesIn(last, first), timesIn(last, second)], [1, 1], "each arrived once");
});

void test("a --now line left while the model gives its last answer is answered in the same run", async (t) => {
	const machine = makeMachine();
	const pi = startPi(machine, {}, t);
	await pi.ready();
	fs.writeFileSync(machine.replyHold, "");
	await pi.request({ type: "prompt", message: "what is running?" });
	await waitForRequests(machine.log, 1);
	const line = tellNow(machine, "Stop.");
	fs.rmSync(machine.replyHold);
	const [, next] = await waitForRequests(machine.log, 2);
	assert.equal(timesIn(next, line), 1, conversation(next));
	await pi.idle();
	assert.equal(readRequests(machine.log).length, 2, "and once");
});

for (const [starter, begin] of [
	["the person", async (pi: ReturnType<typeof startPi>) => {await pi.request({ type: "prompt", message: "run the long command" });}],
	["a Notice, whose batch is still open", async (_pi: ReturnType<typeof startPi>, machine: Machine) => {writeNotice(machine, "2026-12-27 09:00 Run aaaaa020 ended merged.");}],
] as const) {
	void test(`a --now line passes an ordinary Notice waiting behind a turn started by ${starter}`, async (t) => {
		const machine = makeMachine();
		const command = longCommand(machine);
		const pi = startPi(machine, { replyScript: command.replyScript }, t);
		await pi.ready();
		await begin(pi, machine);
		await command.underWay();

		const ordinary = "2026-12-27 09:01 Run bbbbb021 ended merged.";
		writeNotice(machine, ordinary);
		await sleep(QUIET_MS);
		const line = tellNow(machine, "Wait for the other Epic.");
		command.release();

		const [, next] = await waitForRequests(machine.log, 2);
		assert.deepEqual([timesIn(next, line), timesIn(next, ordinary)], [1, 0], `only the --now line joins the running turn: ${conversation(next)}`);
		await waitForLines(machine.log, [ordinary], 15_000);
		await pi.idle();
		await sleep(QUIET_MS);
		const last = readRequests(machine.log).at(-1);
		assert.deepEqual([timesIn(last, line), timesIn(last, ordinary)], [1, 1], "each arrived once");
	});
}

void test("with both waiting for an idle Manager the --now lines stand first in the conversation, all in its first request", async (t) => {
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") }, t);
	await first.ready();
	await first.stop();

	const ordinary = "2026-12-27 09:01 Run bbbbb021 ended merged.";
	writeNotice(machine, ordinary);
	const lines = ["Wait.", "Stop.", "Change course."].map((words) => tellNow(machine, words));
	const pi = startPi(machine, {}, t);
	await pi.ready();
	const [opening] = await waitForRequests(machine.log, 1);
	assert.deepEqual(lines.map((line) => timesIn(opening, line)), [1, 1, 1], `the first request holds them all: ${conversation(opening)}`);
	await waitForLines(machine.log, [ordinary], 15_000);
	await pi.idle();
	await sleep(QUIET_MS);
	const last = readRequests(machine.log).at(-1);
	assert.ok(last !== undefined);
	const all = [...lines, ordinary];
	assert.deepEqual(all.map((line) => timesIn(last, line)), [1, 1, 1, 1], "each arrived once");
	const places = all.map((line) => conversation(last).indexOf(line));
	assert.deepEqual(places, places.toSorted((a, z) => a - z), "the --now lines came first, in the order they were left");
});

void test("a --now Notice is delivered as it enters the running turn, and acted on when that run ends well", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);
	await pi.ready();
	await pi.request({ type: "prompt", message: "run the long command" });
	await command.underWay();
	fs.writeFileSync(machine.replyHold, "");
	const line = tellNow(machine, "Stop.");
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), undefined, "nothing is recorded while the command still runs");
	command.release();
	await waitForRequests(machine.log, 2);
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "delivered");
	fs.rmSync(machine.replyHold);
	await pi.idle();
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "acted on");
});

void test("a --now Notice whose run was aborted after it entered reaches the next session again", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const first = startPi(machine, { log: logFile(machine, "first"), replyScript: command.replyScript }, t);
	await first.ready();
	await first.request({ type: "prompt", message: "run the long command" });
	await command.underWay();
	fs.writeFileSync(machine.replyHold, "");
	const line = tellNow(machine, "Stop.");
	command.release();
	const [, entered] = await waitForRequests(logFile(machine, "first"), 2);
	assert.equal(timesIn(entered, line), 1, "the line entered the run");
	await first.request({ type: "abort" });
	await first.idle();
	await first.stop();
	fs.rmSync(machine.replyHold);
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "delivered");

	const next = startPi(machine, { log: logFile(machine, "next") }, t);
	await next.ready();
	const [again] = await waitForRequests(logFile(machine, "next"), 1);
	assert.equal(timesIn(again, line), 1, `the next session is sent the line: ${conversation(again)}`);
});

void test("a --now Notice left before pi's queue was cleared still reaches the same session, once", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);
	await pi.ready();
	await pi.request({ type: "prompt", message: "run the long command" });
	await command.underWay();
	const line = tellNow(machine, "Stop.");
	await sleep(QUIET_MS);
	await pi.request({ type: "clear_queue" });
	command.release();
	await waitForLines(machine.log, [line], 15_000);
	await pi.idle();
	await sleep(QUIET_MS);
	assert.equal(timesIn(readRequests(machine.log).at(-1), line), 1, "the line arrived, and once");
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "acted on");
});

void test("a Notice whose run outlasts the retry window is not taken for handled while that run goes on", async (t) => {
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { noticesTtlMs: 1000, replyScript: command.replyScript }, t);
	await pi.ready();
	const line = "2026-12-27 09:00 Run aaaaa020 ended merged.";
	writeNotice(machine, line);
	await command.underWay();
	await sleep(QUIET_MS);
	fs.writeFileSync(machine.replyHold, "");
	command.release();
	await waitForRequests(machine.log, 2);
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "delivered");
	fs.rmSync(machine.replyHold);
	await pi.idle();
});

void test("a --now Notice dropped by Escape during a command starts a turn of its own afterwards", async (t) => {
	// Escape clears pi's queues and then aborts, as these two requests do.
	const machine = makeMachine();
	const command = longCommand(machine);
	const pi = startPi(machine, { replyScript: command.replyScript }, t);
	await pi.ready();
	await pi.request({ type: "prompt", message: "run the long command" });
	await command.underWay();
	const line = tellNow(machine, "Stop.");
	await sleep(QUIET_MS);
	await pi.request({ type: "clear_queue" });
	await pi.request({ type: "abort" });
	await waitForLines(machine.log, [line], 15_000);
	await pi.idle();
	assert.equal(timesIn(readRequests(machine.log).at(-1), line), 1);
	assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "acted on");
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

	fs.cpSync(path.join(repoRoot, "bin", "factory_core"), path.join(factory, "bin", "factory_core"), { recursive: true });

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

void test("a Manager's first session is delivered the Notices already in its file, oldest first, and records them acted on", async (t) => {
	// A Manager that has never run may already have lines waiting for it: a build's ending, or
	// an answer from the person. With no status file beside them they are pending like any
	// other waiting lines, so the first session delivers them in file order rather than
	// recording them acted on unseen (fac-as77.179.3).
	const machine = makeMachine();

	const lines = [
		"2026-11-18 09:00 Run 50ae54e5 (factory-build) for Bead fac-12 ended merged.",
		"2026-11-18 10:00 Run 61bf65f6 (factory-build) for Bead fac-13 ended failed.",
	];

	for (const line of lines) {writeNotice(machine, line);}

	assert.equal(fs.existsSync(statusFileOf(machine)), false, "no status file stands beside the lines before the first session");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await waitForLines(machine.log, lines, 15_000);
		await pi.idle();
		await sleep(QUIET_MS);

		const requests = readRequests(machine.log);
		const last = requests.at(-1);

		assert.ok(last !== undefined, "the first session was sent the waiting lines");
		assert.deepEqual(lines.map((line) => timesIn(last, line)), [1, 1], `each line reached the conversation once: ${conversation(last)}`);
		const positions = lines.map((line) => conversation(last).indexOf(line));

		assert.deepEqual(positions, positions.toSorted((a, b) => a - b), "the lines stand in the conversation in file order");
		const statuses = readStatuses(statusFileOf(machine));

		for (const line of lines) {assert.equal(statuses.get(idOf(line)), "acted on", `the line is recorded acted on once its run ends well: ${line}`);}
	} finally {
		await pi.stop();
	}
});

/** Five Notices that wait in the file before a session starts. */
const BACKLOG = [
	"2026-11-19 10:00 Run 11111111 (factory-build) for Bead fac-20 ended merged.",
	"2026-11-19 10:01 Run 22222222 (factory-build) for Bead fac-21 ended merged.",
	"2026-11-19 10:02 Run 33333333 (factory-build) for Bead fac-22 ended merged.",
	"2026-11-19 10:03 Run 44444444 (factory-build) for Bead fac-23 ended merged.",
	"2026-11-19 10:04 Run 55555555 (factory-build) for Bead fac-24 ended merged.",
];

/** Leaves BACKLOG in the file, starts a session on it, and asserts that its first run gets the
 * oldest three and later runs the rest, each Notice once and all of them acted on. */
async function assertBacklogIsPaced(machine: Machine, log: string, t: Parameters<typeof startPi>[2]): Promise<void> {
	for (const line of BACKLOG) {writeNotice(machine, line);}

	// The reply is held, so the first batch's run never settles while later reads happen.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, { log }, t);

	try {
		await pi.ready();
		await waitForRequests(log, 1);
		// Several reads pass while the first batch's run is still open.
		await sleep(QUIET_MS);
		assert.equal(readRequests(log).length, 1, "no new turn starts while the first batch's run is still open");

		// The rest of the batch waits in pi's follow-up queue behind that turn: pi has not
		// pulled them into the conversation, so they stay pending with no record until
		// their turns start, and lines past the batch likewise (fac-as77.139.6).
		assert.deepEqual(
			readStatusRecords(statusFileOf(machine)),
			[{ id: idOf(BACKLOG[0]), status: "delivered" }],
			"only the oldest Notice, which pi pulled into the running turn, has a record",
		);

		// Once the run settles the rest arrives in a later batch: paced, not dropped.
		fs.rmSync(machine.replyHold);
		await waitForRequests(log, 5);
		await pi.idle();
		await sleep(QUIET_MS);

		const last = readRequests(log).at(-1);
		assert.deepEqual(BACKLOG.map((line) => timesIn(last, line)), [1, 1, 1, 1, 1], "each Notice arrived once");
		const statuses = readStatuses(statusFileOf(machine));
		assert.deepEqual(BACKLOG.map((line) => statuses.get(idOf(line))), BACKLOG.map(() => "acted on"));

		// Only the order of the records shows the size of the first batch: a batch of any size
		// ends with every Notice acted on.
		const records = readStatusRecords(statusFileOf(machine));
		const firstRun = records.slice(0, records.findIndex(({ status }) => status === "acted on"));
		assert.deepEqual(firstRun.map(({ id }) => id), BACKLOG.slice(0, 3).map(idOf), "the first run is delivered the oldest three, in order");
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await pi.stop();
	}
}

void test("a Manager's first session is delivered at most three of five waiting Notices in its first run, and the rest in later runs", async (t) => {
	// A new Manager must not wake to five turns at once (fac-as77.179.3).
	const machine = makeMachine();
	await assertBacklogIsPaced(machine, machine.log, t);
});

void test("a first session with no Notice file still makes the status file at its start", async (t) => {
	// Programs that open a Manager wait for the status file beside its Notice file, written
	// after the start, as the sign its session has taken the pane: the file is made at the
	// session's start even when no Notice waits to be recorded in it (fac-as77.179.3).
	const machine = makeMachine();
	const statusFile = statusFileOf(machine);

	assert.equal(fs.existsSync(machine.noticeFile), false, "no Notice file stands before the first session");
	assert.equal(fs.existsSync(statusFile), false, "no status file stands before the first session");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		const start = Date.now();
		let made = fs.existsSync(statusFile);

		while (!made && Date.now() - start <= 5000) {
			await sleep(50);
			made = fs.existsSync(statusFile);
		}

		assert.equal(made, true, "the first session made the status file at its start");
	} finally {
		await pi.stop();
	}
});

void test("a Notice written while no session was open is delivered when the session starts", async (t) => {
	// The Project Manager's pane can be closed when a Run ends, and the Notice is the Run's
	// ending: the session pulls what is still pending on its way up rather than leaving the
	// Run to the status check.
	const machine = makeMachine();
	// A session has run in this pane before and gone: the Notice below is left after it closed.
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
	// A pane closed with five Notices pending must not wake to five turns at once: the backlog
	// paces itself one batch per run instead of filling the queue in the first seconds (fac-1qi).
	const machine = makeMachine();
	const first = startPi(machine, { log: logFile(machine, "first") }, t);
	await first.ready();
	await first.stop();
	await assertBacklogIsPaced(machine, logFile(machine, "next"), t);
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
	await sleep(300);

	const fresh = "2026-11-19 10:20 Run 61bf65f6 (factory-build) for Bead fac-26 ended failed.";
	writeNotice(machine, fresh);
	const nextLog = logFile(machine, "next");
	const next = startPi(machine, { log: nextLog, noticesTtlMs: 200 }, t);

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
		// The pane is taken by the holder's first read.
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

void test("a new Notice appended after a Notice turn is aborted is delivered to the idle session, with no prompt and no restart", async (t) => {
	// The Human ends the Notice's turn and the session goes on idle: nothing but the next
	// Notice line in the file may wake it (fac-as77.139.6, criteria 1).
	const machine = makeMachine();
	const aborted = "2026-12-23 09:00 Run aaaaa001 (factory-build) for Bead fac-20 ended failed.";
	const fresh = "2026-12-23 09:05 Run bbbbb002 (factory-build) for Bead fac-21 ended merged.";
	// The reply is held, so the first Notice's turn is still running when it is aborted.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		writeNotice(machine, aborted);
		await waitForRequests(machine.log, 1);
		await pi.request({ type: "abort" });
		await pi.idle();
		fs.rmSync(machine.replyHold);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the aborted turn left the session idle, holding no new turn of its own");

		writeNotice(machine, fresh);
		const [, after] = await waitForRequests(machine.log, 2);

		assert.ok(conversation(after).includes(fresh), `the new Notice reaches the idle session with no prompt: ${conversation(after)}`);
		await pi.idle();
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await pi.stop();
	}
});

void test("a Notice queued behind a busy turn is delivered again when Escape's queue clearing drops it and the turn is aborted", async (t) => {
	// A Notice sent while the Manager is busy waits in pi's follow-up queue. Pressing Escape
	// in pi's interactive mode clears that queue and aborts the turn, so the queued Notice
	// never reaches the conversation: the session must deliver it again rather than record
	// it acted on (fac-as77.139.6, criteria 3). The RPC clear_queue command is the same
	// clearing Escape performs.
	const machine = makeMachine();
	const line = "2026-12-23 10:00 Run ccccc003 (factory-build) for Bead fac-22 ended merged.";
	// The reply is held, so the person's turn stays running while the Notice queues behind it.
	fs.writeFileSync(machine.replyHold, "");
	const pi = startPi(machine, {}, t);

	try {
		await pi.ready();
		await pi.request({ type: "prompt", message: "what is running?" });
		await waitForRequests(machine.log, 1);

		writeNotice(machine, line);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 1, "the queued Notice is not sent to the turn already running");

		await pi.request({ type: "clear_queue" });
		await pi.request({ type: "abort" });
		await pi.idle();

		// The reply hold stays in place, so the redelivery's request is recorded and held
		// open: a run has hold of the Notice, but it has not settled cleanly yet.
		const [, after] = await waitForRequests(machine.log, 2);

		assert.ok(conversation(after).includes(line), `the dropped Notice is delivered again in the same session, with no prompt: ${conversation(after)}`);
		assert.notEqual(
			readStatuses(statusFileOf(machine)).get(idOf(line)),
			"acted on",
			"the Notice is not recorded as acted on before a run has held it cleanly",
		);

		fs.rmSync(machine.replyHold);
		await pi.idle();
		assert.equal(readStatuses(statusFileOf(machine)).get(idOf(line)), "acted on", "once a clean run has held it, the Notice is acted on");
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await pi.stop();
	}
});

void test("a Notice whose send fails after the call returned does not stop later Notices, and is delivered once sending works", async (t) => {
	// pi.sendMessage reports a failure that happens after it returns as an extension error, not
	// to the caller: with run preparation failing, starting the Notice's run fails that way, no
	// run starts and none settles, and the failed batch must not wedge the session against every
	// later Notice. The prepare-failure stand-in holds pi there while its file stands and ends
	// it when the file goes, as choosing a working model again would (fac-as77.139.6, criteria 2).
	const machine = makeMachine();
	const failureFile = path.join(machine.dir, "prepare-failure");
	const failed = "2026-12-23 11:00 Run ddddd004 (factory-build) for Bead fac-23 ended merged.";
	const later = "2026-12-23 11:05 Run eeeee005 (factory-build) for Bead fac-24 ended merged.";
	fs.writeFileSync(failureFile, "");
	const pi = startPi(machine, { prepareFailure: failureFile }, t);

	try {
		await pi.ready();
		writeNotice(machine, failed);
		await sleep(QUIET_MS);
		writeNotice(machine, later);
		await sleep(QUIET_MS);
		assert.equal(readRequests(machine.log).length, 0, "while run preparation fails, no send starts a run");

		fs.rmSync(failureFile);

		const delivered = await waitForLines(machine.log, [failed, later], 15_000);

		assert.ok(delivered.includes(failed), `the Notice whose send failed is delivered once sending works: ${delivered}`);
		assert.ok(delivered.includes(later), `a later Notice is not stopped by the failed send: ${delivered}`);
		await pi.idle();
	} finally {
		fs.rmSync(failureFile, { force: true });
		await pi.stop();
	}
});


void test("a Notice whose send keeps failing past its retry window stays pending and is delivered once sending works", async (t) => {
	// A Notice pi never took into the conversation has no delivered record for the retry
	// window to reap into acted on: with a window of a fifth of a second, its send failing for
	// longer must leave it pending, or it is lost instead of arriving once sending works again.
	// The prepare-failure stand-in holds pi's run preparation failing while its file stands
	// (fac-as77.139.6).
	const machine = makeMachine();
	const failureFile = path.join(machine.dir, "prepare-failure");
	const attemptsLog = path.join(machine.dir, "prepare-attempts.txt");
	const line = "2026-12-23 11:10 Run fffff006 (factory-build) for Bead fac-28 ended merged.";
	fs.writeFileSync(failureFile, "");
	const pi = startPi(machine, { noticesTtlMs: 200, prepareFailure: failureFile, prepareFailureLog: attemptsLog }, t);

	try {
		await pi.ready();
		writeNotice(machine, line);
		// Three waits of at least two reads lie between four failed tries, well past the window.
		await waitForAttempts(attemptsLog, 4, 15_000);
		assert.equal(
			readStatuses(statusFileOf(machine)).get(idOf(line)),
			undefined,
			"the Notice no run ever held stays pending, with no record",
		);

		fs.rmSync(failureFile);
		const [delivered] = await waitForRequests(machine.log, 1);

		assert.ok(conversation(delivered).includes(line), `the Notice is delivered once sending works: ${conversation(delivered)}`);
		await pi.idle();
	} finally {
		fs.rmSync(failureFile, { force: true });
		await pi.stop();
	}
});

void test("a session resumed on its own conversation takes a carry-on Notice, settles cleanly, and then a new Notice reaches it idle", async (t) => {
	// A Manager restarted on its own conversation is told by Notice to carry on: that Notice
	// arrives, a clean run settles it, and a later Notice still wakes the idle resumed
	// session with no prompt and no further restart (fac-as77.139.6, criteria 6).
	const machine = makeMachine();
	const firstLog = logFile(machine, "first");
	const carryOn = "2026-12-23 12:00 Run fffff006 (factory-build) for Bead fac-25 ended failed.";
	const fresh = "2026-12-23 12:05 Run aaaaa007 (factory-build) for Bead fac-26 ended merged.";
	// The reply is held, so the first session is stopped inside the aborted Notice's turn:
	// the Notice is delivered, not acted on, when the resumed session starts.
	fs.writeFileSync(machine.replyHold, "");
	const first = startPi(machine, { log: firstLog }, t);
	await first.ready();
	writeNotice(machine, carryOn);
	await waitForRequests(firstLog, 1);
	await first.request({ type: "abort" });
	await first.idle();
	fs.rmSync(machine.replyHold);
	const stateResponse = await first.request({ type: "get_state" });
	const stateData: unknown = stateResponse.data;
	assert.ok(isRecord(stateData), "pi reported the first session's state");
	const sessionPath: unknown = stateData.sessionFile;
	assert.ok(isString(sessionPath), "pi reported the first session's file");
	await first.stop();

	const nextLog = logFile(machine, "next");
	const resumed = startPi(machine, { log: nextLog, sessionPath }, t);

	try {
		await resumed.ready();
		const [carried] = await waitForRequests(nextLog, 1);

		assert.ok(conversation(carried).includes(carryOn), `the resumed session is sent the carry-on Notice: ${conversation(carried)}`);
		await resumed.idle();
		await sleep(QUIET_MS);
		assert.equal(readRequests(nextLog).length, 1, "the resumed session settled the carry-on Notice and went idle");

		writeNotice(machine, fresh);
		const [, after] = await waitForRequests(nextLog, 2);

		assert.ok(conversation(after).includes(fresh), `a new Notice reaches the idle resumed session with no prompt: ${conversation(after)}`);
		await resumed.idle();
	} finally {
		fs.rmSync(machine.replyHold, { force: true });
		await resumed.stop();
	}
});

void test("three Notices waiting through a failing send each reach the conversation once, in order, after sending works", async (t) => {
	// Three Notices are already waiting when run preparation starts failing, and the failure
	// lasts several tries: only the first Notice may be handed to pi while sending fails, or
	// the rest pile up as copies in pi's queue and each copy takes its own turn once sending
	// works again (fac-as77.139.6). The conversation of the last request is what the Manager
	// last read, so each Notice's line stands in it exactly once, in file order.
	const machine = makeMachine();
	const failureFile = path.join(machine.dir, "prepare-failure");
	const attemptsLog = path.join(machine.dir, "prepare-attempts.txt");

	const lines = [
		"2026-12-23 12:00 Run aaaaa010 (factory-build) for Bead fac-30 ended merged.",
		"2026-12-23 12:01 Run bbbbb011 (factory-build) for Bead fac-31 ended merged.",
		"2026-12-23 12:02 Run ccccc012 (factory-build) for Bead fac-32 ended merged.",
	];

	fs.writeFileSync(failureFile, "");
	const pi = startPi(machine, { prepareFailure: failureFile, prepareFailureLog: attemptsLog }, t);

	try {
		await pi.ready();

		for (const line of lines) {writeNotice(machine, line);}

		// Several tries fail before sending works again, as pi's edge stand-in records them.
		await waitForAttempts(attemptsLog, 3, 30_000);
		assert.equal(readRequests(machine.log).length, 0, "while run preparation fails, no send starts a run");

		fs.rmSync(failureFile);

		await waitForLines(machine.log, lines, 30_000);
		await pi.idle();
		await sleep(QUIET_MS);

		const requests = readRequests(machine.log);
		const last = requests.at(-1);

		assert.ok(last !== undefined, "sending works again after the failure ends");
		const held = conversation(last);

		for (const line of lines) {
			assert.equal(held.split(line).length - 1, 1, `the Notice reaches the conversation exactly once: ${line}`);
		}

		const positions = lines.map((line) => held.indexOf(line));

		assert.deepEqual(positions, positions.toSorted((a, b) => a - b), "the Notices stand in the conversation in file order");
	} finally {
		fs.rmSync(failureFile, { force: true });
		await pi.stop();
	}
});

void test("the wait between tries of a failing send stops growing at its cap, set to a fifth of a second here instead of a minute", async (t) => {
	// A send that keeps failing is retried after a wait that doubles from one read to at most
	// a minute, so an hour of failure does not become hundreds of tries (fac-as77.139.6). This
	// test sets the cap to two reads through the same setting the other scaled limits use,
	// and reads the tries as the prepare-failure stand-in recorded them: without the cap the
	// eighth try would wait out a doubled wait of 6.4 seconds on top of the release. The
	// default minute is the same cap, unscaled.
	const machine = makeMachine();
	const failureFile = path.join(machine.dir, "prepare-failure");
	const attemptsLog = path.join(machine.dir, "prepare-attempts.txt");
	const line = "2026-12-23 12:10 Run ddddd013 (factory-build) for Bead fac-33 ended merged.";
	fs.writeFileSync(failureFile, "");
	const pi = startPi(machine, { noticesRetryCapMs: 200, prepareFailure: failureFile, prepareFailureLog: attemptsLog }, t);

	try {
		await pi.ready();
		writeNotice(machine, line);

		const attempts = (await waitForAttempts(attemptsLog, 8, 30_000)).slice(0, 8);

		const lastGap = (attempts[7] ?? 0) - (attempts[6] ?? 0);

		assert.ok(lastGap <= 6000, `the wait stops growing at the cap instead of doubling past it: gaps were ${attempts.map((at, index) => (index === 0 ? 0 : at - (attempts[index - 1] ?? at))).join(", ")}`);
	} finally {
		fs.rmSync(failureFile, { force: true });
		await pi.stop();
	}
});
