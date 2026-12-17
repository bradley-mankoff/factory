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
 */
import { appendFileSync, existsSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";

const api = "reply-test";
const log = process.env.REPLY_TEST_LOG ?? "/dev/null";
const hold = process.env.REPLY_TEST_HOLD;
const fail = process.env.REPLY_TEST_FAIL;
const cost = Number(process.env.REPLY_TEST_COST ?? 0);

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
	usage: {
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

		stream.push({ type: "start", partial: reply });
		stream.push({ type: "text_start", contentIndex: 0, partial: reply });
		stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: reply });
		stream.push({ type: "text_end", contentIndex: 0, content: text, partial: reply });
		stream.push({ type: "done", reason: "stop", message: reply });
	})();

	return stream;
};

export default function replyTestProvider(pi: ExtensionAPI): void {
	pi.registerProvider("reply-test", {
		name: "Reply test provider",
		api,
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [replyModel],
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
