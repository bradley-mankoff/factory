/**
 * ask-reminder: a Manager that ends its turn with a question to the person in prose and no
 * Ask put in during that turn is reminded, once, to put the question in as an Ask
 * (fac-mre8.36).
 *
 * A Manager's pane once ended its turn asking, in prose, whether it should delete the
 * 351 GB of official files already on the T7, with no `factory ask` behind it: no Ask
 * existed, the pane showed done, and the phone was never alerted. The Manager's
 * instructions already require every question that waits on the person to go in with
 * `factory ask` first and be shown in full once (project-manager/shared.md); this
 * extension is the mechanical backstop for the turn that forgets.
 *
 * The check runs when a run settles (`agent_settled`), the point pi has finished the
 * turn for good. It reads the run's final assistant message from `agent_end`, the way
 * the Notices reader reads whether that run ended in a provider error: a run the Human
 * aborted, or one that ended in an error, is left alone, because its ending is not a
 * question put to the person. What the run did is read from its tool calls: a bash call
 * that runs `factory ask` puts the turn in the clear, whatever its final message says.
 * When the final message's last paragraph contains a question mark and no such call
 * ran, the extension sends one follow-up message of its own, shown in the pane: REMINDER,
 * below. It has the Manager record a question that waits on the person, and print it only
 * where that final message did not show it in full, because the person has already read
 * that message. The last paragraph is read for a question mark anywhere in it, not only
 * as its final character: the pm-alexandria incident ended "Should I delete the 351 GB
 * ...? ... Suggested: yes.", which a final-character test would have missed.
 *
 * One ending needs no reminder: a program put the question in as an Ask in this
 * Manager's own name and the Manager's message shows that waiting question whole, as
 * its instructions tell it to when a Notice says so (fac-as77.211.1). The open Asks
 * are read with `factory asks --project <folder> --json`, the lookup the close
 * backstop below already shares; the comparison ignores line breaks, spacing and
 * Markdown marks. Any other question still earns the reminder, also while one waits
 * in its own name or in another Manager's, and where the open Asks cannot be read the
 * reminder fires as it did before this reading.
 *
 * The follow-up starts a run of its own, and that run is not reminded again: one reminder
 * per question-ending turn, never a loop of reminders chasing a Manager that repeats its
 * question. A later turn from the person, or from a Notice, is reminded as any other is.
 *
 * A second backstop watches the closes a Manager makes by hand (fac-as77.126.2). When a
 * bash command closes a Bead — `bd close`, or `bd update ... --status closed` — and
 * `factory asks --json` for the Manager's folder lists that Bead as answered, one line
 * is added to the command's output in the Manager's own conversation: the Bead still
 * carries an answered Ask of that kind, run `factory acted <bead id>` once the answer
 * has been acted on, and until then `factory asks` keeps listing it. The Manager learns
 * it in the turn that closed the Bead, and can clear the Ask in the same turn. Nothing
 * is refused, blocked or cleared for it, and nothing infers that an answer was acted
 * on: only `factory acted` marks that. An ordinary close of a Bead with no answered
 * Ask stays quiet, and when the answered list cannot be read or fails, the command's
 * output is unchanged. The list lookup keeps its 5-second limit and shares a lookup
 * already running for the same folder, so closes finishing together start one
 * (fac-as77.141).
 *
 * Only a Manager's session is read, the way the other Manager extensions tell one apart:
 * a Run's agent inherits the Manager's name but carries `WORKFLOW_ID`, and a plain pi
 * session has no Manager name at all (`FACTORY_PM_AGENT`, which the launchers export).
 * The GM exports `FACTORY_PM_AGENT=gm` and shares the Managers' pi folder, but per
 * GLOSSARY.md the GM is the agent over all of a Mac's Project Managers; `factory ask` is
 * machinery for Managers, not a command the GM uses, so its session is left alone.
 * A question the run was in the middle of asking its tools, or one buried before the
 * last paragraph, is not the ending this backstop reads: the mechanical shape is a
 * final message whose last paragraph asks a question.
 */
import { execFile } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { whoAmI } from "./who.ts";

/** The one follow-up a question-ending turn with no Ask earns. */
const REMINDER =
	"Your last message asked the person a question, and that turn put in no Ask. If the question does not wait on the person, go on. If it does, put it in with factory ask. The person has already read your last message: where it shows the question in full, do not print the question again, and end with one short line that says it waits for an answer. Only where it does not, show the question in full now.";

/** A guard that checks a value is an object with readable fields before the reminder reads them. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the reminder reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one parsed message part before the reminder reads its text. */
function isTextPart(value: unknown): value is { type: string; text: string } {
	if (!isObject(value)) {
		return false;
	}

	if (!("type" in value) || !("text" in value)) {
		return false;
	}

	return value.type === "text" && isString(value.text);
}

/** An agent message as the reminder reads it: its role fixes it, its content stays parsed. */
type ContextMessage = { readonly role: string; readonly content?: unknown };

/** The text an assistant message carries, the way the Scout gate reads a message. */
function textOf(message: ContextMessage): string {
	const content: unknown = message.content;

	if (content === undefined) {
		return "";
	}

	if (isString(content)) {
		return content;
	}

	if (!Array.isArray(content)) {
		return "";
	}

	return content.filter(isTextPart).map((part) => part.text).join("\n");
}

/**
 * Whether a final message's last paragraph carries a question mark. A trailing suggested
 * answer, closing emphasis or quoting after the mark does not hide the question. A
 * question earlier in the message, with another paragraph after it, is not the ending.
 */
export function lastParagraphHasQuestionMark(text: string): boolean {
	const paragraphs = text.trim().split(/\n\s*\n/);
	const last = (paragraphs.at(-1) ?? "").trim();

	return last.includes("?");
}

/**
 * The words of each part of a shell command, parts split on `;`, `&`, `|` and newlines.
 * A token's surrounding quotes are taken off and `VAR=value` assignments are left out,
 * so the first word left is the program a part runs. What a part runs inside another
 * shell expression, such as `$(...)` or `bash -c "..."`, is not seen: a command hidden
 * that way gets at most a needless reminder, which is harmless.
 */
function shellParts(command: string): Array<Array<string>> {
	return command.split(/[;&|\n]+/).map((part) =>
		part
			.trim()
			.split(/\s+/)
			.map((token) => token.replaceAll(/^["']+|["']+$/g, ""))
			.filter((token) => token !== "" && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)),
	);
}

/** The program a part of a shell command runs: its first word without any path. */
function programOf(words: Array<string>): string {
	return words[0]?.split("/").pop() ?? "";
}

/**
 * Whether a shell command runs `factory ask`: one of its parts runs the `factory`
 * program with `ask` first, through any path, after any `VAR=value` assignments.
 * Listing the Asks (`factory asks`), or naming the command in a sentence an `echo`
 * prints, runs no Ask in.
 */
export function runsFactoryAsk(command: string): boolean {
	for (const words of shellParts(command)) {
		if (words.length >= 2 && programOf(words) === "factory" && words[1] === "ask") {
			return true;
		}
	}

	return false;
}

/** The global `bd` flags whose value is the word after them, so the subcommand a part
 * names is the first word after them that is no flag and no flag's value. */
const BD_FLAGS_WITH_VALUE = new Set([
	"-C",
	"--directory",
	"--actor",
	"--database",
	"--db",
	"--dolt-auto-commit",
	"--mem-profile",
]);

/**
 * Whether a shell command closes a Bead: one of its parts runs the `bd` program,
 * through any path or global flags such as `bd -C <repo> close`, with `close` as its
 * subcommand, or with `update` and `--status closed` or `--status=closed` among its
 * words. Naming `bd close` in a sentence an `echo` prints closes nothing.
 */
export function closesBead(command: string): boolean {
	for (const words of shellParts(command)) {
		if (programOf(words) !== "bd") {continue;}

		let index = 1;

		while (index < words.length) {
			const word = words[index];

			if (word === "close") {return true;}

			if (word === "update") {
				for (let rest = index + 1; rest < words.length; rest += 1) {
					if (words[rest] === "--status=closed") {return true;}

					if (words[rest] === "--status" && words[rest + 1] === "closed") {return true;}
				}

				break;
			}

			if (word.startsWith("-")) {
				index += word.includes("=") || !BD_FLAGS_WITH_VALUE.has(word) ? 1 : 2;
				continue;
			}

			break;
		}
	}

	return false;
}

/** One Ask as `factory asks --json` lists it, as far as the close notice and the
 * waiting-question check read it: its Bead, kind and status always, and its question
 * and asking pane where the list gave them. Under PLAIN_WORDS=on its `question` is the
 * version he was shown and `original` is what the Manager wrote, which is what the
 * waiting-question check compares a Manager's own message against. */
export type ListedAsk = {
	bead: string;
	kind: string;
	status: string;
	question?: string;
	original?: string;
	asking_pane?: string | null;
};

/**
 * The answered Asks a shell command names: a command that closes no Bead names none,
 * and an Ask is named only when its Bead's id stands in the command as a whole word —
 * not flanked by a letter, digit, hyphen, dot or underscore, so `fac-12` and a child
 * Bead's `fac-1.2` do not name `fac-1`. One Ask per Bead, in the list's order.
 */
export function answeredAsksNamed(command: string, asks: Array<ListedAsk>): Array<ListedAsk> {
	if (!closesBead(command)) {return [];}

	const named: Array<ListedAsk> = [];
	const seen = new Set<string>();

	for (const ask of asks) {
		if (ask.status !== "answered" || seen.has(ask.bead)) {continue;}

		const escaped = ask.bead.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

		if (new RegExp(`(?<![A-Za-z0-9._-])${escaped}(?![A-Za-z0-9._-])`).test(command)) {
			seen.add(ask.bead);
			named.push(ask);
		}
	}

	return named;
}

/** A guard that checks one parsed Ask before the close notice reads its Bead, kind and
 * status, and before the waiting-question check reads its question and asking pane,
 * where the list gave them as strings or, for the pane, as nothing. */
function isListedAsk(value: unknown): value is ListedAsk {
	if (!isObject(value) || !("bead" in value && "kind" in value && "status" in value)) {
		return false;
	}

	if (!isString(value.bead) || !isString(value.kind) || !isString(value.status)) {return false;}

	if ("question" in value && value.question !== undefined && !isString(value.question)) {return false;}

	if ("original" in value && value.original !== undefined && !isString(value.original)) {return false;}

	if (
		"asking_pane" in value &&
		value.asking_pane !== undefined &&
		value.asking_pane !== null &&
		!isString(value.asking_pane)
	) {
		return false;
	}

	return true;
}

/**
 * One message or question as the waiting-question comparison reads it, ignoring line
 * breaks, spacing and Markdown marks: quote bars come off each line, emphasis and
 * code marks (`*`, `_`, backtick, `~`, `>`) come out wherever they stand, and heading
 * marks and bullet marks (`-` or `+`) come out as tokens wherever they stand, not only
 * at a line's start, so a dash written on one line compares equal to the same dash
 * broken across lines. Numbers are words and stay: a list written with its numbers in
 * both texts compares equal however the lines break or the numbers are bolded, and a
 * question differing in a number is a different question. Every run of whitespace
 * becomes one space, and the words themselves are kept as they stand.
 */
function comparableWords(text: string): string {
	const lines = text.split("\n").map((line) => {
		let rest = line.trim();

		while (rest.startsWith(">")) {rest = rest.slice(1).trim();}

		return rest;
	});

	return lines
		.join(" ")
		.replaceAll(/[*_`~>]/g, "")
		.replaceAll(/(^|\s)#{1,6}\s+/g, "$1")
		.replaceAll(/(^|\s)[-+]\s+/g, "$1")
		.replaceAll(/\s+/g, " ")
		.trim();
}

/**
 * Whether a final message shows whole an Ask that still waits in this Manager's own
 * name: an open Ask whose asking pane is the Manager's label, whose question stands
 * whole in the message once line breaks, spacing and Markdown marks are ignored, and
 * no other question stands in the message's last paragraph, the ending this extension
 * judges. A question mark in an earlier paragraph does not hide it, and a lead-in
 * before the question in that paragraph does not either; part of the question, a
 * different question in the last paragraph, an answered Ask, or one asked by another
 * Manager or by no named Manager is not this Manager's own waiting question shown.
 */
export function showsOwnWaitingQuestion(message: string, asks: Array<ListedAsk>, ownLabel: string): boolean {
	if (!ownLabel) {return false;}

	const shown = comparableWords(message);

	if (!shown) {return false;}

	const paragraphs = message.trim().split(/\n\s*\n/);
	let rest = comparableWords(paragraphs.at(-1) ?? "");
	let matched = false;

	for (const ask of asks) {
		if (ask.status !== "open" || ask.asking_pane !== ownLabel || ask.question === undefined) {continue;}

		const waiting = comparableWords(ask.original ?? ask.question);

		if (!waiting || !shown.includes(waiting)) {continue;}

		matched = true;

		if (rest.includes(waiting)) {
			rest = rest.replace(waiting, " ");
		} else if (rest && waiting.endsWith(rest)) {
			// The last paragraph is the waiting question's tail alone, its head standing in
			// the paragraphs before it: its question mark is the waiting question's own.
			rest = "";
		}
	}

	return matched && !rest.includes("?");
}

/** The lookup running for each folder, so closes finishing together share one `factory
 * asks` lookup instead of starting one each; each caller still reads the one answer
 * for its own notice line. An entry stands only while its lookup runs. */
const runningAsksLookups = new Map<string, Promise<Array<ListedAsk> | undefined>>();

/**
 * The project's Asks, or undefined when `factory` could not answer in time: a `factory`
 * that fails, is missing or answers with something other than the Asks list leaves the
 * command's output unchanged, so the close goes through exactly as it did before. An
 * entry that is not an Ask as listed is dropped and the rest are still read, so one
 * malformed entry silences neither the close notice nor this lookup. A lookup already
 * running for the same folder is shared, never started twice.
 */
function listedAsks(repo: string): Promise<Array<ListedAsk> | undefined> {
	const running = runningAsksLookups.get(repo);

	if (running) {return running;}

	const lookup = new Promise<Array<ListedAsk> | undefined>((resolve) => {
		execFile("factory", ["asks", "--project", repo, "--json"], { encoding: "utf8", timeout: 5000 }, (error, stdout) => {
			if (error) {return resolve(undefined);}

			let asks: Array<ListedAsk> | undefined;

			try {
				const parsed: unknown = JSON.parse(stdout);

				asks = Array.isArray(parsed) ? parsed.filter(isListedAsk) : undefined;
			} catch {
				asks = undefined;
			}

			resolve(asks);
		});
	}).finally(() => {
		runningAsksLookups.delete(repo);
	});

	runningAsksLookups.set(repo, lookup);

	return lookup;
}

/** The one line a close of a Bead still carrying an answered Ask adds to the command's output. */
const closeNotice = (ask: ListedAsk): string =>
	`${ask.bead} still carries an answered ${ask.kind} Ask: once you have acted on that answer, run factory acted ${ask.bead}; until you act and run that command, factory asks keeps listing it.`;

/** The label of the Manager this session is, where it is one that asks for a project, else "":
 * the GM is not one, because it sits over them and puts no Ask. */
const askingManager = (): string => {
	const who = whoAmI();

	return who.kind === "manager" && who.role !== "gm" ? who.label : "";
};

export default function askReminder(pi: ExtensionAPI): void {
	/** Whether the run going on ran `factory ask`, from its bash tool calls. */
	let askedThisRun = false;
	/** The text of the run's final assistant message, as `agent_end` reported it. */
	let finalText = "";
	/** Whether the run ended in a provider error, which pi's settled event does not say. */
	let runFailed = false;
	/** Whether the run going on is the reminder's own follow-up, which is never reminded again. */
	let runIsReminder = false;
	/** Whether the next run to start is the reminder's follow-up. */
	let nextRunIsReminder = false;

	/** Clears what the next run reads, for a run that ended however it ended. */
	const resetRun = (): void => {
		askedThisRun = false;
		finalText = "";
		runFailed = false;
		runIsReminder = false;
	};

	pi.on("session_start", async () => {
		nextRunIsReminder = false;
		resetRun();
	});

	pi.on("agent_start", async () => {
		resetRun();
		runIsReminder = nextRunIsReminder;
		nextRunIsReminder = false;
	});

	pi.on("tool_call", async (event) => {
		if (!askingManager() || askedThisRun) {return;}

		const toolName: unknown = event.toolName;
		const input: unknown = event.input;

		if (toolName !== "bash" || !isObject(input) || !("command" in input) || !isString(input.command)) {return;}

		if (runsFactoryAsk(input.command)) {askedThisRun = true;}
	});

	pi.on("tool_result", async (event, ctx) => {
		if (!askingManager() || event.toolName !== "bash") {return;}

		const input: unknown = event.input;

		if (!isObject(input) || !("command" in input) || !isString(input.command)) {return;}

		if (!closesBead(input.command)) {return;}

		try {
			const asks = await listedAsks(ctx.cwd);

			if (asks === undefined) {return;}

			const named = answeredAsksNamed(input.command, asks);

			if (named.length === 0) {return;}

			const lines = named.map(closeNotice).join("\n");
			const content = [...event.content];
			let appended = false;

			for (let index = content.length - 1; index >= 0; index -= 1) {
				const part = content[index];

				if (part.type !== "text") {continue;}

				const separator = part.text && !part.text.endsWith("\n") ? "\n" : "";

				content[index] = { ...part, text: `${part.text}${separator}${lines}` };
				appended = true;
				break;
			}

			if (!appended) {content.push({ type: "text", text: lines });}

			return { content };
		} catch {
			// Listing the Asks is a notice on a command that has already run: a read
			// that fails leaves the command's output as it was and blocks nothing.
			return;
		}
	});

	pi.on("agent_end", async (event) => {
		// pi's settled event says only whether the run was aborted, so the final message
		// and a provider's error are read from the run's last assistant message, the way
		// the Notices reader reads its ending.
		const replies = event.messages.filter((message) => message.role === "assistant");
		const last = replies.at(-1);
		finalText = last === undefined ? "" : textOf(last);
		runFailed = isObject(last) && "stopReason" in last && last.stopReason === "error";
	});

	pi.on("agent_settled", async (event, ctx) => {
		const asked = askedThisRun;
		const remindedRun = runIsReminder;
		const failed = runFailed;
		const message = finalText;
		const question = lastParagraphHasQuestionMark(message);
		const ownLabel = askingManager();

		resetRun();

		if (!ownLabel || event.aborted || failed || asked || remindedRun || !question) {return;}

		// A question a program put in this Manager's own name is already recorded, so a
		// message showing it whole earns no reminder to record it again. Where the open
		// Asks cannot be read, the reminder fires as it did before this reading.
		let asks: Array<ListedAsk> | undefined;

		try {
			asks = await listedAsks(ctx.cwd);
		} catch {
			asks = undefined;
		}

		if (asks !== undefined && showsOwnWaitingQuestion(message, asks, ownLabel)) {return;}

		nextRunIsReminder = true;

		try {
			pi.sendMessage(
				{ customType: "ask-reminder", content: REMINDER, display: true },
				{ triggerTurn: true, deliverAs: "followUp" },
			);
		} catch {
			// A send can fail while the session is shutting down; the next run is then a
			// run of its own, asked about as any other is.
			nextRunIsReminder = false;
		}
	});
}
