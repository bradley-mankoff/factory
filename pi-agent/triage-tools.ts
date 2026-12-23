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
 */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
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

	/** Sends this agent's one Notice through the bin program its caller names, or refuses it: the second-Notice, no-bin-folder, unfit-target and program-refused refusals tell_pm and report_pm share, so neither tool carries its own copy of them. `targetFits` is the caller's own rule for its target (a pane or Epic id holds no spaces; a project folder need only stand there), and `needsMessage` says so in the refusal when it does not hold. */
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

		const bin = triageBinFolder();

		if (!bin) {
			return { content: [{ type: "text", text: `refused: FACTORY_TRIAGE_BIN is not set, so ${notice.program} cannot be run.` }], details: { refused: "no bin folder" }, isError: true };
		}

		if (!notice.targetFits || !notice.line) {
			return { content: [{ type: "text", text: `refused: ${notice.needsMessage}` }], details: { refused: "target or line" }, isError: true };
		}

		const done = await pi.exec(join(bin, notice.program), [notice.target, notice.line], { cwd: notice.cwd, timeout: 120_000 });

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
