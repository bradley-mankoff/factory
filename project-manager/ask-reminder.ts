/**
 * ask-reminder: a Manager that ends its turn with a question to the person in prose and no
 * Ask put in during that turn is reminded, once, to put the question in as an Ask
 * (fac-mre8.36).
 *
 * A Manager's pane once ended its turn asking, in prose, whether it should delete the
 * 351 GB of official files already on the T7, with no `factory ask` behind it: no Ask
 * existed, the pane showed done, and the phone was never alerted. The Manager's
 * instructions already require every question that waits on the person to go in with
 * `factory ask` and be shown in full (GLOSSARY.md, `Ask`); this extension is the
 * mechanical backstop for the turn that forgets.
 *
 * The check runs when a run settles (`agent_settled`), the point pi has finished the
 * turn for good. It reads the run's final assistant message from `agent_end`, the way
 * the Notices reader reads whether that run ended in a provider error: a run the Human
 * aborted, or one that ended in an error, is left alone, because its ending is not a
 * question put to the person. What the run did is read from its tool calls: a bash call
 * that runs `factory ask` puts the turn in the clear, whatever its final message says.
 * When the final message's last paragraph contains a question mark and no such call
 * ran, the extension sends one follow-up message of its own, shown in the pane, telling
 * the Manager to put the question in with `factory ask` and show it in full if it waits
 * on the person, and otherwise to go on. The last paragraph is read for a question mark
 * anywhere in it, not only as its final character: the pm-alexandria incident ended
 * "Should I delete the 351 GB ...? ... Suggested: yes.", which a final-character test
 * would have missed.
 *
 * The follow-up starts a run of its own, and that run is not reminded again: one reminder
 * per question-ending turn, never a loop of reminders chasing a Manager that repeats its
 * question. A later turn from the person, or from a Notice, is reminded as any other is.
 *
 * Only a Manager's session is read, the way the other Manager extensions tell one apart:
 * a Run's agent inherits the Manager's name but carries `WORKFLOW_ID`, and a plain pi
 * session has no Manager name at all (`FACTORY_PM_AGENT`, which the launchers export).
 * The GM exports `FACTORY_PM_AGENT=gm` and shares the Managers' pi folder, but per
 * GLOSSARY.md it sits over the Managers and is not one of them; `factory ask` is
 * machinery for Managers, not a command the GM uses, so its session is left alone.
 * A question the run was in the middle of asking its tools, or one buried before the
 * last paragraph, is not the ending this backstop reads: the mechanical shape is a
 * final message whose last paragraph asks a question.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The one follow-up a question-ending turn with no Ask earns. */
const REMINDER =
	"Your last message asked the person a question, and that turn put in no Ask. If that question waits on the person, put it in with factory ask and show it in full in this pane; otherwise go on.";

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
 * Whether a shell command runs `factory ask`: one of its parts runs the `factory`
 * program with `ask` first, through any path, after any `VAR=value` assignments.
 * Listing the Asks (`factory asks`), or naming the command in a sentence an `echo`
 * prints, runs no Ask in. An Ask hidden inside another shell expression, such as
 * `$(factory ask ...)` or `bash -c "factory ask ..."`, is not seen; a turn that put
 * its Ask in that way gets one needless reminder, which is harmless.
 */
export function runsFactoryAsk(command: string): boolean {
	for (const part of command.split(/[;&|\n]+/)) {
		const words = part
			.trim()
			.split(/\s+/)
			.map((token) => token.replaceAll(/^["']+|["']+$/g, ""))
			.filter((token) => token !== "" && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));

		if (words.length >= 2 && (words[0].split("/").pop() ?? "") === "factory" && words[1] === "ask") {
			return true;
		}
	}

	return false;
}

/** Whether this session is a Manager's: a Run node inherits the Manager's name but carries
 * `WORKFLOW_ID`, a plain pi session has no Manager name at all, and the GM's name is
 * `gm`, because the GM sits over the Managers and is not one of them. */
const isManager = (): boolean =>
	!process.env.WORKFLOW_ID && Boolean(process.env.FACTORY_PM_AGENT) && process.env.FACTORY_PM_AGENT !== "gm";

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
		if (!isManager() || askedThisRun) {return;}

		const toolName: unknown = event.toolName;
		const input: unknown = event.input;

		if (toolName !== "bash" || !isObject(input) || !("command" in input) || !isString(input.command)) {return;}

		if (runsFactoryAsk(input.command)) {askedThisRun = true;}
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

	pi.on("agent_settled", async (event) => {
		const asked = askedThisRun;
		const remindedRun = runIsReminder;
		const failed = runFailed;
		const question = lastParagraphHasQuestionMark(finalText);

		resetRun();

		if (!isManager() || event.aborted || failed || asked || remindedRun || !question) {return;}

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
