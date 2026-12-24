/**
 * agent-resume: a Manager tells herdr which command brings it back after the herdr server
 * restarts, so the pane comes back through the Factory's launcher on its own conversation
 * instead of as plain pi with no Factory settings and no Notices (fac-as77.143.1).
 *
 * herdr resumes a pi pane by running the resume command the pane's agent reported, and a
 * report from the launcher shell before pi runs is refused because no pi process holds
 * the pane yet, so the report is made from inside pi, here, when a session starts. The
 * command reported is bin/manager-resume beside this file's installed folder, run as
 * `env <its absolute path>`: herdr requires a plain command name first and refuses a
 * path, and the resume command names no session of its own, so /new and /resume need no
 * new report.
 *
 * The order and number of the report matter. herdr drops a report whose sequence number
 * is not higher than the last one from the same source and agent, and herdr's own pi
 * integration numbers its reports from the moment it loads, so this report goes out
 * under that integration's source and agent (`herdr:pi`, `pi`) with a number taken from
 * the pi process's start, which is lower than every number the integration will use — a
 * higher number would make herdr ignore the integration's later reports and freeze the
 * pane's status. pi runs session_start handlers in extension load order, awaiting each,
 * and loads a folder's extensions in its listing order, so this file is named to load
 * before herdr's integration file (herdr-agent-state.ts) in an installed Managers'
 * folder, and the handler awaits the report: the resume command is stored before the
 * integration's first report of the same session start.
 *
 * The report is best effort. It has a short time limit (FACTORY_AGENT_RESUME_TIMEOUT_MS
 * shortens it in tests), and a herdr that fails or hangs changes nothing and raises
 * nothing: the Manager starts either way. It does nothing in a session that is not a
 * Manager's (no FACTORY_PM_AGENT from the launcher), outside herdr (no pane, or
 * HERDR_ENV unset), inside a Run (WORKFLOW_ID, which a Run's agent inherits along with
 * the Manager's name), or in a mode without a terminal, whose sessions herdr cannot
 * display or resume.
 */
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** How long the report may take, in milliseconds, before the start goes on without it. */
const defaultTimeoutMs = 2000;

/**
 * The resume command herdr runs in this pane, beside the folder install puts this
 * extension in: the link install makes in the Managers' folder resolves back to the
 * installed project-manager/ folder, so its parent is the Factory root the command
 * lives under, in this repo and on an installed Mac alike.
 */
const resumeCommand = join(dirname(dirname(realpathSync(import.meta.filename))), "bin", "manager-resume");

/** How long the report may take, read at each session start so a test shortens it. */
const timeoutMs = (): number => {
	const raw = Number(process.env.FACTORY_AGENT_RESUME_TIMEOUT_MS);

	return Number.isFinite(raw) && raw > 0 ? raw : defaultTimeoutMs;
};

/**
 * The pi process's start in microseconds since the epoch: the sequence number herdr's
 * integration, numbering from its own load moments later, always stays ahead of. Taken
 * once from performance.timeOrigin, which is fixed for the process, never recomputed
 * from the wall clock: a forward clock correction after launch could otherwise raise
 * a later /new report above the integration's numbers, and herdr would then drop the
 * integration's reports and freeze the pane's status. A repeated number is correct:
 * herdr drops the repeat and keeps the stored resume command.
 */
const processStartSeq = Math.floor(performance.timeOrigin * 1000);

/** Whether this session is a Manager's session in herdr, in a terminal a pane can resume. */
function isManagerSession(mode: string | undefined): boolean {
	// A Run's agent inherits the Manager's name, so the Run's own marker rules it out
	// first; a plain pi has no Manager name and a session outside herdr has no pane.
	if (process.env.WORKFLOW_ID) {return false;}

	if (process.env.HERDR_ENV !== "1") {return false;}

	if (!process.env.FACTORY_PM_AGENT || !process.env.HERDR_PANE_ID) {return false;}

	return mode === "tui";
}

/** Reports the resume command to herdr for this pane, resolving when herdr answers, fails or runs out of time. */
function reportResume(paneId: string): Promise<void> {
	return new Promise((resolve) => {
		execFile(
			"herdr",
			[
				"pane",
				"report-agent",
				paneId,
				"--source",
				"herdr:pi",
				"--agent",
				"pi",
				"--state",
				"idle",
				"--seq",
				String(processStartSeq),
				"--",
				"env",
				resumeCommand,
			],
			{ encoding: "utf8", timeout: timeoutMs() },
			() => {
				resolve();
			},
		);
	});
}

export default function agentResume(pi: ExtensionAPI): void {
	pi.on("session_start", async (_event, ctx) => {
		if (!isManagerSession(ctx?.mode)) {return;}

		// Awaited, not fired and forgotten: herdr's own integration handles this same
		// event next, and its first report must not overtake this one.
		await reportResume(process.env.HERDR_PANE_ID ?? "");
	});
}
