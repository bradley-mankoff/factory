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
 * command itself. With no open Ask left the extension emits `active: false`.
 *
 * Only Asks this pane asked mark it. An Ask records the pane that asked it, and this pane
 * counts only its own: an Epic Manager's Ask blocks the Epic Manager's pane, not the
 * Project Manager's, so the Project Manager's view stays clean of minute-to-minute
 * questions (fac-as77.1.1). An Ask naming no
 * asking pane still counts, as every Ask did before asking panes were recorded;
 * `factory asks` names the project's Project Manager for such an Ask, so a list from the
 * current command leaves no Epic Manager counting another pane's old Ask.
 *
 * The mark is checked at three points: when a run starts (`agent_start`), so the Notice
 * that carries the Human's answer clears the mark at once; at the end of every model turn
 * inside the run (`turn_end`), so the mark clears within moments of the Manager recording
 * the answer with factory answer and appears within moments of a new Ask being put in,
 * instead of staying stale for the whole working turn; and when the run settles
 * (`agent_settled`), as the net for anything the earlier checks missed. `turn_end` is the
 * cheapest point inside a run: one check per model turn, while checking every tool call's
 * end would run the command once per tool call, many per turn.
 */
import { execFile } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The parts of an Ask the pane's label needs, as `factory asks --json` lists them. The
 * asking pane is the pane that asked it, or null when the Ask records none. */
type Ask = { bead: string; kind: string; question: string; asking_pane?: string | null };

/** A guard that checks a parsed field before the pane's label reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one parsed Ask before the pane's label reads its Bead, kind and question. */
function isAsk(value: unknown): value is Ask {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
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

/**
 * The project's open Asks, or undefined when `factory` could not answer. A `factory` that
 * fails, is missing or answers with something other than the Asks list leaves the mark
 * alone, so a turn ends as it did before and a standing mark is never cleared on a guess.
 *
 * The command runs without a shell and its answer comes back to a callback, never by
 * waiting on it, so pi's own turn is not held up for the length of the call.
 */
function openAsks(repo: string): Promise<Array<Ask> | undefined> {
	return new Promise((resolve) => {
		execFile(
			"factory",
			["asks", "--project", repo, "--open", "--json"],
			{ encoding: "utf8" },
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

export default function blockedMark(pi: ExtensionAPI): void {
	// A session outside herdr has no pane to mark, and herdr's integration is not loaded.
	if (!process.env.HERDR_PANE_ID) {return;}

	/** Whether the extension has told herdr's integration the pane is blocked, so the
	 * integration's count is raised once and lowered once. */
	let marked = false;
	/** The number of the newest check, so an answer overtaken by a later one is dropped. */
	let newestCheck = 0;

	async function check(repo: string): Promise<void> {
		const thisCheck = ++newestCheck;
		const asks = await openAsks(repo);

		// A later check has begun: its read is the later truth about the project, so this
		// one's answer, which may already be stale, must not move the mark.
		if (thisCheck !== newestCheck) {return;}

		if (asks === undefined) {return;}

		// This pane's own Asks: the ones it asked, read against the pane name its session
		// started with. Another pane's Asks wait on the Human in that pane, not this one. An
		// Ask naming no asking pane, or a session naming no pane, keeps the old count of every
		// open Ask in the project.
		const ownPane = process.env.FACTORY_PM_AGENT;
		const ownAsks = ownPane
			? asks.filter((ask) => ask.asking_pane == null || ask.asking_pane === ownPane)
			: asks;

		if (ownAsks.length > 0) {
			if (marked) {return;}
			marked = true;
			pi.events.emit("herdr:blocked", { active: true, label: askLabel(ownAsks[0]) });
		} else if (marked) {
			marked = false;
			pi.events.emit("herdr:blocked", { active: false });
		}
	}

	// All three handlers start the check and return at once: pi waits for every handler
	// before a turn starts or ends, so awaiting the command here would hold up the turn and
	// pi's own reports to herdr.
	pi.on("agent_start", (_event, ctx) => {
		void check(ctx.cwd);
	});
	pi.on("turn_end", (_event, ctx) => {
		void check(ctx.cwd);
	});
	pi.on("agent_settled", (_event, ctx) => {
		void check(ctx.cwd);
	});
}
