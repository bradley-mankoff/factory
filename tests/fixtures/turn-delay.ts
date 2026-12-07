/**
 * A test-only extension that holds each model turn open after its turn_end handlers have
 * started, so a test reads what the blocked-mark turn-level check does before the run
 * settles. A Project Manager's working turns take seconds to minutes, which is the window
 * the turn-level check has in production; a reply-test turn ends in milliseconds, so
 * without this hold the run would settle before the check's answer came back and no test
 * could tell the turn-level check apart from the settled check.
 *
 * The hold must come after the extension under test: pi runs turn_end handlers in the
 * order their extensions were given, so this file is passed last and the blocked-mark
 * check has already started by the time this handler waits.
 *
 * TURN_DELAY_MS: how long each turn_end handler waits; unset waits one second.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function turnDelay(pi: ExtensionAPI): void {
	pi.on("turn_end", async () => {
		const ms = Number(process.env.TURN_DELAY_MS ?? "1000");

		await new Promise((resolve) => {
			setTimeout(resolve, Number.isFinite(ms) ? ms : 1000);
		});
	});
}
