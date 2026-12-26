/**
 * The outside service the pi-extension tests talk to: a provider that answers each request
 * with one line and records the conversation it was sent, so a test can see what pi sent it
 * and can drive a turn to its end.
 *
 * REPLY_TEST_LOG: one JSON object a line per request, holding the text of each message it
 * was sent.
 *
 * REPLY_TEST_HOLD: a file the reply waits for, the way a model that takes time holds its
 * turn open; unset, or with the file gone, the reply is immediate. A test writes the file
 * before a turn it wants to hold, so the turn is still running while the test reads what
 * else happens. A turn the session aborts, as the Human's Esc does, ends at once with an
 * aborted reply, so a held reply never outlives the abort.
 *
 * REPLY_TEST_FAIL: a file that makes each reply an error the session does not retry, the way
 * a provider that rejects the request ends a turn without the model answering anything.
 *
 * REPLY_TEST_COST: the dollar cost one reply reports, so a test that records spend has a
 * known number to look for. Unset or empty reports nothing, as before.
 *
 * REPLY_TEST_SCRIPT: a file holding a JSON array of the replies to make, one per request,
 * in order: {"text": "..."} answers with that text, {"bash": "..."} calls the bash
 * tool with that command, so a test can drive a turn that ran a shell command and then
 * answered; {"bashes": ["...", "..."]} calls the bash tool with several commands as
 * parallel tool calls in one reply; and {"read": "..."} calls pi's read tool with that
 * path, so a test can drive a turn that opened a file with the read tool. Once the array
 * is spent the reply is "answered"
 * again, as before. Unset
 * plans no replies, so every reply is "answered".
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";

const api = "reply-test";
const log = process.env.REPLY_TEST_LOG ?? "/dev/null";
const hold = process.env.REPLY_TEST_HOLD;
const fail = process.env.REPLY_TEST_FAIL;
const cost = Number(process.env.REPLY_TEST_COST ?? 0);
const scriptFile = process.env.REPLY_TEST_SCRIPT;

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

// SAFETY: the reply model only ever answers text, so its input list holds exactly
// "text", which is already a member of the provider's text-or-image input union.
const replyModel = {
	id: "reply",
	name: "reply",
	reasoning: false,
	input: ["text"] as Array<"text" | "image">,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 100_000,
	maxTokens: 4096,
};

/** A second model on the same provider, for a test that changes the session's model
 * mid-session: it reasons, so pi offers it thinking levels the first model has none of,
 * and its replies report the one-hour cache-write and reasoning counts the first model
 * does not report.
 *
 * SAFETY: the second model only ever answers text, so its input list holds exactly
 * "text", which is already a member of the provider's text-or-image input union. */
const replyTwoModel = {
	id: "reply-two",
	name: "reply-two",
	reasoning: true,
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

/** One planned reply: text to answer with, a bash command to run, several bash
 * commands run as parallel tool calls in one reply, or a read of one file path. */
type Planned = { text: string } | { bash: string } | { bashes: Array<string> } | { read: string };

/** The planned replies REPLY_TEST_SCRIPT names, or none when it names no readable array. */
const planned = (): Array<Planned> => {
	if (!scriptFile) {return [];}

	let parsed: unknown;

	try {
		parsed = JSON.parse(readFileSync(scriptFile, "utf8"));
	} catch {
		return [];
	}

	if (!Array.isArray(parsed)) {return [];}

	return parsed.flatMap((step): Array<Planned> => {
		if (!isRecord(step)) {return [];}

		const text: unknown = step.text;
		const bash: unknown = step.bash;
		const bashes: unknown = step.bashes;
		const read: unknown = step.read;

		if (isString(text)) {return [{ text }];}

		if (isString(bash)) {return [{ bash }];}

		if (Array.isArray(bashes) && bashes.every(isString)) {return [{ bashes }];}

		if (isString(read)) {return [{ read }];}

		return [];
	});
};

/** How many planned replies this session has made, so the next request takes the next one. */
let plannedUsed = 0;

/** The request messages the fixture recorded. */
function requestMessages(context: TranscriptContext): Array<Message> {
	return context.messages;
}

const message = (requested: Model<Api>, text: string): AssistantMessage => ({
	role: "assistant",
	content: [{ type: "text", text }],
	api: requested.api,
	provider: requested.provider,
	model: requested.id,
	// The second model reports every count pi can carry, as a provider that splits out
	// its one-hour cache writes and reasoning tokens does; the first reports neither.
	usage: requested.id === "reply-two"
		? {
				input: 3,
				output: 14,
				cacheRead: 5,
				cacheWrite: 16,
				cacheWrite1h: 7,
				reasoning: 8,
				totalTokens: 38,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
		}
		: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
		},
	stopReason: "stop",
	timestamp: Date.now(),
});

const streamSimple = (requested: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => {
	appendFileSync(
		log,
		`${JSON.stringify({
			messages: requestMessages(context).map(textOf),
		})}\n`,
	);
	const stream = createAssistantMessageEventStream();
	const text = "answered";
	const reply = message(requested, text);
	void (async () => {
		if (!(await released(options?.signal))) {
			stream.push({ type: "error", reason: "aborted", error: { ...reply, stopReason: "aborted" } });

			return;
		}

		if (fail && existsSync(fail)) {
			// A message pi does not retry, so the turn ends in the error and the session settles.
			const error = {
				...reply,
				content: [],
				stopReason: "error" as const,
				errorMessage: "invalid request: the reply test provider was told to fail",
			};

			stream.push({ type: "error", reason: "error", error });

			return;
		}

		// The next planned reply, taken only now that this request will be answered: a held
		// or failing request spends none. Past the plan the reply is "answered" again.
		const steps = planned();
		const step = plannedUsed < steps.length ? steps[plannedUsed] : undefined;

		if (step) {plannedUsed += 1;}

		if (step && !("text" in step)) {
			const toolCalls = "read" in step
				? [{ type: "toolCall" as const, id: `call-${plannedUsed}-0`, name: "read", arguments: { path: step.read } }]
				: ("bashes" in step ? step.bashes : [step.bash]).map((command, index) => ({ type: "toolCall" as const, id: `call-${plannedUsed}-${index}`, name: "bash", arguments: { command } }));

			const toolReply: AssistantMessage = {
				...reply,
				content: toolCalls,
				stopReason: "toolUse",
			};

			stream.push({ type: "start", partial: toolReply });
			toolCalls.forEach((toolCall, contentIndex) => {
				stream.push({ type: "toolcall_start", contentIndex, partial: toolReply });
				stream.push({ type: "toolcall_delta", contentIndex, partial: toolReply, delta: JSON.stringify(toolCall.arguments) });
				stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: toolReply });
			});
			stream.push({ type: "done", reason: "toolUse", message: toolReply });

			return;
		}

		const answer = step && "text" in step ? step.text : text;
		const answerReply = step && "text" in step ? message(requested, answer) : reply;

		stream.push({ type: "start", partial: answerReply });
		stream.push({ type: "text_start", contentIndex: 0, partial: answerReply });
		stream.push({ type: "text_delta", contentIndex: 0, delta: answer, partial: answerReply });
		stream.push({ type: "text_end", contentIndex: 0, content: answer, partial: answerReply });
		stream.push({ type: "done", reason: "stop", message: answerReply });
	})();

	return stream;
};

export default function replyTestProvider(pi: ExtensionAPI): void {
	pi.registerProvider("reply-test", {
		name: "Reply test provider",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [replyModel, replyTwoModel],
		streamSimple,
	});
}

/** The text a message carries (copied from pi-flows, so this fixture stands alone). */
const textOf = (message: Message): string => {
	const content: unknown = message.content;

	if (isString(content)) {return content;}

	if (!Array.isArray(content)) {return "";}

	return content
		.flatMap((part) => {
			if (!isRecord(part)) {return [];}

			const typeValue: unknown = part.type;
			const textValue: unknown = part.text;

			return typeValue === "text" && isString(textValue) ? [textValue] : [];
		})
		.join("\n");
};
