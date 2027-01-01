/**
 * Notices: each line of a Project Manager's Notice file arrives in the conversation as a
 * message of its own, never through the text box, so a half-typed draft survives
 * (GLOSSARY.md, `Notice`; fac-qpv.2.1).
 *
 * `FACTORY_NOTICES_FILE` names the file to read, which `project-manager/start` exports as
 * `~/.local/share/factory/notices/<pane>.md`, the file `bin/tell-pm` appends to. It is read
 * once, when the extension loads, and then removed from the environment, so a process the
 * session starts is not handed the same inbox.
 *
 * The file is read on a timer, not watched. The platform's change notification drops events
 * when a busy process overflows its event queue, and a dropped event reaches the watcher as
 * nothing at all: in one Project Manager's pane three Notices in a row were written to the
 * file and never arrived, with no error to say why (fac-8xl). A timer costs one read of a
 * small file each second and cannot miss a line that was written.
 *
 * The file is the event list, and each Notice's status is kept beside it, in
 * `<pane>.status`, one record a line: an id and `delivered` once pi has pulled the Notice
 * into the conversation, or `acted on` once a run whose conversation held it has settled
 * cleanly. A Notice delivered in a run the Human aborted, or one that ended in a provider
 * error, stays at `delivered` until a later run of the same session settles without abort or
 * error, because that run's conversation held it; a session that ends before any such run
 * leaves it at `delivered`, so the next session delivers it again. A Notice pi never took into
 * the conversation at all -- its send failed after `sendMessage` returned, so no run started,
 * or it waited in pi's queue behind a busy turn that Escape then cleared -- stays pending: no
 * try of it writes a record, so no retry window can reap it into `acted on` and the watchdog ages it from the time on its own line. It goes back to
 * waiting in the same session and is delivered again there, the wait between tries growing to at
 * most a minute, and no settlement records it acted on (fac-as77.139.6). An id with no record is
 * pending. The id is the hash of the Notice's line, so the same line written twice is one event and
 * reaches the Project Manager once. The date and minute `bin/tell-pm` puts at the start of
 * the line are part of it, so a node that is retried in a later minute writes a new line and
 * that Notice arrives again; the Project Manager's reading of its Bead and Run is what keeps
 * it from acting on the same ending twice (fac-c94). A session delivers every Notice that is
 * not `acted on` as it starts, so one that was written while the pane was closed is not
 * lost. Ordinary Notices go in batches, one for each run, and one that arrives while a run is
 * going waits for its end. A batch is handed to pi one Notice at a time, in file order: the
 * first alone, and the rest only once pi has pulled that first into the conversation, so while
 * a send keeps failing only that one Notice is ever tried and nothing piles up as copies in
 * pi's queue.
 *
 * The sender decides each time whether a Notice waits so (the Human, 2026-12-27). One left
 * with `--now` (bin/tell-pm) has `[now]` after its date and passes the ordinary ones and
 * their batches. The file is therefore also read as a run is prepared and as each of its turns
 * ends, after the tool calls now running and before the next model call, and all such Notices
 * enter the conversation there, in file order; a command already running is not stopped. They
 * are not sent as pi's steering, because pi takes in one steering message for each model call
 * unless a setting says otherwise, so a second line, or one behind words the person typed,
 * would come a step late. An idle session is started on them before any ordinary one.
 * Everything else here holds for both kinds.
 *
 * The sender may instead choose the opposite timing with `--later` (bin/tell-pm): such a Notice
 * has `[later]` after its date, for news that asks for nothing now. This reader never starts a run
 * on one: a read picks a batch only when an ordinary Notice is among the waiting ones, and the
 * batch is then the waiting lines in file order with later lines standing among them where they
 * were sent, so the turn that ordinary Notice starts -- or that it joins when the Manager is busy
 * and its batch queues behind the running turn -- reads them together in that order. A `[later]`
 * line left while a run is going likewise enters that run with a `[now]` line brought in there,
 * in file order, unless it is part of a picked batch still to be handed over, which carries it in
 * file order itself. At the start of a run the person's prompt starts,
 * waiting later lines enter ahead of the prompt. A session opened while only such lines wait
 * therefore starts no turn, and they stay pending in the file until a line without the option, or
 * the person's prompt, brings them in. Everything else here holds for them too.
 *
 * While a send of an id is held or queued the session sends that id no more; only a send pi
 * never took into the conversation is sent again, in the same session. One case can still
 * deliver an id twice, and is accepted: an abort that leaves pi's queue uncleared leaves the
 * queued copy there to be pulled in later, while the session, seeing it never held, sends the
 * Notice again -- at worst the Project Manager reads one twice (fac-618, fac-as77.139.6).
 *
 * While the model-roles block stands -- a Factory role with no model, which refuses
 * every prompt submitted to a Manager (fac-as77.29.3) -- delivery is held: a read with
 * a batch to send sends nothing, so the Notices stay pending in the file and the next
 * read after the roles are set delivers them (fac-as77.29.4). A Notice sent here starts
 * its turn with `triggerTurn`, which never fires the input event the block refuses
 * prompts on, so holding delivery is what keeps a blocked Manager from taking a model
 * turn; nothing held is marked delivered or acted on. The block's own check stays in
 * `project-manager/model-roles.ts`: this reader asks the missing-roles query that
 * extension publishes, through `project-manager/missing-roles-query.ts`
 * (fac-as77.29.7), only when it has a batch to send, and delivers as before when no
 * such query is loaded or it reports no missing role.
 *
 * A Notice delivered by a
 * session that then crashed stays short of `acted on`, so the session after it delivers that
 * Notice again: at worst the Project Manager reads one twice, which its instructions already
 * allow for, and never none (fac-618, fac-c94).
 *
 * A pane's first session delivers what already waits in its file as any later one does: a
 * Manager that has never run may have a build's ending or an answer from the person there
 * (fac-as77.179.3).
 *
 * A line an earlier version kept for a Manager that was not brought up lies in `<pane>.held`
 * beside the Notice file: a report bin/report-pm kept, such as one for a project below the
 * Mac's priority floor, or an answer `factory answer` kept (fac-as77.22.2). Nothing writes
 * that file any more, but the session holding the pane's lock still moves each such line
 * into the Notice file on its reads for this version, so a kept line reaches its next
 * session as a Notice like any other waiting line: a Run finishes on the version it started
 * with, whose programs still write that file after this version is installed
 * (docs/adr/008-versions-side-by-side.md, fac-as77.179.6). A later version takes this away
 * (fac-as77.201). Each kept file is claimed by renaming it before its lines are appended,
 * and the claim is removed only once they are in the file, so a kept line is delivered
 * once; a claim a crashed session left is moved by the next holder the same way, and were
 * a line ever appended twice it would still be one Notice, named by its hash.
 *
 * The Epic agent's pane was renamed from eo-... to em-... (fac-as77.189.9), and a Run
 * started before that install still writes its lines to the eo-... file beside this one,
 * through the version it started with, which install does not move. This session therefore
 * also takes that file, and its `.held`, on each read: each is claimed and moved into this
 * Notice file as the kept files above are, but only its lines no session acted on, by the
 * eo-... file's own status beside it -- a line acted on there reaches nobody twice, and one
 * delivered but not acted on, or never taken in, is delivered here like any other waiting
 * line. A later version takes this away with the eo-... label itself.
 *
 * Only one session takes a pane's Notices at a time, the one holding `<pane>.lock`, which
 * holds its process id: two sessions have run under one pane name and both acted on every
 * Notice (2026-11-11). A session that finds a live holder leaves the Notices to it and
 * looks again on each read, so it takes the pane over when that session goes, and a lock
 * whose process is gone is taken at once. The holder touches the lock on every read, so a
 * lock naming a live process that has stopped reading is taken too: the process id it names
 * has been given to another process. The session lets go of the lock when it shuts down, so
 * the next one starts with the pane to itself.
 */
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, parse } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { publishedMissingRoles } from "./missing-roles-query.ts";

/** Reads a positive whole number from the environment, or the fallback when it is missing or
 * malformed: an operator or a test can tighten one of the limits here without a code change,
 * and a typo never silences delivery. */
const readPositiveInt = (name: string, fallback: number): number => {
	const raw = process.env[name];

	if (!raw) {return fallback;}

	const parsed = Number(raw);

	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** How long between reads of the file, in milliseconds: a Notice reaches an idle Project
 * Manager within the second. The tests set a shorter one. */
const readEveryMs = readPositiveInt("FACTORY_NOTICES_READ_EVERY_MS", 1000);

/**
 * The key the file is kept under, on the process rather than this load, so the load after a
 * runtime rebuild finds it with the variable already gone, the way `/new`, `/resume`, `/fork`
 * and `/reload` reload the extensions (fac-64n).
 */
const noticeFileKey = Symbol.for("factory.notices.file");

/** A guard that checks a value is an object with readable fields before the Notices reader reads them. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the Notices reader reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a parsed field before the Notices reader reads it as a time. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/**
 * Takes the file one environment variable names, under its key on the process rather
 * than this load, and removes the variable so a process the session starts is not
 * handed the same file. An earlier load's file stands when the variable names none.
 */
const takeFileNamedByEnv = (key: symbol, envName: string): string | undefined => {
	// SAFETY: each key passed here is a module-private symbol, so this slot can only have been written by this helper in this process; branding the shared global never claims another field.
	const processWide = globalThis as typeof globalThis & Record<symbol, string | undefined>;
	const inherited = process.env[envName] || undefined;
	delete process.env[envName];

	if (inherited) {processWide[key] = inherited;}

	return processWide[key];
};

/** The file `FACTORY_NOTICES_FILE` names, or the one an earlier load in this process kept. */
const takeNoticeFile = (): string | undefined => takeFileNamedByEnv(noticeFileKey, "FACTORY_NOTICES_FILE");

/** What a record beside the Notice file can say became of a Notice: `delivered` once pi has
 * pulled the Notice into the conversation, `acted on` once a run whose conversation held it
 * has settled cleanly. The third status, pending, is an id with no record, so nothing
 * needs to write it. */
type RecordedStatus = "delivered" | "acted on";

/** A Notice's id, the event's name in the list: the hash of its line, so the same line written
 * twice is one event. The line's date and minute are part of it, so a retry that lands in a
 * later minute is a second event. */
const idOf = (line: string): string =>
	createHash("sha256").update(line).digest("hex").slice(0, 16);

/** A file kept beside the Notice file: `pm-calc.md` has `pm-calc.status` and `pm-calc.lock`. */
const beside = (noticeFile: string, suffix: string): string => {
	const { dir, name } = parse(noticeFile);

	return join(dir, `${name}${suffix}`);
};

/** The whole lines of the Notice file's contents: a line with no newline after it is one still
 * being written, not a Notice, and a blank line is nothing. The first reading of the file and
 * every read after it go by this one rule. */
const wholeLines = (contents: string): Array<string> => {
	const lines = contents.split("\n");
	lines.pop();

	return lines.map((line) => line.replace(/\r$/, "")).filter((text) => text.trim() !== "");
};

/** One Notice still to be delivered: its line, the line's id, and whether its sender chose `--now`
 * or `--later`. The two marks never stand together: bin/tell-pm refuses both options at once. */
type Pending = { id: string; text: string; now: boolean; later: boolean };

/** The mark `bin/tell-pm --now` puts after the date it writes. A mark further on in the line
 * belongs to a Notice somebody passed on. */
const nowMark = /^\d{4}-\d\d-\d\d \d\d:\d\d \[now\] /;

/** The mark `bin/tell-pm --later` puts after the date it writes, with the same rule about a mark
 * further on in the line. */
const laterMark = /^\d{4}-\d\d-\d\d \d\d:\d\d \[later\] /;

/** A Notice as it stands in the conversation: a message of its own that carries its id. */
const messageOf = (entry: Pending) => ({ customType: "notice", content: `Notice: ${entry.text}`, display: true, details: { id: entry.id } });

type NoticeMessage = ReturnType<typeof messageOf>;

/** What the status file says about one Notice: its status and when that status was recorded,
 * so a delivery stranded by a crashed turn can age out instead of replaying forever. A record
 * written before the time was kept has none, and reads as recorded at the epoch, which is
 * older than any retry window: the backlog stranded by earlier versions is reaped rather than
 * replayed (fac-1qi). */
type StatusRecord = { status: RecordedStatus; at: number };

/** A guard that checks a parsed status before the reader records it as delivered or acted on. */
function isRecordedStatus(value: unknown): value is RecordedStatus {
	return value === "delivered" || value === "acted on";
}

/** A guard that checks one parsed status-file line before the reader records its id, status and time. */
function isStatusLine(value: unknown): value is { id?: string; status?: RecordedStatus; at?: number } {
	if (!isObject(value)) {
		return false;
	}

	if ("id" in value && value.id !== undefined && !isString(value.id)) {
		return false;
	}

	if ("status" in value && value.status !== undefined && !isRecordedStatus(value.status)) {
		return false;
	}

	if ("at" in value && value.at !== undefined && !isNumber(value.at)) {
		return false;
	}

	return true;
}

/** The statuses recorded beside the Notice file, by id: the last record for an id wins. */
const readStatuses = (statusFile: string): Map<string, StatusRecord> => {
	const statuses = new Map<string, StatusRecord>();
	let contents: string;

	try {
		contents = readFileSync(statusFile, "utf8");
	} catch {
		return statuses;
	}

	for (const line of contents.split("\n")) {
		if (!line.trim()) {continue;}

		try {
			const parsed: unknown = JSON.parse(line);

			if (!isStatusLine(parsed)) {
				continue;
			}

			const { id, status, at } = parsed;

			if (id && (status === "delivered" || status === "acted on")) {
				statuses.set(id, { status, at: at ?? 0 });
			}
		} catch {
			// A record half written is no record; the Notice reads as it did before it.
		}
	}

	return statuses;
};

/** Appends one record to the status file, so a status is never rewritten over one a reader
 * may be halfway through. */
const record = (statusFile: string, id: string, status: RecordedStatus): void => {
	appendFileSync(statusFile, `${JSON.stringify({ id, status, at: Date.now() })}\n`);
};

/**
 * Makes the status file when it is not there yet, and sets its write time to now either way.
 * Programs that open a Manager wait for a status file written after they opened it
 * (`wait_until_ready` in bin/factory_core/managers.py), and a session with nothing to
 * deliver writes no record that would show it. Appending nothing makes the file and leaves
 * the records of an earlier session, or of one starting at the same moment, as they are.
 */
const refreshStatusFile = (statusFile: string): void => {
	try {
		mkdirSync(dirname(statusFile), { recursive: true });
		appendFileSync(statusFile, "");
		const now = new Date();
		utimesSync(statusFile, now, now);
	} catch {
		// No sign of this start, so whoever waits for it sees the first record written instead.
	}
};

/**
 * Hands the lines of every claim of one kept file to `handleLines`, oldest claims first.
 *
 * Claims a session that died between the rename and handing its lines over left
 * (`<file>.<pid>`) are handed over before the file itself, which is renamed to this
 * process's claim first, so a line written while a claim is read lands in a fresh
 * file for the next drain rather than in the claim being drained, and one rename
 * wins, so two sessions cannot both take the same lines. A claim is removed only
 * once `handleLines` took its lines: a claim that cannot be read, or whose lines
 * its handler refused, stands for the next drain rather than losing a line.
 */
const drainClaimedFiles = (file: string, base: string, handleLines: (lines: Array<string>) => boolean): void => {
	const { dir } = parse(file);
	let entries: Array<string>;

	try {
		entries = readdirSync(dir);
	} catch {
		return;
	}

	const handleClaim = (claimed: string): void => {
		let lines: Array<string>;

		try {
			lines = wholeLines(readFileSync(claimed, "utf8"));
		} catch {
			return; // The claim stands for the next drain.
		}

		try {
			if (!handleLines(lines)) {return;}
		} catch {
			return; // The lines were not handed over, so the claim stands too.
		}

		try {
			unlinkSync(claimed);
		} catch {
			// The lines are handed over; a leftover claim is drained again next time.
		}
	};

	for (const entry of entries.filter((entry) => entry.startsWith(`${base}.`)).sort()) {
		handleClaim(join(dir, entry));
	}

	const claim = `${file}.${process.pid}`;

	try {
		renameSync(file, claim);
	} catch {
		return; // Nothing waits, or another holder claimed it first.
	}

	handleClaim(claim);
};

/**
 * Moves the reports kept beside the Notice file in `<pane>.held` into the Notice file.
 * Called only from `deliver`, which only the session holding the pane's lock runs, and
 * only on the timer `session_start` starts, so a kept line reaches the Notice file during
 * a session and is delivered like any other waiting line from there. A report whose lines
 * reached the file is in; one whose append failed keeps its claim for the next read rather
 * than losing the report.
 */
const drainHeldReports = (noticeFile: string): void => {
	const { dir, name } = parse(noticeFile);
	const heldName = `${name}.held`;

	drainClaimedFiles(join(dir, heldName), heldName, (lines) => {
		try {
			if (lines.length > 0) {appendFileSync(noticeFile, lines.map((line) => `${line}\n`).join(""));}
		} catch {
			return false;
		}

		return true;
	});
};

/**
 * Moves the lines an earlier version of this Epic agent's pane (its eo-... label, before the
 * rename) left in its Notice file or beside it, still waiting for a session to act on them,
 * into this file. Called only from `deliver`, with the held files, so the same claims move
 * each line once: a claim is removed only once its waiting lines are in the file, and a line
 * appended twice is still one Notice, named by its hash. Lines the eo-... status records
 * acted on are left behind, as they were acted on by the session that held them.
 */
const drainLegacyNotices = (noticeFile: string): void => {
	const { dir, name } = parse(noticeFile);

	if (!name.startsWith("em-")) {return;}

	const legacyName = `eo-${name.slice("em-".length)}`;
	const legacyStatuses = readStatuses(beside(join(dir, `${legacyName}.md`), ".status"));

	const appendWaiting = (lines: Array<string>): boolean => {
		const waiting = lines.filter((line) => legacyStatuses.get(idOf(line))?.status !== "acted on");

		try {
			if (waiting.length > 0) {appendFileSync(noticeFile, waiting.map((line) => `${line}\n`).join(""));}
		} catch {
			return false;
		}

		return true;
	};

	drainClaimedFiles(join(dir, `${legacyName}.md`), `${legacyName}.md`, appendWaiting);
	drainClaimedFiles(join(dir, `${legacyName}.held`), `${legacyName}.held`, appendWaiting);
};

/** A guard that checks a caught failure carries a system error code before the lock reader compares it. */
function isErrno(error: unknown): error is { code?: string } {
	if (!isObject(error)) {
		return false;
	}

	if (!("code" in error)) {
		return false;
	}

	return error.code === undefined || isString(error.code);
}

/** Whether a process is still running: `kill(pid, 0)` reports ESRCH only for one that is gone. */
const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);

		return true;
	} catch (error) {
		return isErrno(error) && error.code === "EPERM";
	}
};

/** How long a lock may go untouched before its holder is taken for gone: the holder touches it
 * on every read, so a lock naming a live process that has not been touched in this long names
 * a process id another process has since been given. A minute is long enough that a session
 * busy with a turn keeps its lock, and short enough that a reused id leaves no pane unread. */
const lockStaleMs = 60_000;

/** Whether the lock was touched within the minute `lockStaleMs` names, the window in which a
 * holder keeps it without reading the file. */
const fresh = (lockFile: string): boolean => {
	try {
		return Date.now() - statSync(lockFile).mtimeMs < lockStaleMs;
	} catch {
		return false;
	}
};

/** Marks the lock as held just now, so the session waiting for it sees a live holder. */
const touch = (lockFile: string): void => {
	try {
		const now = new Date();
		utimesSync(lockFile, now, now);
	} catch {
		// A lock that cannot be touched is one the next read takes over.
	}
};

/** The process id a lock file names, or undefined when there is no lock file to read. */
const holderOf = (lockFile: string): number | undefined => {
	try {
		return Number(readFileSync(lockFile, "utf8").trim());
	} catch {
		return undefined;
	}
};

/**
 * Takes the pane's lock for this process, and says whether this process holds it: the one
 * session that takes a pane's Notices. `wx` creates the file only when it is not there, so
 * two sessions waking at the same moment cannot both take it. A lock whose process is gone,
 * as a killed session leaves it, is taken over, so a pane is never left with nobody taking
 * its Notices. So is one whose holder has stopped touching it, which is how a lock left by a
 * dead session stops looking alive once another process is given its process id.
 */
const takeLock = (lockFile: string): boolean => {
	mkdirSync(dirname(lockFile), { recursive: true });

	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			writeFileSync(lockFile, `${process.pid}\n`, { flag: "wx" });

			return true;
		} catch (error) {
			if (!isErrno(error) || error.code !== "EEXIST") {throw error;}
		}

		const holder = holderOf(lockFile);

		if (holder === undefined) {continue;} // the holder let go between the two calls

		if (holder === process.pid) {
			touch(lockFile);

			return true;
		}

		if (alive(holder) && fresh(lockFile)) {return false;}

		try {
			unlinkSync(lockFile); // its holder is gone, or no longer reading: the next turn takes it
		} catch {
			// Another session cleared it first, and the next turn of this loop finds out who took it.
		}
	}

	return false;
};

/** Lets go of the pane's lock, when this process is the one holding it. */
const releaseLock = (lockFile: string): void => {
	try {
		if (holderOf(lockFile) === process.pid) {unlinkSync(lockFile);}
	} catch {
		// Nothing is held, so there is nothing to let go.
	}
};

export default function notices(pi: ExtensionAPI): void {
	const noticeFile = takeNoticeFile();
	let timer: NodeJS.Timeout | undefined;
	let statusFile = "";
	let lockFile = "";
	/** The ids this session has handed to pi and not taken back, so a Notice it sent is not
	 * sent again by a later read while pi still holds it or its queue does. */
	let sent = new Set<string>();
	/** The ids of the batch this session most recently handed to pi, and of the `[now]` Notices
	 * that joined a run, while that run has not settled yet. While it is not empty no later
	 * batch is handed over, so a backlog paces itself one batch per run. A batch whose send
	 * failed after `sendMessage` returned starts no run and settles none, so the read releases
	 * it once the session has been idle a while: delivery never waits on a run that does not
	 * exist. */
	let inFlight: Array<string> = [];
	/** The rest of the batch most recently picked, waiting to be handed to pi. A batch goes
	 * to pi one Notice at a time: only its first is sent alone, and the rest stay here until
	 * pi is seen to hold that first, so a send that keeps failing tries only that one Notice
	 * and no copy of the rest piles up in pi's queue. If the run settles before the rest are
	 * handed over, they go in the next batch instead, picked again from the file. */
	let batchRemainder: Array<Pending> = [];
	/** When a Notice was last handed to pi, so the read can tell a send still being
	 * prepared from one that will never start a run. */
	let inFlightAt = 0;
	/** How many sends in a row pi never took into the conversation, and until when the next
	 * try waits. A send that keeps failing is retried after a growing wait -- one read, then
	 * doubling to at most a minute -- and writes no record per try, so the Notice stays
	 * pending and the watchdog ages it from the time on its own line instead of from a fresh
	 * record every try (fac-as77.139.6). A Notice pi pulls into the conversation resets both:
	 * its send worked, however the wait stood. */
	let failedSends = 0;
	let nextSendAfter = 0;
	/** The longest wait between tries of a failing send: a minute, or the smaller cap
	 * `FACTORY_NOTICES_SEND_RETRY_CAP_MS` names, which the tests set so the cap can be watched
	 * without waiting a real minute, as they set the other limits here. */
	const sendRetryCapMs = readPositiveInt("FACTORY_NOTICES_SEND_RETRY_CAP_MS", 60_000);

	const noteFailedSend = (): void => {
		failedSends += 1;
		nextSendAfter = Date.now() + Math.min(sendRetryCapMs, readEveryMs * 2 ** (failedSends - 1));
	};

	const noteHeldSend = (): void => {
		failedSends = 0;
		nextSendAfter = 0;
	};

	const noteSent = (id: string): void => {
		sent.add(id);
		inFlight.push(id);
		inFlightAt = Date.now();
	};

	/** Hands one Notice of the batch in flight to pi as a message of its own, never through
	 * the text box, so an idle session starts its turn and a busy one queues it behind the
	 * running turn: whether pi took the send call. A send can fail while the session is
	 * shutting down; the Notice then stays unsent, so the next try sends the same line again,
	 * because nothing says it was delivered. */
	const handOver = (entry: Pending): boolean => {
		// Noted first: pi begins preparing the run inside this call, and that reads the file.
		noteSent(entry.id);

		try {
			pi.sendMessage(messageOf(entry), { triggerTurn: true, deliverAs: "followUp" });
		} catch {
			sent.delete(entry.id);
			inFlight = inFlight.filter((id) => id !== entry.id);

			return false;
		}

		return true;
	};

	/** The ids whose Notice pi has pulled into this session's conversation, not yet recorded
	 * as acted on. A Notice queued behind a busy turn is in pi's queue, not in the
	 * conversation, until pi takes it there; one pi queued and then dropped (Escape clears
	 * the queues) never arrives here, so it goes back to waiting instead of being recorded
	 * as acted on by a later clean run that never held it. A new session starts with none,
	 * so only Notices this session's conversation holds are ever recorded acted on. */
	let held = new Set<string>();

	/** Ends the batch in flight. A Notice of it that pi never pulled into the conversation
	 * goes back to waiting, after the growing wait, and a rest never handed over stays
	 * pending in the file for the next batch. A Notice pi did pull in is not sent again in
	 * this session. */
	const releaseBatch = (): void => {
		const unheld = inFlight.filter((id) => !held.has(id));

		for (const id of unheld) {sent.delete(id);}

		inFlight = [];
		batchRemainder = [];

		if (unheld.length > 0) {noteFailedSend();}
	};

	/**
	 * How long a `delivered` record stays retryable: a Notice whose turn never settled
	 * stays at `delivered` so the next session retries it, but a delivery stranded days
	 * ago is a handled Notice whose retry already ran, and retrying it again replays work
	 * the Project Manager has done (fac-1qi). Past this window the record reads as
	 * `acted on`, and the reaping is written back so it stays reaped. A day keeps an
	 * overnight crash retryable while a days-old backlog never replays; the status check
	 * and the Asks list are the backstop for the rare Notice reaped before it was handled.
	 * Only a Notice pi pulled into the conversation has a `delivered` record to reap: one
	 * pi never held stays pending, however long its sends keep failing, and is never reaped
	 * (fac-as77.139.6).
	 */
	const deliveredTtlMs = readPositiveInt("FACTORY_NOTICES_DELIVERED_TTL_MS", 24 * 60 * 60 * 1000);

	/** Records as acted on, in `statuses` and in the status file, every delivery stranded past
	 * its retry window. */
	const reapStranded = (statuses: Map<string, StatusRecord>): void => {
		const now = Date.now();

		for (const [id, entry] of statuses) {
			// One whose run is still going is that run's to settle, however long it takes.
			if (entry.status === "delivered" && !inFlight.includes(id) && now - entry.at > deliveredTtlMs) {
				// Stranded past its retry window: a handled Notice whose retry already ran.
				// Written back as acted on so a longer window later never replays it.
				try {
					record(statusFile, id, "acted on");
				} catch {
					// No record, so the next read reaps it again.
				}

				statuses.set(id, { status: "acted on", at: now });
			}
		}
	};

	/** The Notices in the file this session has not sent and nobody has acted on, oldest first:
	 * the file is append-only, so file order is oldest first. */
	const pendingNotices = (file: string): Array<Pending> => {
		let contents: string;

		try {
			contents = readFileSync(file, "utf8");
		} catch {
			// The file is the Run's to write; until it exists there is nothing to deliver.
			return [];
		}

		const statuses = readStatuses(statusFile);
		reapStranded(statuses);
		const pending = new Map<string, Pending>();

		for (const text of wholeLines(contents)) {
			const id = idOf(text);

			if (sent.has(id) || statuses.get(id)?.status === "acted on") {continue;}

			pending.set(id, { id, text, now: nowMark.test(text), later: laterMark.test(text) });
		}

		return [...pending.values()];
	};

	/** Records that a Notice stands in this session's conversation. */
	const hold = (id: string): void => {
		held.add(id);

		try {
			record(statusFile, id, "delivered");
		} catch {
			// No record, so the Notice stays pending and the next session delivers it again.
		}
	};

	/** Brings every waiting `[now]` Notice into the conversation at once with `enter`, at a point
	 * where pi appends to it directly, so none can fail or be dropped from a queue. A waiting
	 * `[later]` Notice rides along, in file order among them, with a `[now]` Notice brought in at
	 * the same point, or at the start of a run no Notice batch started (`atRunStart` with no batch
	 * rest waiting): a later line starts no run of its own and joins no run alone. One already in
	 * a picked batch still to be handed over (`batchRemainder`) is left to that batch, which
	 * carries it in file order; every other waiting later line rides along at such a point,
	 * whatever batch is in flight from lines sent before it. Lines already handed over are in
	 * `sent`, so `pendingNotices` leaves them out. */
	const bringIn = (file: string, enter: (message: NoticeMessage) => void, atRunStart: boolean): void => {
		if (publishedMissingRoles().length > 0) {return;}

		const waitingNow = pendingNotices(file);
		const inBatchRest = new Set(batchRemainder.map((entry) => entry.id));
		const includeLater = atRunStart ? batchRemainder.length === 0 : waitingNow.some((each) => each.now);

		for (const entry of waitingNow.filter((each) => each.now || (includeLater && each.later && !inBatchRest.has(each.id)))) {
			enter(messageOf(entry));
			noteSent(entry.id);
			hold(entry.id);
		}
	};

	/** Has `take` read the file, but only between this session's start and its shutdown, and only
	 * while it holds the pane's lock. */
	const readWhenHolder = (take: (file: string) => void): void => {
		if (!timer || !noticeFile) {return;}

		try {
			if (takeLock(lockFile)) {take(noticeFile);}
		} catch {
			// The next read picks up where this one stopped.
		}
	};

	/** Whether the run that is ending ended in a provider error, which pi's settled event does
	 * not say. */
	let runFailed = false;
	/** Whether the current run reached its end event. A run pi stops before its end, such as
	 * one whose first model call throws before pi can answer it, settles without it and
	 * counts as failed here, so its Notices are not recorded acted on. */
	let agentEndSeen = false;
	pi.on("session_start", async (_event, ctx) => {
		if (timer) {clearInterval(timer);}

		timer = undefined;

		if (!noticeFile) {return;}

		statusFile = beside(noticeFile, ".status");
		lockFile = beside(noticeFile, ".lock");
		sent = new Set();
		inFlight = [];
		batchRemainder = [];
		inFlightAt = 0;
		failedSends = 0;
		nextSendAfter = 0;
		held = new Set();
		runFailed = false;
		agentEndSeen = false;
		refreshStatusFile(statusFile);

		/**
		 * How many Notices one batch delivers at most: a session that restarts into a backlog,
		 * or one whose sends start succeeding after a failing stretch, wakes to a small batch
		 * instead of a turn for every stranded line at once (fac-1qi). The rest wait for later
		 * runs rather than being dropped, so nothing pending is lost, only paced.
		 */
		const maxPerRead = readPositiveInt("FACTORY_NOTICES_MAX_PER_READ", 3);

		/** Starts an idle session on its `[now]` Notices. Without any, or while a run is going, it
		 * delivers a small batch of the oldest ordinary ones not yet `acted on`. One batch per run, handed
		 * over one Notice at a time: the batch's first alone, and the rest only once pi is seen
		 * to hold that first, joining its run; if that run settles first, the rest go in the next
		 * batch. While the run carrying the last batch has not settled, later reads hand over no
		 * new batch (a batch whose send failed after returning is released once the session is
		 * idle, as the check below does), so a backlog paces itself one batch per turn instead of
		 * filling the queue with a turn for every stranded line at once (fac-1qi,
		 * fac-as77.139.6). A batch picked while the model-roles block stands is sent nowhere and
		 * recorded nowhere: it waits pending in the file until the roles are set, then a later
		 * read sends it (fac-as77.29.4). */
		const deliver = (): void => {
			// Lines an earlier version kept beside the file move into it before the batch is
			// picked, whatever the batch's state: they are pending Notices from here on,
			// delivered under the same pacing as any other.
			drainHeldReports(noticeFile);
			drainLegacyNotices(noticeFile);

			// A batch handed over whose send failed after `sendMessage` returned starts no
			// run, so no settlement ever releases it and the gate below would hold every
			// later Notice until a restart. Once the session has been idle well past a
			// send (pi prepares a run at once, and says so by not being idle while it
			// does), no run for this batch is coming: the Notices pi never took into the
			// conversation go back to waiting, and the gate opens for the next read.
			// Pi answers a send that fails after returning as an extension error to nobody
			// here, so idleness is the only sign that no run is coming.
			if (inFlight.length > 0 && Date.now() - inFlightAt > 2 * readEveryMs && ctx.isIdle()) {
				releaseBatch();
			}

			if (inFlight.length > 0) {
				// The rest of the batch in flight joins its run only once pi is seen to hold
				// the batch's first Notice: until then nothing more is handed over, so a send
				// that keeps failing tries that one Notice alone and no copy of the rest
				// piles up in pi's queue to take a turn each once sending works again. The
				// rest are handed over together then, queued behind the running turn.
				const batchFirst = inFlight[0];

				if (
					batchRemainder.length > 0 && batchFirst !== undefined && held.has(batchFirst) &&
					publishedMissingRoles().length === 0
				) {
					const rest = batchRemainder;

					batchRemainder = [];
					let sentAny = false;

					for (const entry of rest) {
						if (handOver(entry)) {sentAny = true;}
					}

					if (!sentAny) {noteFailedSend();}
				}

				return;
			}

			// An idle session is started with the last `[now]` Notice, and the earlier ones are
			// brought in ahead of it as that run is prepared. A busy one takes them all by itself.
			const waiting = pendingNotices(noticeFile);
			const lastNow = ctx.isIdle() ? waiting.findLast((entry) => entry.now) : undefined;
			// A batch is picked only with an ordinary Notice among the waiting ones: `[later]`
			// lines start no run. The batch is the waiting lines in file order (`[now]` lines aside,
			// which enter by `bringIn`), later lines among them where they were sent, reaching at
			// least `maxPerRead` lines and at least as far as the first ordinary one, so an ordinary
			// line that follows many later lines brings them all in the same turn, in order.
			const eligible = waiting.filter((entry) => !entry.now);
			const firstOrdinary = eligible.findIndex((entry) => !entry.later);
			const picked = firstOrdinary === -1 ? [] : eligible.slice(0, Math.max(maxPerRead, firstOrdinary + 1));
			const batch = lastNow ? [lastNow] : picked;

			if (batch.length === 0) {return;}

			// After a send pi never held, the next try waits out its growing wait first: the
			// batch stays pending, unmarked, until then (fac-as77.139.6).
			if (Date.now() < nextSendAfter) {return;}

			// Held while a role has no model: the batch stays pending in the file, unmarked,
			// until the read after the roles are set sends it (fac-as77.29.4).
			if (publishedMissingRoles().length > 0) {return;}

			// Only the batch's first Notice is handed over now, alone. If pi never holds it --
			// its send failed after returning, so no run starts -- the rest were never sent, so
			// no copy of them waits in pi's queue for its run preparation to fail to clear:
			// the next try sends this one again, and the rest are picked with it. Once pi is
			// seen to hold the first, the read above hands the rest over to join its run.
			const firstEntry = batch[0];

			if (firstEntry === undefined) {return;}

			// No record yet: `delivered` is written only when pi pulls the Notice into the
			// conversation (`confirmHeld` below), so a send pi never held stays pending and
			// cannot be reaped into `acted on` (fac-as77.139.6). The rest is noted before the
			// send, because pi begins preparing the run inside it and that preparation reads
			// whether a batch rest waits (`bringIn`); a send that fails takes it back.
			batchRemainder = batch.slice(1);

			if (!handOver(firstEntry)) {
				batchRemainder = [];
				noteFailedSend();
			}
		};

		timer = setInterval(() => {
			readWhenHolder(deliver);
		}, readEveryMs);
	});

	pi.on("session_shutdown", async () => {
		if (timer) {clearInterval(timer);}

		timer = undefined;
		releaseLock(lockFile);
	});

	// A Notice counts as delivered only while a run or the conversation really holds it, so
	// pi pulling a Notice message into the conversation is what holds it here, unless `bringIn`
	// put it there, and nothing else writes `delivered`: a Notice recorded here is in the
	// conversation, and one that never came there has no record for a retry window or a
	// settlement to reap. A Notice
	// sent while the Manager is busy waits in pi's follow-up queue until pi takes it there, and
	// a queue pi clears (Escape in pi's interactive mode clears both queues and aborts) drops
	// it without ever arriving: that Notice was never held, so no settlement may record it
	// acted on and a later read delivers it again instead (fac-as77.139.6).
	const confirmHeld = (message: { role: string; customType?: unknown; details?: unknown }): void => {
		if (message.role !== "custom" || message.customType !== "notice") {return;}

		// The id `messageOf` put in the message.
		if (!isObject(message.details) || !("id" in message.details) || !isString(message.details.id)) {return;}

		const { id } = message.details;

		if (!sent.has(id) || held.has(id)) {return;}

		noteHeldSend();
		hold(id);
	};

	// Pi emits a message's end event as it takes the message into the conversation.
	pi.on("message_end", async (event) => {
		confirmHeld(event.message);
	});

	pi.on("agent_start", async () => {
		runFailed = false;
		agentEndSeen = false;
	});

	// Pi puts what is sent here ahead of the message that starts the run, whoever sent that.
	pi.on("before_agent_start", async () => {
		readWhenHolder((file) => {bringIn(file, (message) => {pi.sendMessage(message, { triggerTurn: false });}, true);});
	});

	// Pi appends the entries returned here before it asks the model again, and `continue` has it
	// ask again even when the turn was the run's last. After a turn that failed or was aborted
	// the model would not be asked with them, so the lines wait for the next run.
	pi.on("turn_end", async (event, ctx) => {
		if (event.outcome !== "completed" || ctx.signal?.aborted) {return undefined;}

		const entries = [...event.entries];
		readWhenHolder((file) => {bringIn(file, (message) => {entries.push({ type: "custom_message", ...message });}, false);});

		return entries.length > event.entries.length ? { entries, continue: true } : undefined;
	});

	// The run that carried a Notice reaches its end. Pi's settled event says only whether the
	// run was aborted, so a provider's error is read from the run's last assistant message.
	pi.on("agent_end", async (event) => {
		agentEndSeen = true;
		const replies = event.messages.filter((message) => message.role === "assistant");
		const last = replies.at(-1);
		runFailed = last?.role === "assistant" && last.stopReason === "error";
	});

	// The run that carried a Notice has settled. A run that settles without abort or error has
	// held every Notice still in the session's conversation, so every held id -- this run's, and
	// those earlier runs of this session aborted or ended in a provider error left held -- is
	// recorded as acted on. A run the Human aborts, or one that ends in a provider error or
	// never reaches its end, keeps its held ids for that later clean run instead, because the
	// Notice's turn never got an answer, while the batch's ids pi never held go back to waiting
	// for the next read. A session that ends before any later clean run leaves the held ones at
	// delivered, so the session after it delivers them again: at worst the Project Manager reads
	// a Notice twice, which its instructions allow for, and never none (fac-618, fac-c94). A new
	// session starts with nothing held, so its first clean run records only what its own
	// conversation held.
	pi.on("agent_settled", async (event) => {
		const failed = event.aborted || runFailed || !agentEndSeen;
		runFailed = false;
		agentEndSeen = false;
		// A batch pi never held goes back to waiting, and a rest never handed over -- the run
		// settled before pi was seen to hold the first -- goes in the next batch.
		releaseBatch();

		if (failed) {return;}

		const actedOn = [...held];
		held = new Set();

		for (const id of actedOn) {
			try {
				record(statusFile, id, "acted on");
			} catch {
				// No record, so the next session delivers the Notice again.
			}
		}
	});
}
