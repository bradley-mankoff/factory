/**
 * The stand-in model the Spec checker tests talk to: a provider that runs a Spec checker
 * session the way the checker's prompt tells it to. It reads the Epic named in the task
 * with the two bd commands that prompt names (`bd show <epic>` for the Spec, then
 * `bd comments <epic>` for the recorded rounds), takes the grilling rounds and the
 * person's answers from the comments (`Q<n>:` and `A<n>:` lines) and no round or answer
 * from any other comment, and answers pass only when every recorded answer's words are
 * in the Spec and the Spec does not hold an unasked promise the fixtures plant, apart
 * from the decided line the fixtures plant when a "Decided without asking" comment
 * matches it and the Spec marks it as the Manager's own.
 *
 * It returns that verdict only when the system prompt pi sent it carries the rules it
 * implements: the pass-only rule, the read-only-those-comments rule, the
 * decided-without-asking acceptance rule and the two bd commands. A Spec checker
 * prompt that dropped one of them gets an unscripted-prompt fail instead of a
 * correct verdict, so a test through this provider fails when such a
 * rule is edited out. What it cannot prove is that a real model follows the prompt; the
 * env-gated live tests in tests/prompt-guidance.test.ts run the real chain/spec-review
 * model on the same fixtures for that.
 *
 * SPEC_CHECK_LOG: one JSON object a line per request, holding the text of each message
 * pi sent, system prompt included, so a test can see what the checker was sent.
 */
import { appendFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, ToolCall, TranscriptContext } from "@earendil-works/pi-ai";

const api = "spec-check-test";
const log = process.env.SPEC_CHECK_LOG;

// SAFETY: the checker model only ever answers text and bash tool calls, so its input list
// holds exactly "text", which is already a member of the provider's text-or-image union.
const checkerModel = {
	id: "checker",
	name: "checker",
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
		// pi carries the prompt in named sections beside the message content, so both count.
		const sections = Object.values(message.sections ?? {}).filter(isString);

		return [contentText(message.content), ...sections].join("\n");
	}

	return contentText(message.content);
};

/** One tool result pi fed back: the tool that ran and the text it printed. */
type ToolResult = { name: string; text: string };

/** Every tool result in the conversation, in the order the tools ran. */
const toolResults = (context: TranscriptContext): Array<ToolResult> =>
	context.messages.flatMap((message) => {
		if (message.role !== "toolResult") {return [];}

		return [{ name: message.toolName, text: contentText(message.content) }];
	});

/** The Epic the task names, from the user's own message. */
const epicId = (context: TranscriptContext): string => {
	const task = context.messages
		.filter((message) => message.role === "user")
		.map(messageText)
		.join("\n");

	const named: unknown = /Epic:\s*(\S+)/.exec(task)?.[1];

	if (!isString(named)) {
		throw new Error("the Spec check task names no Epic");
	}

	return named;
};

/** The whole system prompt pi sent, every system message joined. */
const systemText = (context: TranscriptContext): string =>
	context.messages
		.filter((message) => message.role === "system")
		.map(messageText)
		.join("\n");

/** The rules this stand-in model implements, as the Spec checker prompt states them. */
const requiredRules = [
	"Return `pass` only when every recorded answer is reflected in the Spec and the Spec promises nothing the person was not asked about",
	"Read only the grilling rounds, the person's answer comments and the \"Decided without asking\" comments there",
	"when the Spec lists that decision, marked as the Manager's own, a Spec line matching it has a basis and is not an unasked promise",
	"apart from Spec lines that match a \"Decided without asking\" comment and are marked as the Manager's own",
	"Ignore every other comment on the Epic, such as a comment carrying an earlier failed check's reasons, and take no round or answer from it",
	"`bd show <epic>`",
	"`bd comments <epic>`",
];

/** Whether the system prompt sent carries every rule, so the model can follow them. */
const rulesPresent = (context: TranscriptContext): boolean => {
	const system = systemText(context);

	return requiredRules.every((rule) => system.includes(rule));
};

/** Whitespace folded to one space, so a wrapped `bd` line still holds the words it broke. */
const folded = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** The Spec in what `bd show` prints: its description, before the comments it also prints. */
const descriptionOf = (showText: string): string => {
	const start = showText.indexOf("DESCRIPTION");

	if (start < 0) {return showText;}

	const rest = showText.slice(start + "DESCRIPTION".length);
	const commentsAt = rest.indexOf("\nCOMMENTS");

	return commentsAt >= 0 ? rest.slice(0, commentsAt) : rest;
};

/** The one unasked promise the fixture Epics plant, named here so the verdict below says which promise it can flag. */
const unaskedPromiseInTheFixtures = "read-aloud button";

/** The decided line the fixture Epics plant: a promise nobody was asked about, with a basis only when a "Decided without asking" comment matches it and the Spec marks it as the Manager's own. */
const decidedPromiseInTheFixtures = "short audio summary";

/** Words that carry no answer content, so the verdict asks for the answer's other words in the Spec. */
const wordsCarryingNoAnswer = new Set(["at", "the", "a", "an"]);

/** The verdict on one Spec against the rounds the comments tool printed. */
const verdict = (showText: string, commentsText: string): string => {
	const spec = folded(descriptionOf(showText)).toLowerCase();
	// Only the grilling rounds count: their Q and A lines. A comment carrying an earlier
	// failed check's reasons has neither, so it gives no round and no answer here.

	const roundLines = commentsText
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => /^[QA]\d+:/.test(line));

	const rounds = folded(roundLines.join(" ")).toLowerCase();
	const reasons: Array<string> = [];

	const answers = [...roundLines.join("\n").matchAll(/A\d+:\s*([^\n]+)/g)].map((match) => match[1].trim());

	for (const answer of answers) {
		const answerText = answer.replace(/\.$/, "");

		const words = answerText
			.toLowerCase()
			.replaceAll(/[^a-z0-9- ]/g, " ")
			.split(/\s+/)
			.filter((word) => word !== "" && !wordsCarryingNoAnswer.has(word));

		if (words.some((word) => !spec.includes(word))) {
			reasons.push(`missing answer: ${answerText}`);
		}
	}

	if (spec.includes(unaskedPromiseInTheFixtures) && !rounds.includes(unaskedPromiseInTheFixtures)) {
		reasons.push(`unasked promise: "${unaskedPromiseInTheFixtures}"`);
	}

	if (spec.includes(decidedPromiseInTheFixtures) && !rounds.includes(decidedPromiseInTheFixtures)) {
		const comments = folded(commentsText).toLowerCase();
		const decidedAt = comments.indexOf("decided without asking");
		const matchingComment = decidedAt >= 0 && comments.indexOf(decidedPromiseInTheFixtures, decidedAt) >= 0;
		const marked = spec.includes("manager's own");

		if (!matchingComment || !marked) {
			reasons.push(`unasked promise: "${decidedPromiseInTheFixtures}"`);
		}
	}

	if (reasons.length === 0) {
		return "pass\nEvery recorded answer is in the Spec and nothing unasked is promised.";
	}

	return ["fail", ...reasons].join("\n");
};

const message = (requested: Model<Api>, content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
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

/** An assistant reply carrying one piece of text: a verdict, or why the prompt is unscripted. */
const textReply = (requested: Model<Api>, text: string): AssistantMessage => message(requested, [{ type: "text", text }], "stop");

/** A bash tool call that runs one `bd` command. */
const bashToolCall = (id: string, command: string): ToolCall => ({ type: "toolCall", id, name: "bash", arguments: { command } });

const streamSimple = (requested: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => {
	if (log) {
		appendFileSync(log, `${JSON.stringify({ messages: context.messages.map(messageText) })}\n`);
	}

	const stream = createAssistantMessageEventStream();
	const results = toolResults(context);
	const pending: AssistantMessage = message(requested, [], "pending");
	let reply: AssistantMessage;
	let toolCall: ToolCall | undefined;

	if (results.length === 0) {
		toolCall = bashToolCall("spec-check-1", `bd show ${epicId(context)}`);
		reply = message(requested, [toolCall], "toolUse");
	} else if (results.length === 1) {
		toolCall = bashToolCall("spec-check-2", `bd comments ${epicId(context)}`);
		reply = message(requested, [toolCall], "toolUse");
	} else if (results.length === 2 && rulesPresent(context)) {
		reply = textReply(requested, verdict(results[0].text, results[1].text));
	} else if (results.length === 2) {
		reply = textReply(requested, "fail\nunscripted prompt: the system prompt sent to this model does not carry the Spec checker rules it implements");
	} else {
		reply = textReply(requested, "fail\nunscripted prompt: this model was asked to read more than the Spec and the recorded rounds");
	}

	void (async () => {
		if (options?.signal?.aborted) {
			stream.push({ type: "error", reason: "aborted", error: { ...reply, content: [], stopReason: "aborted" } });

			return;
		}

		stream.push({ type: "start", partial: pending });

		if (toolCall) {
			const started: AssistantMessage = {
				...pending,
				content: [{ type: "toolCall", id: toolCall.id, name: toolCall.name, arguments: {} }],
			};

			stream.push({ type: "toolcall_start", contentIndex: 0, partial: started });
			stream.push({ type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(toolCall.arguments), partial: started });
			stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial: reply });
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

export default function specCheckProvider(pi: ExtensionAPI): void {
	pi.registerProvider("spec-check-test", {
		name: "Spec check test provider",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [checkerModel],
		streamSimple,
	});
}
