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
 * `<pane>.status`, one record a line: an id and `delivered` once the Notice is in a turn, or
 * `acted on` once a run whose conversation held it has settled cleanly. A Notice delivered in a
 * run the Human aborted, or one that ended in a provider error, stays at `delivered` until a
 * later run of the same session settles without abort or error, because that run's conversation
 * held it; a session that ends before any such run leaves it at `delivered`, so the next session
 * delivers it again. An id with no record is pending. The
 * id is the hash of the Notice's line, so the same line written twice is one event and
 * reaches the Project Manager once. The date and minute `bin/tell-pm` puts at the start of
 * the line are part of it, so a node that is retried in a later minute writes a new line and
 * that Notice arrives again; the Project Manager's reading of its Bead and Run is what keeps
 * it from acting on the same ending twice (fac-c94). A session delivers every Notice that is
 * not `acted on` as it starts, so one that was written while the pane was closed is not
 * lost, and it never sends the same id twice itself (fac-618).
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
 * The first session a pane has, after the Factory is installed, records the Notices already
 * in the file as `acted on`: the earlier reader delivered them and the status check finds any
 * that ran while the pane was closed, so taking their missing statuses for pending would
 * start a turn on every one of them again (fac-618).
 *
 * A report kept for a project below the Mac's priority floor lies in `<pane>.held` beside
 * the Notice file instead (bin/report-pm with bin/tell-pm --held, fac-as77.22.2). The
 * session holding the pane's lock moves each kept line into the Notice file on its reads,
 * which run only after `session_start` has taken the pane's Notices in the way above, so a
 * kept report is delivered and read rather than recorded as acted on at a first session
 * that never read it. Each kept file is claimed by renaming it before its lines are
 * appended, and the claim is removed only once they are in the file, so a report is
 * delivered once; a claim a crashed session left is moved by the next holder the same way,
 * and were a line ever appended twice it would still be one Notice, named by its hash.
 *
 * The GM's accumulated events lie in a second file, `FACTORY_ACCUMULATED_FILE` names it
 * (`~/.local/share/factory/notices/gm.accumulated`, exported only by `project-manager/gm`):
 * work reaching main while GM_REACHING_MAIN is on and requests between Project Managers
 * while GM_PM_REQUEST is on, kept by bin/factory and bin/report-pm through
 * bin/tell-pm --accumulated. While a kind's setting is off its line waits in `gm.kept` for
 * the catch-up instead (fac-as77.31.5, fac-as77.125.2, fac-as77.125.3). No timer here
 * delivers them as Notices and they start no turn: when a run starts from the person's own message,
 * the handler below hands their lines to that run as one message of its own and empties the
 * file as it does so, claiming it by renaming it to `<file>.<pid>` first so a line written
 * while the claim is read lands in a fresh file for the next message from the person. A run
 * a Notice starts is no message from the person, so it is handed nothing and the file keeps
 * waiting. A session whose pane names no accumulated file is handed nothing either, so only
 * the GM drains one.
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
	existsSync,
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

/** How long between reads of the file, in milliseconds: a Notice reaches an idle Project
 * Manager within the second. */
const readEveryMs = 1000;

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

/** The key the accumulated file is kept under, on the process rather than this load, the way the Notice file's key is. */
const accumulatedFileKey = Symbol.for("factory.notices.accumulated");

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

/** The file `FACTORY_ACCUMULATED_FILE` names, or the one an earlier load in this process kept. */
const takeAccumulatedFile = (): string | undefined => takeFileNamedByEnv(accumulatedFileKey, "FACTORY_ACCUMULATED_FILE");

/** The file `FACTORY_NOTICES_FILE` names, or the one an earlier load in this process kept. */
const takeNoticeFile = (): string | undefined => takeFileNamedByEnv(noticeFileKey, "FACTORY_NOTICES_FILE");

/** What a record beside the Notice file can say became of a Notice: `delivered` once the
 * Notice is in a turn, `acted on` once a run whose conversation held it has settled cleanly.
 * The third status
 * the design document names, pending, is an id with no record, so nothing needs to write it
 * (2026-10-16-factory-stack.md, Notices). */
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

/** One record's line in the status file: an id, its status and when it was recorded. */
const recordLine = (id: string, status: RecordedStatus): string =>
	`${JSON.stringify({ id, status, at: Date.now() })}\n`;

/** Reads a positive whole number from the environment, or the fallback when it is missing or
 * malformed: an operator or a test can tighten the batch or the retry window without a code
 * change, and a typo never silences delivery. */
const readPositiveInt = (name: string, fallback: number): number => {
	const raw = process.env[name];

	if (!raw) {return fallback;}

	const parsed = Number(raw);

	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** Appends one record to the status file, so a status is never rewritten over one a reader
 * may be halfway through. */
const record = (statusFile: string, id: string, status: RecordedStatus): void => {
	appendFileSync(statusFile, recordLine(id, status));
};

/**
 * Records every Notice already in the file as `acted on` when the status file does not exist
 * yet, and makes the status file even when the Notice file has none. The first session after
 * the Factory is installed otherwise finds a pane's file holding months of Notices the earlier
 * reader delivered or the status check found, and an id with no record is pending, so every
 * one of them would start a turn again (fac-618). The file is written in one call with `wx`, so
 * a session that starts at the same moment as another makes no half-recorded file: whichever
 * writes first records every line it read, and the other finds the file already there.
 */
const markExistingActedOn = (statusFile: string, noticeFile: string): void => {
	if (existsSync(statusFile)) {return;}

	let contents = "";

	try {
		contents = readFileSync(noticeFile, "utf8");
	} catch {
		// No Notice file yet: the empty status file still says the pane has been taken.
	}

	const records = wholeLines(contents)
		.map((text) => recordLine(idOf(text), "acted on"))
		.join("");

	try {
		mkdirSync(dirname(statusFile), { recursive: true });
		writeFileSync(statusFile, records, { flag: "wx" });
	} catch {
		// Another session made it first, from the same lines; the next read goes on as before.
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
 * only on the timer `session_start` starts after it has taken the pane's Notices, so a
 * kept line is never in the file when the first-session recording reads it. A report
 * whose lines reached the file is in; one whose append failed keeps its claim for the
 * next read rather than losing the report.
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
 * Takes the accumulated file's lines and empties the file, claiming it the way
 * `drainClaimedFiles` claims every kept file, so a line written while its claim is
 * read waits in a fresh file for the person's next message rather than joining the
 * lines already handed over. Only the GM's session drains its file, so no second
 * session takes the same lines.
 */
const drainAccumulated = (accumulatedFile: string): Array<string> => {
	const { name, ext } = parse(accumulatedFile);
	const lines: Array<string> = [];

	drainClaimedFiles(accumulatedFile, `${name}${ext}`, (claimedLines) => {
		lines.push(...claimedLines);

		return true;
	});

	return lines;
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
const lockStaleMs = 60 * readEveryMs;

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
	const accumulatedFile = takeAccumulatedFile();

	// The turn the person's own message starts is handed the GM's accumulated events, and the
	// file is emptied as they are handed over. A run a Notice starts (messageType "custom")
	// is handed nothing, so the events keep waiting for the person rather than riding a
	// Notice turn, and they never start a turn of their own.
	pi.on("before_agent_start", async (event) => {
		if (!accumulatedFile || event.messageType !== "user") {return;}

		const lines = drainAccumulated(accumulatedFile);

		if (lines.length === 0) {return;}

		return {
			message: {
				customType: "accumulated",
				content: `Accumulated project events kept for you since the person last messaged you, handed to you with their message rather than delivered as Notices, emptying the file they waited in. They are background, not current state: read the board fresh before you act on them, and use a request between Project Managers among them when you order a new question against related ones.\n${lines.join("\n")}`,
				display: true,
			},
		};
	});
	let timer: NodeJS.Timeout | undefined;
	let statusFile = "";
	let lockFile = "";
	/** The ids this session has put in the conversation, so a Notice it sent is not sent
	 * again by a later read. */
	let sent = new Set<string>();
	/** The ids this session delivered in the run that is going on, which are `acted on` when
	 * that run settles cleanly, or kept for a later clean run when it does not. */
	let deliveredInRun: Array<string> = [];
	/** The ids this session delivered in runs that were aborted or ended in a provider error,
	 * still in the session's conversation, which are `acted on` when a later run of the same
	 * session settles without abort or error. A new session starts with none of its own, so only
	 * Notices this session's conversation holds are ever recorded. */
	let unsettled: Array<string> = [];
	/** Whether the run that is ending ended in a provider error, which pi's settled event does
	 * not say. */
	let runFailed = false;

	pi.on("session_start", async () => {
		if (timer) {clearInterval(timer);}

		timer = undefined;

		if (!noticeFile) {return;}

		statusFile = beside(noticeFile, ".status");
		lockFile = beside(noticeFile, ".lock");
		sent = new Set();
		deliveredInRun = [];
		unsettled = [];
		runFailed = false;
		markExistingActedOn(statusFile, noticeFile);

		// Every session refreshes the status file's write time at start, even when the
		// file already exists and there is nothing pending to record. bin/report-pm waits
		// for a status file written after it opened the Project Manager, so without this
		// a file an earlier session left would either end the wait at once (before the
		// fix) or never end it, because no record is written for an empty start.
		try {
			const now = new Date();
			utimesSync(statusFile, now, now);
		} catch {
			// No marker, so a report waits for the next read's records instead.
		}

		/**
		 * How many Notices one batch delivers at most: a session that restarts into a backlog,
		 * or one whose sends start succeeding after a failing stretch, wakes to a small batch
		 * instead of a turn for every stranded line at once (fac-1qi). The rest wait for later
		 * runs rather than being dropped, so nothing pending is lost, only paced.
		 */
		const maxPerRead = readPositiveInt("FACTORY_NOTICES_MAX_PER_READ", 3);

		/**
		 * How long a `delivered` record stays retryable: a Notice whose turn never settled
		 * stays at `delivered` so the next session retries it, but a delivery stranded days
		 * ago is a handled Notice whose retry already ran, and retrying it again replays work
		 * the Project Manager has done (fac-1qi). Past this window the record reads as
		 * `acted on`, and the reaping is written back so it stays reaped. A day keeps an
		 * overnight crash retryable while a days-old backlog never replays; the status check
		 * and the Asks list are the backstop for the rare Notice reaped before it was handled.
		 */
		const deliveredTtlMs = readPositiveInt("FACTORY_NOTICES_DELIVERED_TTL_MS", 24 * 60 * 60 * 1000);

		/** Delivers at most a small bounded batch of the oldest whole lines whose Notices are
		 * not yet `acted on`: the file is append-only, so file order is oldest first. One batch
		 * per run: while the run carrying the last batch has not settled, later reads deliver
		 * nothing, so a backlog paces itself one batch per turn instead of filling the queue
		 * with a turn for every stranded line at once (fac-1qi). A batch picked while the
		 * model-roles block stands is sent nowhere and recorded nowhere: it waits pending in
		 * the file until the roles are set, then a later read sends it (fac-as77.29.4). */
		const deliver = (): void => {
			// Kept reports move into the file before the batch is picked, whatever the
			// batch's state: they are pending Notices from here on, delivered under the
			// same pacing as any other.
			drainHeldReports(noticeFile);

			if (deliveredInRun.length > 0) {return;}

			const statuses = readStatuses(statusFile);
			let contents: string;

			try {
				contents = readFileSync(noticeFile, "utf8");
			} catch {
				// The file is the Run's to write; until it exists there is nothing to deliver.
				return;
			}

			const now = Date.now();

			for (const [id, entry] of statuses) {
				if (entry.status === "delivered" && now - entry.at > deliveredTtlMs) {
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

			const batch: Array<{ id: string; text: string }> = [];

			for (const text of wholeLines(contents)) {
				if (batch.length >= maxPerRead) {break;}

				const id = idOf(text);

				if (sent.has(id) || batch.some((entry) => entry.id === id) || statuses.get(id)?.status === "acted on")
					{continue;}

				batch.push({ id, text });
			}

			if (batch.length === 0) {return;}

			// Held while a role has no model: the batch stays pending in the file, unmarked,
			// until the read after the roles are set sends it (fac-as77.29.4).
			if (publishedMissingRoles().length > 0) {return;}

			for (const { id, text } of batch) {
				try {
					pi.sendMessage(
						{ customType: "notice", content: `Notice: ${text}`, display: true },
						{ triggerTurn: true, deliverAs: "followUp" },
					);
				} catch {
					// A send can fail while the session is shutting down; the next read tries
					// the same line again, because nothing says it was delivered.
					continue;
				}

				sent.add(id);
				deliveredInRun.push(id);
				record(statusFile, id, "delivered");
			}
		};

		timer = setInterval(() => {
			try {
				if (takeLock(lockFile)) {deliver();}
			} catch {
				// The next read picks up where this one stopped.
			}
		}, readEveryMs);
	});

	pi.on("session_shutdown", async () => {
		if (timer) {clearInterval(timer);}

		timer = undefined;
		releaseLock(lockFile);
	});

	// The run that carried a Notice has settled. A run that settles without abort or error has
	// held every Notice still in the session's conversation, so the ids it delivered join the ids
	// delivered in earlier runs of this session that were aborted or ended in a provider error,
	// and all of them are recorded as acted on. A run the Human aborts, or one that ends in a
	// provider error, keeps its ids for that later clean run instead, because the Notice's turn
	// never got an answer; so does one the process dies inside. A session that ends before any
	// later clean run leaves those Notices at delivered, so the session after it delivers them
	// again: at worst the Project Manager reads a Notice twice, which its instructions allow for,
	// and never none (fac-618, fac-c94). A new session starts with no unsettled ids, so its first
	// clean run records only what its own conversation held.
	pi.on("agent_end", async (event) => {
		// pi's settled event says only whether the run was aborted, so a provider's error is read
		// from the run's last assistant message.
		const replies = event.messages.filter((message) => message.role === "assistant");
		const last = replies.at(-1);
		runFailed = last?.role === "assistant" && last.stopReason === "error";
	});

	pi.on("agent_settled", async (event) => {
		const delivered = deliveredInRun;
		const failed = runFailed;
		deliveredInRun = [];
		runFailed = false;

		if (event.aborted || failed) {
			unsettled.push(...delivered.filter((id) => !unsettled.includes(id)));

			return;
		}

		const toRecord = [...unsettled, ...delivered];
		unsettled = [];

		for (const id of toRecord) {
			try {
				record(statusFile, id, "acted on");
			} catch {
				// No record, so the next session delivers the Notice again.
			}
		}
	});
}
