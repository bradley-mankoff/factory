/**
 * Lets a test navigate the session tree with a summary (fac-as77.144): RPC has no command
 * for it, but an extension command can, and the navigation is pi's own — it calls the
 * model for the branch summary and records that call's usage on the summary entry, as
 * the person's tree navigation does. `/activity-test-navigate` navigates to the first
 * user message, summarising the branch left behind.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function navigateTree(pi: ExtensionAPI): void {
	pi.registerCommand("activity-test-navigate", {
		description: "Navigate to the first user message, summarising the branch left behind",
		handler: async (_args, ctx) => {
			const firstUser = ctx.sessionManager.getEntries().find((entry) => entry.type === "message" && entry.message.role === "user");

			if (firstUser) {
				await ctx.navigateTree(firstUser.id, { summarize: true });
			}
		},
	});
}
