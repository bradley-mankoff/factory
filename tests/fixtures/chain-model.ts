/**
 * A stand-in for pi-chains' Chain model (fac-as77.144): pi-chains registers each role as a
 * virtual `chain/<role>` model offering only the "off" thinking level, and routes each
 * request to a physical seat itself, returning that seat and its own thinking level for
 * the request. A session on one therefore names no login or real model in its own
 * selection, and pi's session thinking level (`off`, the only one offered) is never the
 * level an answer ran at: the routed seat's level is the one on the answer pi records.
 * This fixture registers two such virtual models, `chain/pm` and `chain/work`, routing
 * every request to one physical seat at the model edge, so a test can hold a session on
 * a Chain before any announcement, can tell the level pi offers the session (`off`) from
 * the level the answer ran at, and can move a session from one Chain role to another
 * while an answer is still in flight. Each request is logged to `REPLY_TEST_LOG` as the
 * reply test provider logs its own, so a test can wait until a routed request is under
 * way. Each answer is built, with its time, before its request is logged, so a test that
 * has seen the line knows the answer's time has passed; any hold only delays its landing.
 *
 * RECORD_TEST_CHAIN_PROVIDER and RECORD_TEST_CHAIN_MODEL: the login and model of the
 * seat each request routes to. Unset, the seat is `claude-bridge`/`claude-opus-served`.
 * RECORD_TEST_CHAIN_THINKING: the thinking level the routed seat runs at. Unset, `high`.
 */
import { appendFileSync, existsSync } from "node:fs";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Model, ModelThinkingLevel, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The physical seat's provider and model ids, as a test named them in its environment. */
const seatProvider = process.env.RECORD_TEST_CHAIN_PROVIDER ?? "claude-bridge";
const seatModelId = process.env.RECORD_TEST_CHAIN_MODEL ?? "claude-opus-served";

/** The thinking levels a routed seat may run at, so an environment value outside them
 * falls back to `high` rather than routing a request pi cannot name a level for. */
const thinkingLevels = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** A guard that checks a value is one of the thinking levels pi can name. */
function isThinkingLevel(value: string | undefined): value is ModelThinkingLevel {
	return value !== undefined && thinkingLevels.has(value);
}

/** The thinking level the routed seat runs at: the environment's, or `high`. */
const seatThinking = (): ModelThinkingLevel => {
	const named = process.env.RECORD_TEST_CHAIN_THINKING;

	return isThinkingLevel(named) ? named : "high";
};

/** The one reply a routed request gets, in the shape pi's own answers take: the serving
 * seat names itself, as real chained answers do. It names no thinking level of its own:
 * the level is the routed request's, which pi puts on the answer it records. */
function reply(requested: Model<Api>): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text: "answered" }],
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
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

/** Whether the seat may answer yet: `REPLY_TEST_HOLD` names a file the reply waits
 * for, as the reply test provider's held reply does, so a test can read the record
 * while a routed request is still in flight. Unset, or with the file gone, the reply
 * is immediate. */
const released = async (signal?: AbortSignal): Promise<boolean> => {
	const hold = process.env.REPLY_TEST_HOLD;

	if (!hold) {return true;}

	while (existsSync(hold)) {
		if (signal?.aborted) {return false;}

		await new Promise((resolve) => {
			setTimeout(resolve, 20);
		});
	}

	return true;
};

const streamSimple = (requested: Model<Api>, _context: TranscriptContext, options?: SimpleStreamOptions) => {
	const answer = reply(requested);
	const log = process.env.REPLY_TEST_LOG;

	if (log) {appendFileSync(log, `${JSON.stringify({ messages: [requested.id] })}\n`);}

	const stream = createAssistantMessageEventStream();

	void (async () => {
		if (!await released(options?.signal)) {return;}

		stream.push({ type: "start", partial: answer });
		stream.push({ type: "done", reason: "stop", message: answer });
	})();

	return stream;
};

// SAFETY: the seat only ever answers text, so its input list holds exactly "text",
// which is already a member of the provider's text-or-image input union.
const seatConfig = {
	id: seatModelId,
	name: seatModelId,
	reasoning: true,
	input: ["text"] as Array<"text" | "image">,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 100_000,
	maxTokens: 4096,
};

/** The physical seat a routed request runs on, as pi's catalog would name it. */
const seatModel: Model<Api> = {
	...seatConfig,
	api: "reply-test",
	provider: seatProvider,
	baseUrl: "http://localhost:0",
};

export default function chainModelProvider(pi: ExtensionAPI): void {
	// The physical seat, answering at the model edge like any provider's model.
	pi.registerProvider(seatProvider, {
		name: "Chain seat test provider",
		api: "reply-test",
		apiKey: "test-key",
		baseUrl: "http://localhost:0",
		models: [seatConfig],
		streamSimple,
	});

	// Each Chain role itself, as pi-chains registers it: a virtual model under the
	// `chain` provider offering only "off", routing each request to the seat above
	// at the seat's own thinking level, whatever level the session was offered.
	for (const role of ["pm", "work"]) {
		pi.registerVirtualModel({
			provider: "chain",
			id: role,
			name: role,
			thinkingLevels: ["off"],
			input: ["text"],
			contextWindow: 100_000,
			maxTokens: 4096,
			route: () => ({ model: seatModel, thinkingLevel: seatThinking() }),
		});
	}
}
