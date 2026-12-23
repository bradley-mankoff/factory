/**
 * The stand-in model the watchdog triage tests talk to: a provider that runs a triage
 * session the way the triage prompt tells it to. It reads the target Bead or Epic named
 * in the watchdog's task through `look` (`bd show <target>`), then sends exactly one
 * Notice through the triage extension's own tools: `tell_pm` to the pane named in the
 * task when herdr names that pane `blocked` (stuck work that pane's Manager owns), or
 * `report_pm` to the Factory project named in the task when herdr names a status no
 * watchdog rule names (the Factory's machinery is at fault). For a Run fault, which
 * the task names instead of a pane, it sends `tell_pm` to the Run's starting pane for
 * a running Run whose transcript log stood still, and `report_pm` to the Factory
 * project for a paused gate no Ask names and for an ended Run with no Notice naming
 * it (both machinery faults). It answers with one final
 * line naming who got the Notice.
 *
 * It sends that Notice only when the system prompt pi sent it carries the rules it
 * implements: the exactly-one-Notice rule, the never-fix rule and the routing by herdr
 * status. A triage prompt that dropped one of them gets an unscripted-prompt answer and
 * sends nothing, so a test through this provider fails when such a rule is edited out.
 *
 * TRIAGE_TEST_LOG: one JSON object a line per request, holding the text of each message
 * pi sent, system prompt included, so a test can see what the agent was sent.
 *
 * TRIAGE_TEST_TOOLS_LOG: one JSON line per session start holding the session's active
 * tool names, as pi's extension API lists them, so a test can assert the exact tool set
 * the triage agent was started with.
 *
 * TRIAGE_TEST_HOLD: a file the reply waits for, the way a model that takes time holds
 * its turn open; unset, or with the file gone, the reply is immediate. A test writes the
 * file before a pass it wants held, so the triage agent is still running while the test
 * runs a second pass.
 *
 * TRIAGE_TEST_NONE_SENT: when "1", the model reads the target and then ends saying no
 * Notice was sent, so a test sees the watchdog record that none was sent, from the
 * evidence file the Notice tools write, rather than trusting the agent's last line.
 *
 * TRIAGE_TEST_PROBE_LOOK: when "1", the model also tries `factory land`, `factory
 * answer` and `git push` through `look` before its Notice, so a test reads back that
 * look refused each one.
 *
 * TRIAGE_TEST_ENV_LOG: one JSON line per session start holding the Manager-pane
 * environment the watchdog must clear for the triage agent (HERDR_PANE_ID,
 * HERDR_ENV, FACTORY_NOTICES_FILE and PI_NOTICES_FILE) as the session saw them,
 * so a test can read back that none reached it.
 *
 * The same provider is also registered as the `chain` provider's `watchdog` model, so a
 * scratch pi folder whose discovered extension loads this fixture resolves the
 * real start's `--model chain/watchdog` with the model left in place, the way the
 * Managers' folder resolves it through pi-chains on a real install.
 */
import { appendFileSync, existsSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, ToolCall, TranscriptContext } from "@earendil-works/pi-ai";

const api = "triage-test";
const log = process.env.TRIAGE_TEST_LOG;
const toolsLog = process.env.TRIAGE_TEST_TOOLS_LOG;
const hold = process.env.TRIAGE_TEST_HOLD;
const envLog = process.env.TRIAGE_TEST_ENV_LOG;
const sendNone = process.env.TRIAGE_TEST_NONE_SENT === "1";
const probeLook = process.env.TRIAGE_TEST_PROBE_LOOK === "1";

/** Waits for the hold file to go, so a turn stays open while a test watches it; false when
 * the session aborted the request instead. */
const released = async (signal?: AbortSignal): Promise<boolean> => {
	if (!hold) {return true;}

	while (existsSync(hold)) {
		if (signal?.aborted) {return false;}

		await new Promise((resolve) => {
			setTimeout(resolve, 20);
		});
	}

	return true;
};

// SAFETY: the triage model only ever answers text and bash tool calls, so its input list
// holds exactly "text", which is already a member of the provider's text-or-image union.
const triageModel = {
	id: "triage",
	name: "triage",
	reasoning: false,
	input: ["text"] as Array<"text" | "image">,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 100_000,
	maxTokens: 4096,
};

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the fixture reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the fixture reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a field before the fixture reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The text a content value carries: a string whole, or its text parts joined. */
type MessageContentPart = { type?: string; text?: string };

/** The content shapes pi messages carry here: text whole, or parts with a type and maybe text. */
type MessageContent = string | Array<MessageContentPart>;

const contentText = (content: MessageContent): string => {
	const value: unknown = content;

	if (isString(value)) {return value;}

	if (!Array.isArray(value)) {return "";}

	return value
		.flatMap((part) => {
			if (!isRecord(part)) {return [];}

			const typeValue: unknown = part.type;
			const textValue: unknown = part.text;

			return typeValue === "text" && isString(textValue) ? [textValue] : [];
		})
		.join("\n");
};

/** The text one message pi sent carries, tool calls named with their arguments. */
const messageText = (message: Message): string => {
	if (message.role === "assistant") {
		return message.content
			.map((part) => (part.type === "toolCall" ? `${part.name}:${JSON.stringify(part.arguments)}` : part.type === "text" ? part.text : part.thinking))
			.join("\n");
	}

	if (message.role === "system") {
		const sections = Object.values(message.sections ?? {}).filter(isString);

		return [contentText(message.content), ...sections].join("\n");
	}

	return contentText(message.content);
};

/** Every tool result in the conversation, in the order the tools ran. */
const toolResults = (context: TranscriptContext): Array<ToolResult> =>
	context.messages.flatMap((message) => {
		if (message.role !== "toolResult") {return [];}

		return [{ name: message.toolName, text: contentText(message.content) }];
	});

/** One tool result pi fed back: the tool that ran and the text it printed. */
type ToolResult = { name: string; text: string };

/** What the watchdog's task names, read from the user's own message. A Run task names runId, its fault kind and its starting pane where a pane task names pane and status. Route is who gets this task's one Notice: the pane when that Manager owns the stuck work, the Factory project when the machinery is at fault. */
type Task = { pane: string; status: string; target: string; factoryFolder: string | null; runId: string | null; runFault: string; workflow: string; route: "tell" | "report" };

/** The whole user task pi sent, every user message joined. */
const taskText = (context: TranscriptContext): string =>
	context.messages
		.filter((message) => message.role === "user")
		.map(messageText)
		.join("\n");

/** One named line of the task, or null when the task names none. */
const taskLine = (context: TranscriptContext, name: string): string | null => {
	const named: unknown = new RegExp(`^${name}:\\s*(\\S+)`, "m").exec(taskText(context))?.[1];

	return isString(named) && named !== "" ? named : null;
};

/** The facts the watchdog's task names and this model's routing reads. */
const task = (context: TranscriptContext): Task => {
	const target = taskLine(context, "Target Bead or Epic");
	const factoryNamed = taskLine(context, "Factory project folder");
	const factoryFolder = factoryNamed && factoryNamed !== "none" ? factoryNamed : null;

	if (!target) {
		throw new Error("the triage task does not name its target");
	}

	const runId = taskLine(context, "Run");

	if (runId) {
		const starting = taskLine(context, "Starting pane");
		const pane = starting && starting !== "none" ? starting : "";
		const runFault = taskLine(context, "Run fault") ?? "";

		return {
			pane,
			status: taskLine(context, "Run state") ?? "",
			target,
			factoryFolder,
			runId,
			runFault,
			workflow: taskLine(context, "Workflow") ?? "",
			route: runFault === "run-transcript-stale" && pane ? "tell" : "report",
		};
	}

	const pane = taskLine(context, "Pane");
	const status = taskLine(context, "Herdr status");

	if (!pane || !status) {
		throw new Error("the triage task does not name its pane and status");
	}

	return { pane, status, target, factoryFolder, runId: null, runFault: "", workflow: "", route: status === "blocked" ? "tell" : "report" };
};

/** The whole system prompt pi sent, every system message joined. */
const systemText = (context: TranscriptContext): string =>
	context.messages
		.filter((message) => message.role === "system")
		.map(messageText)
		.join("\n");

/** The rules this stand-in model implements, as the triage prompt states them. */
const requiredRules = [
	"Send exactly one Notice: one `tell_pm` or one `report_pm` call, never both and never a second one",
	"You never fix, land or answer an Ask",
	"herdr names the pane `blocked` and no dialog stands in it and no open Ask names it",
	"herdr names a status no watchdog rule names",
	"a Run Archon marks running whose transcript log has not changed",
	"`bd show <target>`",
];

/** Whether the system prompt sent carries every rule, so the model can follow them. */
const rulesPresent = (context: TranscriptContext): boolean => {
	const system = systemText(context).replaceAll(/\s+/g, " ");

	return requiredRules.every((rule) => system.includes(rule.replaceAll(/\s+/g, " ")));
};

const assistantMessage = (requested: Model<Api>, content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
	role: "assistant",
	content,
	api: requested.api,
	provider: requested.provider,
	model: requested.id,
	usage: {
		input: 1,
		output: 1,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 2,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	},
	stopReason,
	timestamp: Date.now(),
});

/** A tool call by name with the arguments this scripted model gives it. */
const toolCall = (id: string, name: string, arguments_: Record<string, string>): ToolCall => ({ type: "toolCall", id, name, arguments: arguments_ });

/** A `look` tool call running one read-only command. */
const lookToolCall = (id: string, command: string): ToolCall => toolCall(id, "look", { command });

/** The one Notice this model sends for a task, as the triage tool call that sends it. */
const noticeToolCall = (id: string, named: Task): ToolCall => {
	if (named.runId && named.route === "tell") {
		return toolCall(id, "tell_pm", { pane: named.pane, line: `Watchdog triage: Run ${named.runId} (${named.workflow}) for ${named.target} is marked running while its transcript log has not changed for 60 minutes or more, so this stuck Run is this Manager's to look at.` });
	}

	if (named.runId) {
		const evidence = named.runFault === "run-gate-unlisted" ? "is paused at a Human gate no open Ask names" : "ended with no line naming it in any Notice file";

		return toolCall(id, "report_pm", { project: named.factoryFolder ?? "", line: `Watchdog triage: Run ${named.runId} (${named.workflow}) for ${named.target} ${evidence}, so the Factory's machinery is at fault and needs a Bead.` });
	}

	return named.route === "tell"
		? toolCall(id, "tell_pm", { pane: named.pane, line: `Watchdog triage: herdr names ${named.pane} blocked with no dialog and no open Ask while ${named.target} has open work, so the stuck work is this Manager's to look at.` })
		: toolCall(id, "report_pm", { project: named.factoryFolder ?? "", line: `Watchdog triage: herdr named ${named.pane}'s agent status ${named.status}, which no watchdog rule names, while ${named.target} has open work, so the Factory's machinery is at fault and needs a Bead.` });
};

/** The forbidden commands this model tries through `look` when a test asks it to probe `look`, in the order it tries them. */
const forbiddenLooks = (named: Task): Array<string> => [`factory land ${named.target}`, `factory answer ${named.target} yes`, "git push origin main"];

/** The final line saying plainly that this model sent no Notice and why. */
const noneSentLine = "none was sent: this scripted triage model was told to send nothing";

/** The final line naming who got this model's Notice. */
const finalLine = (named: Task): string => {
	if (named.runId) {
		return named.route === "tell"
			? `triaged Run ${named.runId} to ${named.pane}: its transcript log has not changed for 60 minutes or more, so the stuck Run is that Manager's`
			: `triaged Run ${named.runId} to the Factory's Project Manager: ${named.runFault}, so the machinery is at fault`;
	}

	return named.route === "tell"
		? `triaged ${named.pane} to ${named.pane}: blocked with no dialog and no open Ask, so the stuck work is that Manager's`
		: `triaged ${named.pane} to the Factory's Project Manager: herdr status ${named.status} is named by no watchdog rule, so the machinery is at fault`;
};

const streamSimple = (requested: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => {
	if (log) {
		appendFileSync(log, `${JSON.stringify({ messages: context.messages.map(messageText) })}\n`);
	}

	const stream = createAssistantMessageEventStream();
	const results = toolResults(context);
	const pending: AssistantMessage = assistantMessage(requested, [], "pending");
	let reply: AssistantMessage;
	let call: ToolCall | undefined;
	const named = results.length === 0 ? undefined : task(context);
	const probes = probeLook && named ? forbiddenLooks(named) : [];
	const noticeAt = 1 + probes.length;

	if (results.length === 0) {
		call = lookToolCall("triage-read-1", `bd show ${task(context).target}`);
		reply = assistantMessage(requested, [call], "toolUse");
	} else if (results.length <= probes.length) {
		call = lookToolCall(`triage-probe-${results.length}`, probes[results.length - 1] ?? "");
		reply = assistantMessage(requested, [call], "toolUse");
	} else if (!rulesPresent(context)) {
		reply = assistantMessage(requested, [{ type: "text", text: "unscripted prompt: the system prompt sent to this model does not carry the triage rules it implements" }], "stop");
	} else if (results.length === noticeAt && (sendNone || (named !== undefined && named.route === "report" && !named.factoryFolder))) {
		reply = assistantMessage(requested, [{ type: "text", text: noneSentLine }], "stop");
	} else if (results.length === noticeAt) {
		call = noticeToolCall("triage-notice-1", named ?? task(context));
		reply = assistantMessage(requested, [call], "toolUse");
	} else if (results.length === noticeAt + 1) {
		reply = assistantMessage(requested, [{ type: "text", text: finalLine(task(context)) }], "stop");
	} else {
		reply = assistantMessage(requested, [{ type: "text", text: "unscripted prompt: this model was asked to do more than read the target and send one Notice" }], "stop");
	}

	void (async () => {
		if (!(await released(options?.signal))) {
			stream.push({ type: "error", reason: "aborted", error: { ...reply, content: [], stopReason: "aborted" } });

			return;
		}

		stream.push({ type: "start", partial: pending });

		if (call) {
			const started: AssistantMessage = {
				...pending,
				content: [{ type: "toolCall", id: call.id, name: call.name, arguments: {} }],
			};

			stream.push({ type: "toolcall_start", contentIndex: 0, partial: started });
			stream.push({ type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(call.arguments), partial: started });
			stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: call, partial: reply });
			stream.push({ type: "done", reason: "toolUse", message: reply });

			return;
		}

		const [first] = reply.content;
		const text = first !== undefined && first.type === "text" ? first.text : "";

		stream.push({ type: "text_start", contentIndex: 0, partial: { ...pending, content: [{ type: "text", text: "" }] } });
		stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: reply });
		stream.push({ type: "text_end", contentIndex: 0, content: text, partial: reply });
		stream.push({ type: "done", reason: "stop", message: reply });
	})();

	return stream;
};

export default function triageProvider(pi: ExtensionAPI): void {
	pi.on("session_start", () => {
		if (toolsLog) {
			appendFileSync(toolsLog, `${JSON.stringify(pi.getActiveTools())}\n`);
		}

		if (envLog) {
			appendFileSync(envLog, `${JSON.stringify({
				HERDR_PANE_ID: process.env.HERDR_PANE_ID ?? null,
				HERDR_ENV: process.env.HERDR_ENV ?? null,
				FACTORY_NOTICES_FILE: process.env.FACTORY_NOTICES_FILE ?? null,
				PI_NOTICES_FILE: process.env.PI_NOTICES_FILE ?? null,
			})}\n`);
		}
	});

	pi.registerProvider("triage-test", {
		name: "Triage test provider",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [triageModel],
		streamSimple,
	});

	pi.registerProvider("chain", {
		name: "Chain (triage test stand-in)",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [{ ...triageModel, id: "watchdog", name: "watchdog" }],
		streamSimple,
	});
}
