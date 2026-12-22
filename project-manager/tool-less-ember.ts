/**
 * tool-less-ember: a tool-less request to a direct muse-sdk Ember model carries one
 * placeholder tool declaration, so the Muse host serves it under contributor mode
 * (fac-as77.132.4).
 *
 * The proven refusal (fac-as77.132.1): the @pipod/pi-muse-subscription provider marks a
 * request with no tools as ephemeral, and an ephemeral request starts its Muse host with
 * `--no-session-log`; under contributor mode the host then refuses muse-ember-1.0 and
 * muse-ember-1.1 while serving them in every other shape. Contributor mode stays on, so
 * this extension removes the false positive at the request's tool declarations instead:
 * when the request declares no tool at all and its model is `muse-sdk/muse-ember-1.1` or
 * `muse-sdk/muse-ember-1.0`, it adds the one placeholder declaration below and changes
 * nothing else. The session's own prompt and conversation reach the model as they were;
 * only the declared tool set gains the placeholder.
 *
 * The placeholder is a declaration only: pi has no tool by that name registered, so the
 * placeholder cannot run a command, read a file or change anything. Its description tells
 * the model not to call it and to answer directly in text. A model that calls it anyway
 * gets pi's no-such-tool error back and answers in text (observed in the probe below).
 *
 * The price, measured on 2026-12-22 in a copy of the Managers' folder with the prompt
 * "Reply with exactly: pong" (`--no-session --no-tools`): prompt tokens were 1318 for the
 * same tool-less shape without the placeholder (Ember served there only with contributor
 * mode off, and a Spark probe shows contributor mode itself adds no prompt tokens: 1318
 * with it on and off) and 1950 with the placeholder under contributor mode on, a rise of
 * 632 prompt tokens for the affected request. The rise is the Muse host's fixed toolset
 * overhead on its non-ephemeral path, not the placeholder's schema alone. The same
 * request with the session's real tools declared cost 12298 prompt tokens, and cost the
 * same with and without this extension, because a request that already declares tools is
 * left untouched.
 *
 * Scope, kept to the proven shape: only a direct `muse-sdk` Ember model is covered. A
 * `chain/<role>` selection is not covered, because the physical model a chained request
 * routes to is chosen per request by pi-chains and is not the model this extension sees.
 * Chained agent sessions also carry tools in their ordinary turns. The intermittent
 * refusals of logged, tool-carrying first turns (about 5 percent, mechanism unproven in
 * fac-as77.132.1) are a separate matter and are not addressed here.
 *
 * Two request-time hooks run the same check. `context_with_system` handlers own the
 * prompt and tool declarations pi sends, so adding the placeholder there is the direct
 * path. `context` handlers are registered for a pi whose context handlers still receive
 * system messages; where pi strips system messages before `context` handlers and restores
 * them after, the stripped list declares no tools whatever the session holds, so that
 * hook fires only when pi's active tool list is also empty. A placeholder already declared
 * is never declared twice.
 */
import type { ContextEventResult, ContextWithSystemEvent, ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The one placeholder declaration a tool-less direct Ember request carries. */
export const placeholderTool = {
	name: "placeholder",
	description:
		"Placeholder only. This conversation has no working tools, so do not call this tool; answer directly in text.",
	parameters: { type: "object", properties: {} },
};

/** Whether the model this request will use is a direct muse-sdk Ember model. */
function isDirectEmber(model: { provider: string; id: string } | undefined): boolean {
	return (
		model !== undefined &&
		model.provider === "muse-sdk" &&
		(model.id === "muse-ember-1.1" || model.id === "muse-ember-1.0")
	);
}

/**
 * The messages this request carries, with the placeholder declared, when the request is a
 * tool-less direct Ember request; otherwise undefined, and the request is sent as it was.
 * The given messages are not mutated: the system message carrying the placeholder is a
 * copy, so the session's own transcript keeps declaring no tool.
 */
export function withPlaceholderWhenToolLess(
	messages: ContextWithSystemEvent["messages"],
	model: { provider: string; id: string } | undefined,
): ContextEventResult | undefined {
	if (!isDirectEmber(model)) {
		return undefined;
	}

	const declared = new Set<string>();

	for (const message of messages) {
		if (message.role !== "system") {
			continue;
		}

		for (const removed of message.toolsRemoved ?? []) {
			declared.delete(removed.name);
		}

		for (const added of message.toolsAdded ?? []) {
			declared.add(added.name);
		}
	}

	if (declared.size > 0) {
		return undefined;
	}

	let at = -1;

	for (let index = messages.length - 1; index >= 0; index -= 1) {
		if (messages[index]?.role === "system") {
			at = index;
			break;
		}
	}

	if (at < 0) {
		const head = { role: "system", content: "", toolsAdded: [{ ...placeholderTool }], timestamp: Date.now() };

		return { messages: [head, ...messages] };
	}

	const carried = messages[at];

	if (carried === undefined || carried.role !== "system") {
		return undefined;
	}

	const next = messages.slice();
	next[at] = { ...carried, toolsAdded: [...(carried.toolsAdded ?? []), { ...placeholderTool }] };

	return { messages: next };
}

export default function toolLessEmber(pi: ExtensionAPI): void {
	pi.on("context_with_system", (event, ctx) => withPlaceholderWhenToolLess(event.messages, ctx.model));

	pi.on("context", (event, ctx) => {
		if (pi.getActiveTools().length > 0) {
			return undefined;
		}

		return withPlaceholderWhenToolLess(event.messages, ctx.model);
	});
}
