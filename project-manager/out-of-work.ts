/**
 * out-of-work: at the end of each Project Manager turn, the check whether its project ran dry.
 *
 * `factory out-of-work --project <folder>` (factory_core/waking.py) does the work: when nothing is
 * ready and nothing is building it says so once in the news, and at every such turn offers the
 * project's place to the next one on the roadmap. This extension only runs it, because whether work
 * remains is a fact Beads holds, and a Manager asked to remember the check would one day forget it.
 *
 * It runs when a run settles, so also after a turn a Notice began or the person ended early, and only
 * in a Project Manager's own session: an Epic Manager sees one Epic, and the GM leads no project. It is
 * waited for, because a session that idles or exits could lose it, for at most fifteen seconds. A
 * check that fails breaks nothing: the next turn runs it again.
 */
import { execFileSync } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { whoAmI } from "./who.ts";

export default function outOfWork(pi: ExtensionAPI): void {
	pi.on("agent_settled", (_event, ctx) => {
		const who = whoAmI();

		if (who.kind !== "manager" || who.role !== "pm") {return;}

		try {
			execFileSync("factory", ["out-of-work", "--project", ctx.cwd], {
				cwd: ctx.cwd,
				timeout: 15_000,
				encoding: "utf8",
			});
		} catch {
			// Best effort: the next settled turn runs the check again.
		}
	});
}
