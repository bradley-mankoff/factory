/**
 * The triage agent's own tools (fac-as77.104.5): the small extension bin/watchdog
 * loads with `-e` when it starts its one short-lived triage agent, so that agent
 * runs with read access plus tell-pm and report-pm and never a building tool.
 *
 * It registers exactly three tools. `tell_pm` runs bin/tell-pm with a pane or Epic
 * id and one line, and `report_pm` runs bin/report-pm with a project folder and one
 * line; each records every Notice it actually left in the evidence file the watchdog
 * names for that agent through FACTORY_TRIAGE_NOTICES_FILE, so the watchdog decides
 * from that file, when a later pass finds the agent ended, whether a Notice was
 * sent and to whom, rather than trusting what the agent says it did. A second Notice
 * in one session is refused, so an agent that tries to send twice still sends one.
 * `look` runs one read-only command from a fixed list — bd show, bd comments, bd
 * list, archon workflow get, archon workflow runs, herdr pane list and herdr pane
 * read — passing its words as arguments to that one program, never through a shell,
 * and refuses everything else, `factory land`, `factory answer` and `git push`
 * included, with a message naming the list.
 *
 * The bin folder holding tell-pm and report-pm comes from FACTORY_TRIAGE_BIN, which
 * the watchdog sets when it starts the agent; a tool call made without it is
 * refused rather than guessed at. The tools run in the session's working folder,
 * the fault's project folder the watchdog started pi in.
 *
 * Record-only mode (fac-as77.139.7): when the watchdog starts this agent from a
 * record pass it sets FACTORY_WATCHDOG_RECORD_ONLY and FACTORY_WATCHDOG_EVIDENCE_FILE
 * instead. A Notice tool then runs no program at all: it writes the entry the
 * watchdog would have delivered (its target and full line, the fault's pane or Run,
 * project, Bead and evidence the watchdog named through the environment, and that
 * pane's last 30 lines read through herdr) to the evidence file, still records the
 * Notice in this agent's own evidence file as sent, and reports success to the
 * agent, so the agent ends as it does today. The entry carries the standing
 * fault's identity the watchdog named in its environment. The evidence file
 * only ever gets lines appended -- no writer rewrites it -- so this append and
 * a running pass lose nothing of each other. A failure to write the evidence
 * file refuses the Notice and sends nothing.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { AgentToolResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The one-line Notice text a tool argument must stay within: tell-pm keeps one dated line a Notice. */
const oneLine = (value: string): string => value.replaceAll(/\s*\n\s*/g, " ").trim();

/** The fixed read-only commands `look` may run, as the prefixes it accepts and the sentence its refusal gives. */
const lookList = "bd show, bd comments, bd list, archon workflow get, archon workflow runs, herdr pane list, herdr pane read";
const refusedLook = `refused: look runs only read-only commands from a fixed list: ${lookList}.`;

/** Whether one token could only mean a shell was meant to read it, which `look` never runs. */
const shellWord = (token: string): boolean => /[;|&$`\\]/.test(token) || token === "&&" || token === "||";

/** Whether the words name a command on `look`'s fixed list, in the shape that list carries it. */
const onLookList = (words: Array<string>): boolean => {
	const [first, second, third] = words;

	if (words.some(shellWord)) {
		return false;
	}

	if (first === "bd" && (second === "show" || second === "comments")) {
		return words.length === 3;
	}

	if (first === "bd" && second === "list") {
		return words.length >= 2;
	}

	if (first === "archon" && second === "workflow" && third === "get") {
		return words.length >= 4;
	}

	if (first === "archon" && second === "workflow" && third === "runs") {
		return words.length >= 3;
	}

	if (first === "herdr" && second === "pane" && third === "list") {
		return words.length === 3;
	}

	if (first === "herdr" && second === "pane" && third === "read") {
		return words.length >= 4;
	}

	return false;
};

/** Appends one sent Notice to the evidence file the watchdog named, so a later pass can read back who got it. */
const recordSentNotice = (entry: { tool: string; target: string; line: string }): void => {
	const file = process.env.FACTORY_TRIAGE_NOTICES_FILE;

	if (!file) {
		return;
	}

	try {
		appendFileSync(file, `${JSON.stringify({ ...entry, at: new Date().toISOString() })}\n`);
	} catch {
		// A Notice left but unrecorded still counts in what tell-pm or report-pm printed; the watchdog reads what it can.
	}
};

/** The bin folder holding tell-pm and report-pm, or null when the watchdog named none. */
const triageBinFolder = (): string | null => process.env.FACTORY_TRIAGE_BIN || null;

/** Whether this agent was started from a record-only watchdog pass, as its environment names. */
const recordOnly = (): boolean => process.env.FACTORY_WATCHDOG_RECORD_ONLY === "1";

/** One pane as herdr's pane list names it, with the two fields a screen read uses. */
type ListedPane = { label: string; pane_id: string };

/** A guard that checks one listed pane before a read uses it: its label and id as text. */
function isListedPane(value: unknown): value is ListedPane {

	return typeof value === "object" && value !== null && !Array.isArray(value) && "label" in value && "pane_id" in value && typeof value.label === "string" && typeof value.pane_id === "string";
}

/** A guard that checks herdr pane list output before a screen read uses it: a result holding the panes herdr listed, each checked on its own because herdr omits the label of an unnamed pane, so one such pane must not throw the whole list away. */
function isPaneList(value: unknown): value is { result: { panes: Array<unknown> } } {

	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		"result" in value &&
		typeof value.result === "object" &&
		value.result !== null &&
		"panes" in value.result &&
		Array.isArray(value.result.panes)
	);
}

/** One Notice tool's answer to the model: a refusal naming why, or the target that got the Notice. */
type NoticeResult = AgentToolResult<{ refused: string } | { sentTo: string }>;

/** The refusal a second Notice in one session gets, so an agent that tries to send twice still sends one. */
const alreadySent = (): NoticeResult => ({
	content: [{ type: "text", text: "refused: this triage agent has already sent its one Notice, so it sends no second one." }],
	details: { refused: "already sent" },
	isError: true,
});


export default function triageTools(pi: ExtensionAPI): void {
	let sent = false;

	/** A pane's last 30 lines read through herdr for a record entry, or why they could not be read: a read only, as every herdr read in record mode stays. */
	const paneScreen = async (paneLabel: string, cwd: string): Promise<{ screen: Array<string>; error: string }> => {
		if (!paneLabel) {return { screen: [], error: "no pane was named for this action" };}

		try {
			const listed = await pi.exec("herdr", ["pane", "list"], { cwd, timeout: 60_000 });

			if (listed.code !== 0) {return { screen: [], error: "herdr's pane list could not be read" };}

			let parsed: unknown;

			try {
				parsed = JSON.parse(listed.stdout);
			} catch {
				return { screen: [], error: "herdr's pane list could not be read" };
			}

			if (!isPaneList(parsed)) {return { screen: [], error: "herdr's pane list could not be read" };}

			const panes = parsed.result.panes.filter(isListedPane);
			const pane = panes.find((entry) => entry.label === paneLabel);
			const paneId = pane?.pane_id ?? "";

			if (!paneId) {return { screen: [], error: `no pane named ${paneLabel} stands in herdr's pane list` };}

			const read = await pi.exec("herdr", ["pane", "read", paneId], { cwd, timeout: 60_000 });

			if (read.code !== 0) {return { screen: [], error: "the pane's text could not be read" };}

			const lines = read.stdout.split("\n");

			if (lines.at(-1) === "") {lines.pop();}

			return { screen: lines.slice(-30), error: "" };
		} catch {
			return { screen: [], error: "the pane's text could not be read" };
		}
	};

	/** Sends this agent's one Notice through the bin program its caller names, or refuses it: the second-Notice, no-bin-folder, unfit-target and program-refused refusals tell_pm and report_pm share, so neither tool carries its own copy of them. `targetFits` is the caller's own rule for its target (a pane or Epic id holds no spaces; a project folder need only stand there), and `needsMessage` says so in the refusal when it does not hold. In record mode no program runs: the Notice is written to the evidence file, recorded here as sent, and reported sent. */
	const sendNotice = async (notice: {
		tool: "tell_pm" | "report_pm";
		program: "tell-pm" | "report-pm";
		target: string;
		targetFits: boolean;
		line: string;
		cwd: string;
		needsMessage: string;
		refusal: string;
		sentText: string;
	}): Promise<NoticeResult> => {
		if (sent) {
			return alreadySent();
		}

		const recording = recordOnly();
		const bin = triageBinFolder();

		if (!bin && !recording) {
			return { content: [{ type: "text", text: `refused: FACTORY_TRIAGE_BIN is not set, so ${notice.program} cannot be run.` }], details: { refused: "no bin folder" }, isError: true };
		}

		if (!notice.targetFits || !notice.line) {
			return { content: [{ type: "text", text: `refused: ${notice.needsMessage}` }], details: { refused: "target or line" }, isError: true };
		}

		if (recording) {
			const paneLabel = process.env.FACTORY_TRIAGE_PANE || "";
			const screen = await paneScreen(paneLabel || (notice.tool === "tell_pm" ? notice.target : ""), notice.cwd);

			const when = new Date().toISOString().replace(/\.\d+Z$/, "Z");

			const entry = {
				when,
				would: notice.tool,
				pane: paneLabel,
				run: process.env.FACTORY_TRIAGE_RUN || "",
				project: process.env.FACTORY_TRIAGE_PROJECT || (notice.tool === "report_pm" ? notice.target : ""),
				bead: process.env.FACTORY_TRIAGE_TARGET || "",
				why: process.env.FACTORY_TRIAGE_WHY || "the triage agent would send its one Notice",
				text: notice.line,
				target: notice.target,
				pane_screen: screen.screen,
				pane_screen_error: screen.error,
				// The standing fault this Notice answers, as the watchdog named it when it started this agent: the outcome comment a later pass records carries the same fault_id.
				fault_kind: process.env.FACTORY_TRIAGE_FAULT_KIND || "",
				fault_id: process.env.FACTORY_TRIAGE_FAULT_ID || "",
			};

			try {
				const file = process.env.FACTORY_WATCHDOG_EVIDENCE_FILE ?? "";
				mkdirSync(dirname(file), { recursive: true });
				appendFileSync(file, `${JSON.stringify(entry)}\n`);
			} catch {
				return { content: [{ type: "text", text: "refused: the record-only evidence file could not be written, so no Notice was recorded or sent." }], details: { refused: "evidence file could not be written" }, isError: true };
			}

			sent = true;
			recordSentNotice({ tool: notice.tool, target: notice.target, line: notice.line });

			return { content: [{ type: "text", text: notice.sentText }], details: { sentTo: notice.target } };
		}

		const done = await pi.exec(join(bin ?? "", notice.program), [notice.target, notice.line], { cwd: notice.cwd, timeout: 120_000 });

		if (done.code !== 0) {
			const detail = (done.stderr || done.stdout).trim().split("\n")[0] || notice.refusal;

			return { content: [{ type: "text", text: `${notice.refusal}: ${detail}` }], details: { refused: detail }, isError: true };
		}

		sent = true;
		recordSentNotice({ tool: notice.tool, target: notice.target, line: notice.line });

		return { content: [{ type: "text", text: notice.sentText }], details: { sentTo: notice.target } };
	};

	pi.registerTool(defineTool({
		name: "tell_pm",
		label: "Tell PM",
		description: "Send the triage agent's one Notice to a Manager pane (or an Epic's Epic Manager) through bin/tell-pm: a pane or Epic id and one line. Refused after this agent has sent its one Notice.",
		promptSnippet: "Send the one triage Notice to its owner through tell-pm",
		parameters: Type.Object({
			pane: Type.String({ description: "The pane label, or the Epic id, the Notice goes to" }),
			line: Type.String({ description: "The one line of the Notice" }),
		}),

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const pane = params.pane.trim();

			return sendNotice({
				tool: "tell_pm",
				program: "tell-pm",
				target: pane,
				targetFits: pane !== "" && !/\s/.test(pane),
				line: oneLine(params.line),
				cwd: ctx.cwd,
				needsMessage: "tell_pm needs one pane or Epic id with no spaces and one non-empty line.",
				refusal: "tell-pm refused the Notice",
				sentText: `Notice sent to ${pane}.`,
			});
		},
	}));

	pi.registerTool(defineTool({
		name: "report_pm",
		label: "Report PM",
		description: "Send the triage agent's one Notice to a project's Project Manager through bin/report-pm: a project folder and one line. Refused after this agent has sent its one Notice.",
		promptSnippet: "Send the one triage Notice to the Factory's Project Manager through report-pm",
		parameters: Type.Object({
			project: Type.String({ description: "The project folder whose Project Manager gets the Notice" }),
			line: Type.String({ description: "The one line of the Notice" }),
		}),

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const project = params.project.trim();

			return sendNotice({
				tool: "report_pm",
				program: "report-pm",
				target: project,
				targetFits: project !== "",
				line: oneLine(params.line),
				cwd: ctx.cwd,
				needsMessage: "report_pm needs a project folder and one non-empty line.",
				refusal: "report-pm refused the report",
				sentText: "Notice sent to that project's Project Manager.",
			});
		},
	}));

	pi.registerTool(defineTool({
		name: "look",
		label: "Look",
		description: `Run one read-only command from a fixed list: ${lookList}. Anything else is refused with this list.`,
		promptSnippet: "Look at one more read-only fact for the triage decision",
		parameters: Type.Object({
			command: Type.String({ description: `One command from the fixed list: ${lookList}` }),
		}),

		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const words = params.command.trim().split(/\s+/).filter(Boolean);

			if (words.length === 0 || !onLookList(words)) {
				return { content: [{ type: "text", text: refusedLook }], details: { refused: params.command.trim() }, isError: true };
			}

			const [command, ...args] = words;
			const done = await pi.exec(command ?? "", args, { cwd: ctx.cwd, timeout: 60_000 });
			const output = `${done.stdout}${done.stderr}`.trim().slice(0, 20_000);
			const text = done.code === 0 ? output || "(no output)" : `command exited ${done.code}: ${output}`;

			return { content: [{ type: "text", text }], details: { command: words.join(" "), code: done.code }, isError: done.code !== 0 };
		},
	}));
}
