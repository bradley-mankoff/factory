/**
 * The stand-in model behind a real pi, for the runs of the grilling check that ask whether pi is called
 * rightly: one provider serving both roles scripts/grilling-check calls, answering as
 * grilling-check-answers.ts does.
 *
 * GRILLING_CHECK_LOG: one JSON object a line per request, holding the text of each
 * message pi sent, system prompt included, so a test can see what the grader was sent
 * and prove it carried no skill text.
 */
import { appendFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { answer } from "./grilling-check-answers.ts";

const api = "grilling-check-test";
const log = process.env.GRILLING_CHECK_LOG;

// SAFETY: this stub only ever answers text, so its input list holds exactly "text", which
// is already a member of the provider's text-or-image union.
const stubModel = {
	id: "stub",
	name: "stub",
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

/** The content shapes pi messages carry here: text whole, or parts with a type and maybe text. */
type MessageContent = string | Array<{ type?: string; text?: string }>;

/** The text a content value carries: a string whole, or its text parts joined. */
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

/** The whole system prompt pi sent, every system message joined. */
const systemText = (context: TranscriptContext): string =>
	context.messages
		.filter((message) => message.role === "system")
		.map(messageText)
		.join("\n");

/** Every user message pi sent, joined: the task a grading request carries its questions in. */
const userText = (context: TranscriptContext): string =>
	context.messages
		.filter((message) => message.role === "user")
		.map(messageText)
		.join("\n");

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

/** An assistant reply carrying one piece of text: a drafted round, or the grades. */
const textReply = (requested: Model<Api>, text: string): AssistantMessage => message(requested, [{ type: "text", text }], "stop");

const streamSimple = (requested: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => {
	if (log) {
		appendFileSync(log, `${JSON.stringify({ messages: context.messages.map(messageText) })}\n`);
	}

	const stream = createAssistantMessageEventStream();
	const reply = textReply(requested, answer(systemText(context), userText(context)));

	const pending: AssistantMessage = message(requested, [], "pending");

	void (async () => {
		if (options?.signal?.aborted) {
			stream.push({ type: "error", reason: "aborted", error: { ...reply, content: [], stopReason: "aborted" } });

			return;
		}

		stream.push({ type: "start", partial: pending });

		const [first] = reply.content;
		const text = first !== undefined && first.type === "text" ? first.text : "";

		stream.push({ type: "text_start", contentIndex: 0, partial: { ...pending, content: [{ type: "text", text: "" }] } });
		stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: reply });
		stream.push({ type: "text_end", contentIndex: 0, content: text, partial: reply });
		stream.push({ type: "done", reason: "stop", message: reply });
	})();

	return stream;
};

export default function grillingCheckProvider(pi: ExtensionAPI): void {
	pi.registerProvider("grilling-check-test", {
		name: "Grilling check test provider",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [stubModel],
		streamSimple,
	});
}
