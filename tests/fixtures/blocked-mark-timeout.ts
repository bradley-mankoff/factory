/**
 * A test-only extension that gives the blocked-mark lookups the limit a test has written, at
 * the start of each turn, so one session can stop its sleeping lookups soon and still give an
 * ordinary lookup the production limit. pi's environment is fixed when it starts, so the
 * change has to come from inside the session.
 *
 * It must load before the blocked-mark extension: pi runs each event's handlers in the order
 * their extensions were given, so the limit stands before that turn's first check.
 *
 * BLOCKED_MARK_TIMEOUT_FILE: the file holding the limit in milliseconds; while there is no
 * such file, the production limit stands.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function blockedMarkTimeout(pi: ExtensionAPI): void {
	pi.on("agent_start", () => {
		const file = process.env.BLOCKED_MARK_TIMEOUT_FILE;

		if (file && existsSync(file)) {process.env.FACTORY_BLOCKED_MARK_TIMEOUT_MS = readFileSync(file, "utf8").trim();}
		else {delete process.env.FACTORY_BLOCKED_MARK_TIMEOUT_MS;}
	});
}
