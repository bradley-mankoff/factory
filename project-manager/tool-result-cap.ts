/**
 * tool-result-cap: a file or a diff an agent opens reaches the agent whole, up to pi's
 * own 50KB limit; any other text tool result over 16KB is stored whole and shown as a
 * preview (fac-as77.130.1, fac-as77.154.1).
 *
 * The extension is generic: it knows nothing about the caller or the session it runs in.
 * Before size, it asks one question: did this call open a file or a diff? A call opens
 * one when it is pi's read tool, or a shell command whose output comes only from
 * commands that print a file or a part of one (`cat`, `head`, `tail`, `nl`, `sed -n`)
 * or a diff (`git diff`, `git show`, `gh pr diff`). Changing folder first, printing a
 * label between files, and piping such a command into a line picker (`head`, `tail`,
 * `sed -n`, `nl`) do not change that. A command that also runs anything else counts as
 * other output, and so does every command the reading cannot settle: when a command is
 * unclear it counts as other output, because the cost of that mistake is only a cut at
 * 16KB. An opened file or diff passes unchanged, and pi's own 50KB limit is the only
 * one on it. Any other result of 16KB or less reaches the agent unchanged. A larger
 * text result is written in full to a file in the operating system's scratch area
 * (`os.tmpdir()`), one folder per session, and the agent receives a preview inside
 * 16KB instead: its first lines, its last lines (so a failed result keeps the error
 * text at its ending visible), its total byte size, its line count, the stored file's
 * path, short teaching text naming how to retrieve matched lines, counts and first or
 * last lines from that file, a line naming the 16KB cap and saying opening the stored
 * file brings it whole up to 50KB, and the pointer that a synthesis over the whole
 * result belongs to a Scout given a stated question and report shape.
 *
 * Scratch space is outside the working tree and outside the session transcript, so no
 * changed-files check can read a stored result as work, and keeping the files for the
 * life of the session costs nothing to remove: the operating system and the scratch
 * sweep own the folder's end. Non-text content (an image, say) is passed through
 * untouched beside the preview. Replacing the text also drops any structured content
 * the result carried, because pi drops it for a handler that replaces content without
 * returning it again, and the stored text it described no longer matches the preview.
 * A result that cannot be stored is left unchanged rather than replaced by a preview
 * naming a file that does not hold it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The cap in bytes for other output: a text result this size or less passes unchanged.
 * A file or a diff an agent opens is asked about before this cap and passes whole to
 * pi's own 50KB limit instead (fac-as77.154.1). */
const CAP = 16_384;

/** The byte size of a piece of text as it would be stored or sent, in UTF-8. */
function byteLength(text: string): number {
	return Buffer.byteLength(text, "utf8");
}

/** How many lines a piece of text holds: newline-terminated lines plus a final
 * unterminated line when there is one, and none for empty text. */
function lineCount(text: string): number {
	if (text === "") {return 0;}

	let lines = 0;
	let newlineAt = text.indexOf("\n");

	while (newlineAt >= 0) {
		lines += 1;
		newlineAt = text.indexOf("\n", newlineAt + 1);
	}

	return text.endsWith("\n") ? lines : lines + 1;
}

/** A name safe to use as one path part: anything but a letter, a digit or ._- becomes -. */
function safeName(value: string): string {
	const cleaned = value.replaceAll(/[^A-Za-z0-9._-]/g, "-");

	return cleaned === "" ? "session" : cleaned;
}

/** One edge of a text within a byte budget, cut at a character boundary so the
 * preview never carries half a character: the beginning when `fromStart`, else the ending. */
function bytesWithin(text: string, maxBytes: number, fromStart: boolean): string {
	if (maxBytes <= 0) {return "";}

	let slice = Buffer.from(text, "utf8");

	if (slice.length <= maxBytes) {return text;}

	slice = fromStart ? slice.subarray(0, maxBytes) : slice.subarray(slice.length - maxBytes);

	while (slice.length > 0) {
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(slice);
		} catch {
			slice = fromStart ? slice.subarray(0, slice.length - 1) : slice.subarray(1);
		}
	}

	return "";
}

/** Whole lines from one edge of a text within a byte budget, first lines when
 * `fromStart` and last lines otherwise. A line too long for the budget that is
 * left is clipped to that remainder from the same edge (its beginning at the
 * head, its ending at the tail) instead of ending the pick there, so a short
 * or empty line at the edge never satisfies the pick while the rest of the
 * budget goes to waste: a trailing empty line or an exit-status line past a
 * very long last line, and a short first line before a very long one, all keep
 * the long line's nearer edge visible. */
function linesWithin(text: string, maxBytes: number, fromStart: boolean): string {
	if (maxBytes <= 0) {return "";}

	const lines = text.split("\n");
	const picked: Array<string> = [];
	let used = 0;

	for (let offset = 0; offset < lines.length; offset++) {
		const line = lines[fromStart ? offset : lines.length - 1 - offset] ?? "";
		const separator = picked.length > 0 ? 1 : 0;
		const cost = byteLength(line) + separator;

		if (used + cost > maxBytes) {
			const remainder = maxBytes - used - separator;

			if (remainder > 0) {
				const clipped = bytesWithin(line, remainder, fromStart);

				if (clipped !== "") {
					if (fromStart) {
						picked.push(clipped);
					} else {
						picked.unshift(clipped);
					}
				}
			}

			break;
		}

		if (fromStart) {
			picked.push(line);
		} else {
			picked.unshift(line);
		}

		used += cost;
	}

	return picked.join("\n");
}

/** The first lines of a text within a byte budget, whole lines where they fit; a
 * line too long for the budget left, the first line included, is clipped to its
 * beginning instead of ending the pick there. */
function beginningOf(text: string, maxBytes: number): string {
	return linesWithin(text, maxBytes, true);
}

/** The last lines of a text within a byte budget, whole lines where they fit; a
 * line too long for the budget left, the last line included, is clipped to its
 * ending instead of ending the pick there. */
function endingOf(text: string, maxBytes: number): string {
	return linesWithin(text, maxBytes, false);
}

/** A guard that checks a value is an object with readable fields before the handler reads
 * them, the way the other extensions guard pi's tool input. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the handler reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** What the file-or-diff question is asked about, read at the handler from pi's tool
 * result event: the tool's name, and its command text when the tool is bash and its
 * input carried one as a string. */
type ToolCall = { toolName: string; command: string | undefined };

/** The commands that print a file or a part of one by name. `sed` belongs only with
 * `-n`, which is checked where it is used, because without `-n` sed transforms what it
 * prints rather than printing a part of a file. */
const FILE_COMMANDS: ReadonlySet<string> = new Set(["cat", "head", "tail", "nl"]);

/** The commands that only pick lines from what they are piped or read: every command that
 * prints a file except `cat`, which passes its input on whole. */
const LINE_PICKERS: ReadonlySet<string> = new Set([...FILE_COMMANDS].filter((name) => name !== "cat"));

/** Whether a sed command prints a part of a file: `-n` among its short options, or its
 * long form `--quiet`. */
function sedPrints(words: Array<string>): boolean {
	return words.slice(1).some((word) => word === "--quiet" || /^-[A-Za-z]*n[A-Za-z]*$/.test(word));
}

/** Whether this call opens a file or a diff, the one question asked before size.
 *
 * Pi's read tool opens a file. A bash command's text is read by a short pattern match,
 * never a shell parser: drop `2>/dev/null` and `2>&1`, and if what is left holds a
 * backtick, `$(`, `<` or `>` it is other output. Split the rest at every newline, `;`,
 * `&` and `|`, inside quotes too. Every piece must start with a command that prints a
 * file or a diff (`cat`, `head`, `tail`, `nl`, `sed -n`, `git diff`, `git show`,
 * `gh pr diff`), or be `cd`, `echo` or `printf` changing folder or printing a label; a
 * piece after a single `|` must be a line picker (`head`, `tail`, `sed -n`, `nl`); and
 * at least one piece must open a file or a diff. Anything else is other output.
 * Splitting inside quotes sometimes cuts a file at 16KB that could have come whole,
 * and that is accepted: when a command is unclear it counts as other output, because
 * the cost of that mistake is only a cut at 16KB. */
function opensFileOrDiff(call: ToolCall): boolean {
	if (call.toolName === "read") {return true;}

	if (call.toolName !== "bash" || call.command === undefined) {return false;}

	const cleaned = call.command.replaceAll("2>/dev/null", "").replaceAll("2>&1", "");

	if (cleaned.includes("`") || cleaned.includes("$(") || cleaned.includes("<") || cleaned.includes(">")) {return false;}

	let sawFile = false;
	let afterPipe = false;

	// The capture group keeps each separator, at every odd index, between the pieces.
	for (const [index, piece] of cleaned.split(/(\|\||&&|\n|;|[&|])/).entries()) {
		if (index % 2 === 1) {
			afterPipe = piece === "|";
			continue;
		}

		const words = piece.trim().split(/\s+/).filter(Boolean);

		if (words.length === 0) {continue;}

		const name = (words[0] ?? "").split("/").pop() ?? "";
		const sedPrint = name === "sed" && sedPrints(words);

		const opens = FILE_COMMANDS.has(name) || sedPrint
			|| (name === "git" && (words[1] === "diff" || words[1] === "show"))
			|| (name === "gh" && words[1] === "pr" && words[2] === "diff");

		const neutral = name === "cd" || name === "echo" || name === "printf";

		if (!opens && !neutral) {return false;}

		if (afterPipe && !(LINE_PICKERS.has(name) || sedPrint)) {return false;}

		if (!afterPipe && opens) {sawFile = true;}

		afterPipe = false;
	}

	return sawFile;
}

/** The preview an agent receives in place of an over-cap result, assembled from the
 * pieces it holds so its byte size is the fixed frame plus the head and tail budgets,
 * which together fill what is left of the cap after the frame. */
function previewOf(text: string, storedPath: string): string {
	const lines = lineCount(text);
	const header = `Tool result over the 16KB cap (${byteLength(text)} bytes, ${lines} ${lines === 1 ? "line" : "lines"}), stored in full at ${storedPath}. Showing its first lines and its last lines. Opening the stored file brings it whole, up to 50KB:`;
	const teaching = `Retrieve more from the stored file with ordinary commands: matched lines with grep -n 'pattern' '${storedPath}', counts with wc -l and grep -c, first lines with head -n 50, and last lines with tail -n 50. For a synthesis over the whole result, delegate to a Scout given a stated question and report shape.`;

	const assemble = (head: string, tail: string): string =>
		[header, "--- first lines ---", head, "--- last lines ---", tail, teaching].join("\n");

	const frame = byteLength(assemble("", ""));
	const budget = Math.max(0, CAP - frame);
	const head = beginningOf(text, Math.floor(budget / 2));
	const tail = endingOf(text, budget - Math.floor(budget / 2));

	return assemble(head, tail);
}

export default function toolResultCap(pi: ExtensionAPI): void {
	let storedCount = 0;

	pi.on("tool_result", (event, ctx) => {
		const texts: Array<string> = [];

		for (const part of event.content) {
			if (part.type === "text") {texts.push(part.text);}
		}

		if (texts.length === 0) {return undefined;}

		const original = texts.join("\n");

		// A file or a diff the call opened passes whole, before size: pi's own 50KB
		// limit is the only one on it. The command text is read here, at the handler,
		// from pi's tool input, never trusted past this point.
		const input: unknown = event.input;
		const command = isObject(input) && "command" in input && isString(input.command) ? input.command : undefined;

		if (opensFileOrDiff({ toolName: event.toolName, command })) {return undefined;}

		if (byteLength(original) <= CAP) {return undefined;}

		storedCount += 1;

		let sessionId = "";

		try {
			sessionId = ctx.sessionManager.getSessionId();
		} catch {
			// No session id to read: the process id names the folder below instead.
		}

		const folder = join(tmpdir(), `tool-result-cap-${safeName(sessionId || String(process.pid))}`);
		const storedPath = join(folder, `${storedCount}-${safeName(event.toolCallId)}.txt`);

		try {
			mkdirSync(folder, { recursive: true });
			writeFileSync(storedPath, original, "utf8");
		} catch {
			return undefined;
		}

		const preview = previewOf(original, storedPath);
		const content: typeof event.content = [];
		let replaced = false;

		for (const part of event.content) {
			if (part.type === "text") {
				if (!replaced) {
					content.push({ type: "text", text: preview });
					replaced = true;
				}
			} else {
				content.push(part);
			}
		}

		// Omitting structuredContent is deliberate: the preview no longer matches what
		// it described, so pi drops it rather than sending both the preview and the
		// whole result's machine-readable form.
		return { content };
	});
}
