/**
 * A stand-in for pi-chains' serving announcement (fac-as77.144): pi-chains does not send
 * `pi-chains:serving` yet, so a test extension sends it, from the same event bus pi-chains
 * will use, at each answer's start and carrying the values the test named in its
 * environment. The session recorder is the listener under test.
 *
 * RECORD_TEST_SERVING_LOGIN, RECORD_TEST_SERVING_MODEL, RECORD_TEST_SERVING_THINKING
 * and RECORD_TEST_SERVING_ROLE: the login, model, thinking level and role the announcement
 * carries. RECORD_TEST_SERVING_SESSION_ID: the session id it carries instead of this
 * session's own, for a test that announces for another session.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function servingAnnouncer(pi: ExtensionAPI): void {
	pi.on("before_agent_start", (_event, ctx) => {
		pi.events.emit("pi-chains:serving", {
			sessionId: process.env.RECORD_TEST_SERVING_SESSION_ID ?? ctx.sessionManager.getSessionId(),
			role: process.env.RECORD_TEST_SERVING_ROLE ?? "",
			login: process.env.RECORD_TEST_SERVING_LOGIN ?? "",
			model: process.env.RECORD_TEST_SERVING_MODEL ?? "",
			thinking: process.env.RECORD_TEST_SERVING_THINKING ?? "",
		});
	});
}
