/**
 * tool-less-ember: a tool-less request that will run on a muse-sdk Ember model carries one
 * placeholder tool declaration, so the Muse host serves it under contributor mode instead
 * of refusing Ember (fac-as77.132.4 for a direct selection, fac-as77.132.6 for a Chain
 * request routed to Ember).
 *
 * The proven refusal (fac-as77.132.1): the @pipod/pi-muse-subscription provider marks a
 * request with no tools as ephemeral, and an ephemeral request starts its Muse host with
 * `--no-session-log`; under contributor mode the host then refuses muse-ember-1.0 and
 * muse-ember-1.1 while serving them in every other shape. Contributor mode stays on, so
 * this extension removes the false positive at the request's tool declarations instead:
 * when the request declares no tool at all and the model it will run on is
 * `muse-ember-1.1` or `muse-ember-1.0` on the `muse-sdk` provider, it adds the one
 * placeholder declaration below and changes nothing else. The session's own prompt and
 * conversation reach the model as they were; only the declared tool set gains the
 * placeholder.
 *
 * Which model a request will run on becomes known at two moments, so two seams add the
 * placeholder. A direct `muse-sdk/muse-ember-1.1` selection is known when pi builds the
 * request, and the context hooks below carry it (fac-as77.132.4). A `chain/<role>`
 * selection is not known then: pi-chains chooses the physical model for each request
 * after the context hooks have run, and pi then calls that model's provider with the
 * routed model in hand. A tool-less chain request routed to Ember therefore used to
 * waste a refused request and fall down the Chain (Epic review Run 7e139526,
 * request_id 1e0cc709). At session start this extension wraps the muse-sdk provider's
 * `streamSimple` — the routed-entry seam — and the wrapper adds the same placeholder to
 * a copy of the context's messages when the routed model is Ember and the request
 * declares no tool, then delegates to the provider's own stream. A request made outside
 * the agent loop, such as a compaction summary, reaches that same seam. A cache-warming
 * replay (`maxTokens` 1, which the provider answers without a host session) passes
 * through untouched.
 *
 * Both seams add the placeholder only while contributor mode resolves on, read the way
 * the @pipod provider resolves it (its `config.ts`): `PI_MUSE_SDK_CONTRIBUTOR` in the
 * environment, then `contributorMode` in the agent folder's `muse-sdk.json`, then the
 * saved Muse setting `contributor_mode_enabled`, else off. With contributor mode off
 * the host serves a tool-less Ember request as it stands (fac-as77.132.1), so the
 * placeholder would only cost tokens. This resolution copies the provider's current
 * precedence; if a later provider release changes that precedence, the worst outcome
 * here is a wasted placeholder or a fall down the Chain, never a request served by a
 * model other than the one pi routed to.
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
 * left untouched. The routed seam declares the same placeholder on the same messages, so
 * a Chain request routed to Ember pays the same 632 (re-measured for fac-as77.132.6; see
 * the Bead).
 *
 * Scope, kept to the proven shape: only a muse-sdk Ember model gains the placeholder, at
 * whichever seam first knows the request will run on it. The intermittent refusals of
 * logged, tool-carrying first turns (about 5 percent, mechanism unproven in
 * fac-as77.132.1) are a separate matter and are not addressed here. Wrapping the
 * provider is best-effort: where a folder has no muse-sdk provider, or its catalog names
 * no api for it when a session starts, nothing is wrapped and the direct context seam
 * still stands on its own. The wrapped provider is remembered for this load's life, so
 * a later session start in the same process wraps nothing twice; a `/reload` starts a
 * new load and wraps the wrapped provider again, which stays harmless because each
 * layer delegates onward and a placeholder already declared is never declared twice.
 *
 * Two request-time context hooks run the same check. `context_with_system` handlers own the
 * prompt and tool declarations pi sends, so adding the placeholder there is the direct
 * path. `context` handlers are registered for a pi whose context handlers still receive
 * system messages; where pi strips system messages before `context` handlers and restores
 * them after, the stripped list declares no tools whatever the session holds, so that
 * hook fires only when pi's active tool list is also empty. A placeholder already declared
 * is never declared twice.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ContextEventResult, ContextWithSystemEvent, ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The one placeholder declaration a tool-less Ember request carries. */
export const placeholderTool = {
	name: "placeholder",
	description:
		"Placeholder only. This conversation has no working tools, so do not call this tool; answer directly in text.",
	parameters: { type: "object", properties: {} },
};

/** Whether the model this request will run on is a muse-sdk Ember model, selected directly or routed to. */
function isEmberModel(model: { provider: string; id: string } | undefined): boolean {
	return (
		model !== undefined &&
		model.provider === "muse-sdk" &&
		(model.id === "muse-ember-1.1" || model.id === "muse-ember-1.0")
	);
}

/** A guard that checks a parsed JSON value is an object whose named fields can be read. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The contributor fields one settings JSON file names, decoded at that file's boundary. */
interface ContributorSettings {
	contributorMode?: "on" | "off";
	contributorModeEnabled?: boolean;
}

/** One settings file's contributor fields, or undefined where it is missing, unreadable or not an object. */
function readContributorSettings(file: string): ContributorSettings | undefined {
	if (!existsSync(file)) {return undefined;}

	try {
		const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));

		if (!isObject(parsed)) {return undefined;}

		return {
			contributorMode:
				"contributorMode" in parsed && (parsed.contributorMode === "on" || parsed.contributorMode === "off")
					? parsed.contributorMode
					: undefined,
			contributorModeEnabled:
				"contributor_mode_enabled" in parsed ? parsed.contributor_mode_enabled === true : undefined,
		};
	} catch {
		return undefined;
	}
}

/**
 * Whether contributor mode resolves on, the way the muse-sdk provider resolves it:
 * `PI_MUSE_SDK_CONTRIBUTOR` in the environment, then `contributorMode` in the agent
 * folder's `muse-sdk.json`, then the saved Muse setting `contributor_mode_enabled`
 * (under `$XDG_CONFIG_HOME/muse` when that is set, else `~/.config/muse`), else off.
 */
export function contributorModeOn(where: {
	env: Record<string, string | undefined>;
	agentDir: string;
	home: string;
}): boolean {
	const fromEnv = where.env.PI_MUSE_SDK_CONTRIBUTOR;

	if (fromEnv === "on" || fromEnv === "off") {
		return fromEnv === "on";
	}

	const fromAgent = readContributorSettings(join(where.agentDir, "muse-sdk.json"))?.contributorMode;

	if (fromAgent) {return fromAgent === "on";}

	const museDir = join(where.env.XDG_CONFIG_HOME || join(where.home, ".config"), "muse");

	return readContributorSettings(join(museDir, "settings.json"))?.contributorModeEnabled === true;
}

/**
 * The messages this request carries, with the placeholder declared, when the request is a
 * tool-less Ember request under contributor mode; otherwise undefined, and the request is
 * sent as it was. The given messages are not mutated: the system message carrying the
 * placeholder is a copy, so the session's own transcript keeps declaring no tool.
 */
export function withPlaceholderWhenToolLess(
	messages: ContextWithSystemEvent["messages"],
	model: { provider: string; id: string } | undefined,
	contributorOn: () => boolean,
): ContextEventResult | undefined {
	if (!isEmberModel(model) || !contributorOn()) {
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

/**
 * The provider's own stream, wrapped at the routed-entry seam: pi calls a model's stream
 * with the physical model it routed the request to, so the wrapper adds the placeholder
 * to a copy of the context when that routed model is Ember, the request declares no
 * tool and contributor mode is on, and delegates every request — placeholder or not —
 * to the original stream unchanged. A cache-warming replay passes through untouched.
 */
export function streamWithPlaceholderWhenToolLess<Model extends { provider: string; id: string }, Context extends { messages: ContextWithSystemEvent["messages"] }, Options extends { maxTokens?: number }, Result>(
	original: (model: Model, context: Context, options?: Options) => Result,
	contributorOn: () => boolean,
): (model: Model, context: Context, options?: Options) => Result {
	return (model, context, options) => {
		if (options?.maxTokens === 1) {
			return original(model, context, options);
		}

		const routed = isEmberModel(model) ? model : undefined;
		const result = withPlaceholderWhenToolLess(context.messages, routed, contributorOn);

		if (!result) {
			return original(model, context, options);
		}

		return original(model, { ...context, messages: result.messages }, options);
	};
}

/** Whether contributor mode resolves on just now, read from this process's own folders. */
function contributorOn(): boolean {
	return contributorModeOn({
		env: process.env,
		agentDir: process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"),
		home: homedir(),
	});
}

export default function toolLessEmber(pi: ExtensionAPI): void {

	/** The provider object this load wrapped, kept so a later session start wraps nothing twice. */
	let wrappedProvider: unknown;

	// Wrap the muse-sdk provider at the routed-entry seam (see the header): pi-chains
	// routing has already chosen the physical model by the time its stream is called.
	// The api is read from the provider's own catalog models, so the wrap follows the
	// provider pi actually loaded rather than naming an api string this file cannot know
	// will stay current. Where no such provider stands, wrapping is skipped silently.
	pi.on("session_start", (_event, ctx) => {
		try {
			const provider = ctx.modelRegistry.getProvider("muse-sdk");

			if (!provider || provider === wrappedProvider) {
				return;
			}

			const api = provider.getModels().find((model) => model.provider === "muse-sdk")?.api;

			if (!api) {
				return;
			}

			const original = provider.streamSimple.bind(provider);

			pi.registerProvider("muse-sdk", {
				api,
				streamSimple: streamWithPlaceholderWhenToolLess(original, contributorOn),
			});
			wrappedProvider = ctx.modelRegistry.getProvider("muse-sdk") ?? provider;
		} catch {
			// Best-effort by design: an unwrapped provider leaves the direct context seam below standing.
			return;
		}
	});

	pi.on("context_with_system", (event, ctx) => withPlaceholderWhenToolLess(event.messages, ctx.model, contributorOn));

	pi.on("context", (event, ctx) => {
		if (pi.getActiveTools().length > 0) {
			return undefined;
		}

		return withPlaceholderWhenToolLess(event.messages, ctx.model, contributorOn);
	});
}
