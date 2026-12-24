/**
 * Lets a test reload a session (fac-as77.144): RPC has no command for it, but an
 * extension command can, and the reload is pi's own — it tears the extensions down
 * and loads them again in the same session, firing session start again, as the
 * person's own reload does. `/activity-test-reload` reloads the session it runs in.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function reloadSession(pi: ExtensionAPI): void {
	pi.registerCommand("activity-test-reload", {
		description: "Reload this session",
		handler: async (_args, ctx) => {
			await ctx.reload();
		},
	});
}
