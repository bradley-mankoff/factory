/**
 * out-of-work: at the end of each Project Manager turn, the check that tells the GM
 * when its project has run out of work (fac-as77.31.6).
 *
 * The check itself is a script, `factory out-of-work --project <folder>`, which reads
 * the project's Beads and, when nothing is ready and nothing is building, leaves the
 * GM one real-time line and keeps a dated copy of it for the catch-up — once per
 * run-out, not every turn (fac-as77.125.8). This extension only runs
 * it: the Project Manager's judgment is never asked, because whether work remains is
 * a fact bd reads, and a turn that ends without the check because the Manager forgot
 * would leave the GM deaf to exactly the moment it exists for.
 *
 * It runs when a run settles (`agent_settled`), the end of a turn: a Notice that
 * woke the Manager starts its own run, so the check follows that turn too, and a
 * turn the Human ended early still settles and still reads the state as it stands.
 *
 * A Project Manager's session only. Every Manager loads the extensions in the
 * Managers' folder, so the session tells which Manager it is by the pane `start`
 * named it, as bin/pm-pane --kind reads it: a Project Manager's pane is of kind `pm`, an
 * Epic Manager's `em` and the GM's `gm`. An Epic Manager sees only its own Epic and
 * never runs its project's check, and the GM is the one told, never the teller. A Run node is ruled out
 * first, by WORKFLOW_ID as the activity recorder rules it out: a Run inherits its
 * Project Manager's pane name, and `pm-` alone would run the check from inside the
 * Run that is building the work.
 *
 * The call runs to the end before its handler returns, because the session is
 * settled when this fires and a check still in flight as pi idles or exits could be
 * lost; it reads two Bead lists and may leave one Notice line and its kept copy, so
 * its timeout is fifteen seconds against a hung bd. A failure changes nothing and
 * breaks nothing — no `factory` on PATH, a bd that cannot read the project, a GM
 * line tell-pm cannot leave: the turn has already ended, and the next turn's check
 * reads the state again and sends then if the project is still out of work.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The Factory root this file lives in, through its install link: `bin/` sits in it. */
const factoryRoot = dirname(dirname(realpathSync(import.meta.filename)));

/** The Manager kind a pane name carries (`pm`, `em`, `eo`, `gm`), or "" for none, as bin/pm-pane --kind, the one reader of the name grammar, answers. */
function paneKind(pane: string): string {
	try {
		return execFileSync(join(factoryRoot, "bin", "pm-pane"), ["--kind", pane], { encoding: "utf8" }).trim();
	} catch {
		return "";
	}
}

export default function outOfWork(pi: ExtensionAPI): void {
	pi.on("agent_settled", (_event, ctx) => {
		if (process.env.WORKFLOW_ID) {return;}

		const pane = process.env.FACTORY_PM_AGENT;

		if (!pane || paneKind(pane) !== "pm") {return;}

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
