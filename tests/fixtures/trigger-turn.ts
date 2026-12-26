/**
 * A stand-in at pi's edge that starts one turn at session start the way the Notices
 * reader delivers a Notice: `pi.sendMessage(..., { triggerTurn: true })`, which
 * starts a run without firing the input event a submitted prompt fires. A test
 * loads it beside a Manager session on a placeholder Chain model, so the run
 * reaches the placeholder's route and the session shows the error that route
 * throws, instead of the typed-prompt refusal that stops every prompt first.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function triggerTurn(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		if (!ctx.isIdle()) {return;}

		pi.sendMessage(
			{ customType: "factory-test-trigger-turn", content: "a turn only this fixture starts" },
			{ triggerTurn: true },
		);
	});
}
