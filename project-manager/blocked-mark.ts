/**
 * blocked-mark: shows a Project Manager's herdr pane as blocked while its project has an
 * open Ask, so herdr, Heeler and archon-bar tell the Human he owes an answer without anyone
 * sending a message (fac-3mz.5, fac-3mz.9, the Epic's Spec fac-3mz).
 *
 * herdr takes a pi pane's state only from its own pi integration, which listens for pi's
 * `herdr:blocked` event. So this extension does not report the pane itself: it emits that
 * event with `active: true` and a label naming the open Ask, and the integration, which
 * keeps a count of the active blocks, reports the pane blocked under its own source and
 * keeps it blocked over working and idle until the count returns to zero (fac-3mz.9). The
 * mark therefore stays while the Project Manager works on an unrelated turn, which is
 * right: the Human still owes the answer.
 *
 * Blocked always means the Human owes an answer, so only an open Ask marks the pane: the
 * check asks `factory asks` for the open ones, and an answered Ask is left out by the
 * command itself. With no open Ask left the extension emits `active: false`. One lookup
 * runs at a time in a session: a check asked for while one runs starts nothing and is
 * answered by exactly one follow-up lookup when it ends, each lookup stops at 150 seconds,
 * each short call (a `herdr` call for the tab, and naming the other Manager through
 * bin/epic-owner-pane and bin/pm-pane) stops at 5 seconds so one that hangs cannot hold
 * back later lookups, and a failed or stopped lookup leaves the mark as it stood — save
 * that a chain of lookups ending in failure raises the mark from the newest good answer a
 * follow-up overtook, only ever raising it and never clearing it (fac-as77.141,
 * fac-as77.141.8).
 *
 * The mark runs only in a Manager's own session, which who.ts tells. When the session
 * ends or is replaced, the running lookup and short calls are stopped, a remembered
 * follow-up is dropped, and nothing is emitted afterwards, so a lookup's answer is
 * never used on a session that is gone (fac-as77.141.5).
 *
 * The tab gets a mark of its own beside the pane mark (fac-as77.20.1): herdr 0.9.5 draws no
 * state on a tab and has no setting for it, so while anyone sharing the tab waits this
 * extension renames its own herdr tab -- the tab HERDR_TAB_ID names -- so the label starts
 * with a hand-raised mark, ✋, keeping the tab's own name beside it, and renames it back
 * when no Ask is left waiting in the tab. The Human sees at a glance which
 * tab in a project's space waits on them, without opening it. A session naming no tab
 * renames nothing, and a herdr that fails or is missing changes nothing: the pane mark
 * above still rises and falls, and the Manager runs as it did before the tab mark.
 *
 * Only Asks this pane asked mark its pane. An Ask records the pane that asked it, and this pane
 * counts only its own: an Epic Manager's Ask blocks the Epic Manager's pane, not the
 * Project Manager's, so the Project Manager's view stays clean of minute-to-minute
 * questions (fac-as77.1.1). An Ask naming no
 * asking pane still counts, as every Ask did before asking panes were recorded;
 * `factory asks` names the project's Project Manager for such an Ask, so a list from the
 * current command leaves no Epic Manager counting another pane's old Ask.
 *
 * The tab mark is wider than the pane mark (fac-as77.179.7): an Epic Owner and its Epic
 * Manager share one tab, each under its own pane name (bin/pm-pane), so the tab keeps its
 * hand while either of them has an open Ask, and a Manager takes the hand off only when
 * the other Manager of the same Epic has none either. An Ask from another Epic's Manager,
 * or from the Project Manager in its own tab, holds nothing here.
 *
 * The mark is checked at four points: when a session starts, so a Manager brought back with a
 * question of its own open shows it before any turn; when a run starts (`agent_start`), so the Notice
 * that carries the Human's answer clears the mark; at the end of every model turn inside
 * the run (`turn_end`), so the mark clears when the Manager records the answer with
 * factory answer and appears when a new Ask is put in, instead of staying stale for the
 * whole working turn; and when the run settles (`agent_settled`), as the net for anything
 * the earlier checks missed. A check asks for a lookup and moves no mark itself: the mark
 * moves when the last lookup of the chain the check belongs to ends, so while lookups take
 * longer than turns it moves then, not when the turn that asked for it ends
 * (fac-as77.141.8). `turn_end` is the
 * cheapest point inside a run: one check per model turn, while checking every tool call's
 * end would run the command once per tool call, many per turn.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { programs, whoAmI } from "./who.ts";

/** The mark a blocked Manager's tab label starts with: a hand raised for the Human's attention (fac-as77.20.1). */
const WAITING_MARK = "✋";

/** The parts of an Ask the pane's label needs, as `factory asks --json` lists them. The
 * asking pane is the pane that asked it, or null when the Ask records none. */
type Ask = { bead: string; kind: string; question: string; asking_pane?: string | null };

/** A guard that checks a value is an object with readable fields before the reader reads them. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the pane's label reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one parsed Ask before the pane's label reads its Bead, kind and question. */
function isAsk(value: unknown): value is Ask {
	if (!isObject(value)) {
		return false;
	}

	if (!("bead" in value && "kind" in value && "question" in value)) {
		return false;
	}

	if (!isString(value.bead) || !isString(value.kind) || !isString(value.question)) {
		return false;
	}

	// The asking pane may be absent, as in a list written before asking panes were recorded,
	// or null when no pane is recorded: neither counts against the Ask.
	return !("asking_pane" in value) || value.asking_pane === null || isString(value.asking_pane);
}

/** A guard that checks the parsed `factory asks --json` answer before the mark reads it as an Ask list. */
function isAskList(value: unknown): value is Array<Ask> {
	return Array.isArray(value) && value.every(isAsk);
}

/** The milliseconds the environment names under `name`, or `fallback` when it names no
 * positive number. Read at each call, so a test can shorten one session, the way
 * pane-name's interval is named. */
function millisecondsFromEnv(name: string, fallback: number): number {
	const raw = Number(process.env[name]);

	return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/** How long one lookup may run before it is stopped, in milliseconds: 150 seconds, longer
 * than `factory asks`' own whole-command limit for one project, so the command's limit
 * ends a slow lookup first and this one only stops a command that never answers at all. */
const lookupTimeoutMs = (): number => millisecondsFromEnv("FACTORY_BLOCKED_MARK_TIMEOUT_MS", 150_000);

/** How long one short call for the tab (a `herdr` call, and naming the counterpart through
 * bin/epic-owner-pane and bin/pm-pane) may run before it is stopped, in milliseconds:
 * 5 seconds. These run inside the one-lookup-at-a-time loop, so a call that never answers
 * would otherwise hold that loop — and every later check for an answer given meanwhile —
 * for the rest of the session. */
const shortCallTimeoutMs = (): number => millisecondsFromEnv("FACTORY_BLOCKED_MARK_SHORT_CALL_TIMEOUT_MS", 5000);

/**
 * The project's open Asks, or undefined when `factory` could not answer in time. A `factory`
 * that fails, is missing, is stopped at the lookup limit or answers with something other
 * than the Asks list leaves the mark alone, so a turn ends as it did before and a standing
 * mark is never cleared on a guess.
 *
 * The command runs without a shell and its answer comes back to a callback, never by
 * waiting on it, so pi's own turn is not held up for the length of the call.
 */
function openAsks(repo: string, signal: AbortSignal): Promise<Array<Ask> | undefined> {
	return new Promise((resolve) => {
		execFile(
			"factory",
			["asks", "--project", repo, "--open", "--json"],
			{ encoding: "utf8", timeout: lookupTimeoutMs(), signal },
			(error, stdout) => {
				if (error) {return resolve(undefined);}

				let asks: Array<Ask> | undefined;

				try {
					const parsed: unknown = JSON.parse(stdout);

					asks = isAskList(parsed) ? parsed : undefined;
				} catch {
					asks = undefined;
				}

				resolve(asks);
			},
		);
	});
}

/** What the Human owes, in herdr's words for the pane: the Ask's Bead, its kind and its
 * question. With several open, the first listed is the one named, as a gate comes first. */
const askLabel = (ask: Ask): string => `${ask.bead} ${ask.kind}: ${ask.question}`;

/**
 * One short local call's stdout, or undefined when it is missing, fails, or runs past its
 * limit (`shortCallTimeoutMs`) and is stopped: a stopped call reads exactly like a failed one.
 */
function shortOutput(command: string, args: Array<string>, signal: AbortSignal, cwd?: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve(undefined);

			return;
		}

		execFile(command, args, { cwd, encoding: "utf8", timeout: shortCallTimeoutMs(), signal }, (error, stdout) => {
			if (error) {return resolve(undefined);}

			resolve(stdout);
		});
	});
}

/** The tab's current label, or undefined when herdr could not answer. */
async function tabLabel(tabId: string, signal: AbortSignal): Promise<string | undefined> {
	const stdout = await shortOutput("herdr", ["tab", "get", tabId], signal);

	if (stdout === undefined) {return undefined;}

	try {
		const parsed: unknown = JSON.parse(stdout);

		if (!isObject(parsed) || !("result" in parsed) || !isObject(parsed.result)) {return undefined;}

		if (!("tab" in parsed.result) || !isObject(parsed.result.tab)) {return undefined;}

		if (!("label" in parsed.result.tab)) {return undefined;}

		const label: unknown = parsed.result.tab.label;

		return isString(label) ? label : undefined;
	} catch {
		return undefined;
	}
}

/** Names the tab `label`, resolving when herdr answers or fails. */
async function renameTab(tabId: string, label: string, signal: AbortSignal): Promise<void> {
	await shortOutput("herdr", ["tab", "rename", tabId, label], signal);
}

/** The tab label with any waiting mark taken off: the tab's own name, as it was without the mark. */
function ownTabLabel(label: string): string {
	if (label === WAITING_MARK) {return "";}

	return label.startsWith(`${WAITING_MARK} `) ? label.slice(WAITING_MARK.length + 1) : label;
}

/** The tab label as it reads while the hand is up: the waiting mark first, the tab's own name beside it. */
function markedTabLabel(label: string): string {
	const own = ownTabLabel(label);

	return own ? `${WAITING_MARK} ${own}` : WAITING_MARK;
}

/**
 * Puts the waiting mark on this session's tab label while anyone sharing the tab waits,
 * and takes it off when none does, keeping the rest of the label as it was. The label is read from
 * herdr each time, so a name the Human gave the tab by hand is the name kept beside the
 * mark. A session naming no tab and a herdr that cannot be reached leave the tab
 * alone, so the pane mark is never held up by the tab.
 */
async function syncTabMark(waiting: boolean, signal: AbortSignal): Promise<void> {
	const tabId = process.env.HERDR_TAB_ID;

	if (!tabId) {return;}

	const label = await tabLabel(tabId, signal);

	if (label === undefined) {return;}

	const wanted = waiting ? markedTabLabel(label) : ownTabLabel(label);

	if (wanted === label) {return;}

	// No own name is left to restore: renaming to an empty label would leave herdr
	// naming the tab, so the mark alone is left standing rather than guessed at.
	if (!wanted) {return;}

	// A rename herdr refused is simply read again at the next check, which re-reads
	// the label and so tries the wanted one again rather than forgetting it.
	await renameTab(tabId, wanted, signal);
}

export default function blockedMark(pi: ExtensionAPI): void {
	// Who this session is, by the one reader every extension asks (who.ts): its pane name,
	// its role and its Epic, when it is a Manager's own session.
	const who = whoAmI();

	// A session outside herdr has no pane to mark. An agent a Manager sent has its Manager's
	// pane, whose mark is the Manager's own to keep.
	if (!process.env.HERDR_PANE_ID || who.kind === "helper") {return;}

	/** This session's pane name, when it is a Manager's: the pane its Asks are read against. */
	const ownPane = who.kind === "manager" ? who.label : undefined;
	/** The role sharing this session's tab, for an Epic Owner or Epic Manager: the other of
	 * the pair, by who.ts's role. Undefined for any other session, which shares its tab with
	 * no second Manager. */
	const otherRole = who.kind === "manager" && who.role === "eo" ? "em" : who.kind === "manager" && who.role === "em" ? "eo" : undefined;
	/** The Epic this session leads, when it leads one, by who.ts. */
	const ownEpic = who.kind === "manager" ? who.epic : "";
	/** The counterpart label already named, by the folder it was asked from: bin/pm-pane
	 * names it once for a folder and the answer stands for the session. A failure to name
	 * one caches nothing, so the next check asks again, as a refused tab rename is retried
	 * at the next check. */
	let counterpartNamed: { repo: string; label: string } | undefined;

	/** The exact pane name of the other Manager sharing this tab, from bin/pm-pane -- the one
	 * place that knows the label grammar, hashed long form included -- asked with this Epic's
	 * main checkout (bin/epic-owner-pane --main-checkout, run in the session's folder), the
	 * role the other way round and this session's Epic. Undefined when this session shares
	 * its tab with no second Manager or leads no Epic, so no Ask can be the counterpart's.
	 * Null when the name could not be read -- either program missing, failing or stopped at
	 * its limit -- which is not word that nobody waits: the caller leaves the tab as it
	 * stands then, and the next check asks again. */
	async function counterpartLabel(repo: string, signal: AbortSignal): Promise<string | undefined | null> {
		if (otherRole === undefined || ownEpic === "") {return undefined;}

		if (counterpartNamed?.repo === repo) {return counterpartNamed.label;}

		const mainNamed = await shortOutput(join(programs(), "epic-owner-pane"), ["--main-checkout"], signal, repo);
		const main = mainNamed?.split("\n")[0]?.trim();

		if (!main) {return null;}

		const named = await shortOutput(join(programs(), "pm-pane"), [main, ownEpic, otherRole], signal);
		const first = named?.split("\n")[0]?.trim();

		if (!first) {return null;}

		counterpartNamed = { repo, label: first };

		return first;
	}

	/** Whether the extension has told herdr's integration the pane is blocked, so the
	 * integration's count is raised once and lowered once. */
	let marked = false;
	/** Whether a lookup loop is running, so checks never stack lookups on each other. */
	let checking = false;
	/** The repo a check asked for while a lookup ran, or null when none did: however many
	 * checks ask while one lookup runs, exactly one follow-up lookup runs when it ends. */
	let pendingRepo: string | null = null;
	/** Whether this session has ended or been replaced, so nothing is started, followed
	 * up or emitted on its context afterwards: pi invalidates the captured pi object
	 * at replacement, and emitting on it throws, which is what crashed a helper whose
	 * lookup answered after its session ended (fac-as77.141.5). pi calls this factory
	 * again for every session, so it is never set back. */
	let ended = false;
	/** Stops the latest lookup loop's commands when the session ends, so no lookup or
	 * herdr process is left behind. One per loop, not one per session: Node keeps the
	 * abort listener of a command that never started, so a missing `factory` would add
	 * one to a session-long signal at every check. */
	let running: AbortController | null = null;

	/** Moves the pane and tab marks to what one answered lookup read. An undefined answer
	 * — a lookup that failed or was stopped at its limit — moves nothing. The pane mark follows
	 * this pane's own Asks; the tab mark also stands for the other Manager sharing the tab
	 * (fac-as77.179.7). With `raiseOnly`, an answer with no Ask waiting in the tab also moves
	 * nothing: it is the kept answer of a chain ending in failure, which may be older than a
	 * new question, so it may raise either mark but must never clear one and hide that question
	 * (fac-as77.141.8). An answer whose other Manager could not be named moves the pane mark
	 * and then leaves the tab as it stands, for the same reason. */
	async function applyAsks(asks: Array<Ask> | undefined, repo: string, signal: AbortSignal, raiseOnly = false): Promise<void> {
		if (asks === undefined || signal.aborted) {return;}

		// This pane's own Asks: the ones it asked, read against the pane name its session
		// started with. Another pane's Asks wait on the Human in that pane, not this one. An
		// Ask naming no asking pane, or a session naming no pane, keeps the old count of every
		// open Ask in the project.
		const ownAsks = ownPane
			? asks.filter((ask) => ask.asking_pane === null || ask.asking_pane === undefined || ask.asking_pane === ownPane)
			: asks;

		if (ownAsks.length > 0) {
			if (!marked) {
				marked = true;
				pi.events.emit("herdr:blocked", { active: true, label: askLabel(ownAsks[0]) });
			}

			// This pane's own Ask already holds the tab's hand up, so the other Manager's name
			// cannot matter here and is not asked for. The tab mark follows the pane mark, but
			// never holds it up: it is placed after the event above, and a tab herdr cannot
			// reach leaves the pane mark standing.
			await syncTabMark(true, signal);

			return;
		}

		if (!raiseOnly && marked) {
			marked = false;
			pi.events.emit("herdr:blocked", { active: false });
		}

		// No tab to sync, so the other Manager's name cannot matter either.
		if (!process.env.HERDR_TAB_ID) {return;}

		// The other Manager of this pane's tab, where it has one: its open Asks hold the tab's
		// hand up here too, although they mark no pane in this session. Asked after the pane
		// mark above, so naming it never holds that mark up; the answer is cached per folder.
		const counterpart = await counterpartLabel(repo, signal);

		if (signal.aborted) {return;}

		// The name could not be read: that is not word that nobody waits in this tab, so the
		// tab is left exactly as it stands, as a failed lookup leaves both marks.
		if (counterpart === null) {return;}

		const waitingInTab = counterpart !== undefined && asks.some((ask) => ask.asking_pane === counterpart);

		if (raiseOnly && !waitingInTab) {return;}

		// Syncing to no hand takes a mark left from before a restart off as well, because the
		// label is read from herdr each time.
		await syncTabMark(waitingInTab, signal);
	}

	/** Runs lookups one at a time until no check was asked for meanwhile. A check asked
	 * for while a lookup runs is remembered in `pendingRepo`, and exactly one follow-up
	 * lookup runs when the current one ends, however many were asked for: that later
	 * check is the later truth about the project, so an answer a follow-up has overtaken
	 * moves no mark while that follow-up is still to run. It is kept, though — the newest
	 * good answer overtaken replaces any kept before it and a failed lookup replaces none
	 * — and when the chain ends in a failure the kept answer raises the mark, never
	 * clearing it, so an open Ask just read is not lost until the next check an idle
	 * Manager may never ask for. A chain ending in a good answer uses that answer alone
	 * (fac-as77.141, fac-as77.141.8). */
	async function runChecks(firstRepo: string): Promise<void> {
		let repo = firstRepo;
		const controller = new AbortController();
		running = controller;
		let overtakenAsks: Array<Ask> | undefined;

		try {
			for (;;) {
				const asks = await openAsks(repo, controller.signal);

				if (pendingRepo !== null) {
					// A follow-up is already asked for: keep the newest good answer it
					// overtook without moving the mark on it yet.
					if (asks !== undefined) {overtakenAsks = asks;}
				} else if (asks !== undefined) {
					// This answer is applied, so it alone stands: drop any answer a
					// follow-up overtook before it, before the await, because a check
					// arriving while the apply's tab update runs must not revive that
					// older answer when its own follow-up then fails (fac-as77.141.8).
					overtakenAsks = undefined;
					await applyAsks(asks, repo, controller.signal);
				} else if (overtakenAsks !== undefined) {
					// The chain ends in failure: the kept answer may only raise the mark.
					await applyAsks(overtakenAsks, repo, controller.signal, true);
				}

				if (pendingRepo === null) {break;}

				repo = pendingRepo;
				pendingRepo = null;
			}
		} finally {
			checking = false;
		}
	}

	/** Starts a lookup unless one is running, when the check is remembered for the one
	 * follow-up lookup instead of starting another beside it. A helper does no lookup,
	 * touches no mark or tab, and adds no lookup beside its Manager's own. */
	function check(ctx: ExtensionContext): void {
		if (ended) {return;}

		if (checking) {
			pendingRepo = ctx.cwd;

			return;
		}

		checking = true;
		void runChecks(ctx.cwd);
	}

	// pi waits for this handler before it invalidates the captured pi object, so
	// stopping here is the last point a running lookup can be stopped without its
	// answer being used on a stale context afterwards.
	pi.on("session_shutdown", () => {
		ended = true;
		pendingRepo = null;
		running?.abort();
	});

	// Each handler starts the check and returns at once: pi waits for every handler before a
	// session opens or a turn starts or ends, so awaiting the command here would hold it up.
	pi.on("session_start", (_event, ctx) => {
		check(ctx);
	});
	pi.on("agent_start", (_event, ctx) => {
		check(ctx);
	});
	pi.on("turn_end", (_event, ctx) => {
		check(ctx);
	});
	pi.on("agent_settled", (_event, ctx) => {
		check(ctx);
	});
}
