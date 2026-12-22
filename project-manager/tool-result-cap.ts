/**
 * tool-result-cap: a text tool result over 4KB is stored whole and shown as a preview
 * (fac-as77.130.1).
 *
 * The extension is generic: it knows nothing about the caller, the tool or the session
 * it runs in, and it caps by size alone. A result of 4KB or less reaches the agent
 * unchanged. A larger text result is written in full to a file in the operating
 * system's scratch area (`os.tmpdir()`), one folder per session, and the agent receives
 * a preview inside 4KB instead: its first lines, its last lines (so a failed result
 * keeps the error text at its ending visible), its total byte size, its line count, the
 * stored file's path, and short teaching text naming how to retrieve matched lines,
 * counts and first or last lines from that file and that a synthesis over the whole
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

/** The cap in bytes: a text result this size or less passes unchanged. */
const CAP = 4096;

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

/** The preview an agent receives in place of an over-cap result, assembled from the
 * pieces it holds so its byte size is the fixed frame plus the head and tail budgets,
 * which together fill what is left of the cap after the frame. */
function previewOf(text: string, storedPath: string): string {
	const lines = lineCount(text);
	const header = `Tool result over the 4KB cap (${byteLength(text)} bytes, ${lines} ${lines === 1 ? "line" : "lines"}), stored in full at ${storedPath}. Showing its first lines and its last lines:`;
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
