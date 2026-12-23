/**
 * Tool-less Ember: a tool-less request that will run on a muse-sdk Ember model carries one
 * placeholder tool declaration, so the Muse host serves it under contributor mode, and no
 * other request changes (fac-as77.132.4 for a direct selection; fac-as77.132.6 for a
 * request a Chain routes to Ember).
 *
 * Pi shows this extension the routed entry at one seam only. A `chain/<role>` selection
 * is what the context hooks see, and its routed entry is pi-chains' per-request choice,
 * made after those hooks; the muse-sdk provider's `streamSimple` is called with the
 * physical model routing chose, so wrapping it is the seam that knows the routed entry.
 * The context seam therefore still covers only a direct muse-sdk Ember selection, and
 * the provider seam below covers every request that reaches Ember, direct or routed.
 * Contributor mode is read the way the @pipod provider resolves it, and with it off no
 * seam adds the placeholder. That the Muse host then serves the request in both pi
 * folders, and that a request already carrying tools costs the same with and without
 * the extension, is proven by live probes recorded on the Bead, not by this test.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
	contributorModeOn,
	placeholderTool,
	streamWithPlaceholderWhenToolLess,
	withPlaceholderWhenToolLess,
} from "../project-manager/tool-less-ember.ts";

const ember11 = { provider: "muse-sdk", id: "muse-ember-1.1" };
const ember10 = { provider: "muse-sdk", id: "muse-ember-1.0" };
const spark = { provider: "muse-sdk", id: "muse-spark-1.3" };

const contributorOn = (): boolean => true;
const contributorOff = (): boolean => false;

const system = { role: "system", content: "You are pi.", timestamp: 1 };
const user = { role: "user", content: "Reply with exactly: pong", timestamp: 2 };

/** The tool names a message list declares on its system messages, read the way a provider reads them. */
function declaredTools(
	messages: Array<{ role: string; toolsAdded?: Array<{ name: string }>; toolsRemoved?: Array<{ name: string }> }>,
): Array<string> {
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

	return [...declared];
}

void test("a tool-less direct Ember 1.1 request gains the placeholder on its system message", () => {
	const result = withPlaceholderWhenToolLess([system, user], ember11, contributorOn);

	assert.deepEqual(result?.messages?.length, 2);
	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
	assert.equal(result?.messages?.[0]?.role, "system");
	assert.equal(result?.messages?.[1], user, "the conversation itself is carried unchanged");
});

void test("a tool-less direct Ember 1.0 request gains the placeholder too", () => {
	const result = withPlaceholderWhenToolLess([system, user], ember10, contributorOn);

	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
});

void test("a tool-less direct Ember request gains nothing while contributor mode is off", () => {
	assert.equal(withPlaceholderWhenToolLess([system, user], ember11, contributorOff), undefined);
	assert.equal(withPlaceholderWhenToolLess([system, user], ember10, contributorOff), undefined);
});

void test("the session's own messages are not mutated by gaining the placeholder", () => {
	const messages = [system, user];

	withPlaceholderWhenToolLess(messages, ember11, contributorOn);

	assert.deepEqual(messages, [system, user]);
	assert.equal("toolsAdded" in system, false, "the session transcript still declares no tool");
});

void test("an Ember request that already declares a tool is left untouched", () => {
	const tooled = [
		{ ...system, toolsAdded: [{ name: "read", description: "Read a file", parameters: { type: "object" } }] },
		user,
	];

	assert.equal(withPlaceholderWhenToolLess(tooled, ember11, contributorOn), undefined);
});

void test("a tool declared and then removed leaves the request tool-less, so the placeholder is gained", () => {
	const removed = [
		{ ...system, toolsAdded: [{ name: "read", description: "Read a file", parameters: { type: "object" } }] },
		{ role: "system", content: "", toolsRemoved: [{ name: "read" }], timestamp: 3 },
		user,
	];

	const result = withPlaceholderWhenToolLess(removed, ember11, contributorOn);

	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
});

void test("a placeholder already declared is not declared twice", () => {
	const carried = [{ ...system, toolsAdded: [{ ...placeholderTool }] }, user];

	assert.equal(withPlaceholderWhenToolLess(carried, ember11, contributorOn), undefined);
});

void test("a tool-less request to any other selected model gains nothing at the context seam", () => {
	// A `chain/<role>` selection is listed here on purpose: the context seam cannot know
	// the entry pi-chains will route it to, so it adds nothing; the provider seam below
	// is where a routed-to-Ember Chain request gains the placeholder (fac-as77.132.6).
	for (const model of [
		spark,
		{ provider: "muse-sdk", id: "muse-wonder-1.0" },
		{ provider: "opencode-go", id: "muse-ember-1.1" },
		{ provider: "chain", id: "gm" },
		{ provider: "chain", id: "pm" },
		undefined,
	]) {
		assert.equal(withPlaceholderWhenToolLess([system, user], model, contributorOn), undefined, JSON.stringify(model));
	}
});

void test("a tool-less Ember request with no system message gains a leading one carrying the placeholder", () => {
	const result = withPlaceholderWhenToolLess([user], ember11, contributorOn);
	const head = result?.messages?.[0];

	assert.equal(head?.role, "system");
	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
	assert.equal(result?.messages?.[1], user);
});

/** A stand-in provider stream that records the model, context and options it was called with. */
function recordingStream() {
	const calls: Array<{
		model: { provider: string; id: string };
		context: { messages: Array<typeof system | typeof user> };
		options: { maxTokens?: number } | undefined;
	}> = [];

	const stream = (
		model: { provider: string; id: string },
		context: { messages: Array<typeof system | typeof user> },
		options?: { maxTokens?: number },
	): string => {
		calls.push({ model, context, options });

		return "streamed";
	};

	return { calls, stream };
}

void test("a Chain request routed to Ember gains the placeholder at the muse-sdk provider seam", () => {
	// Routing has already happened by the time a provider streams: pi-chains chose the
	// physical muse-sdk Ember model, so the provider sees Ember itself, here as a
	// chain/gm request routed to its first entry (fac-as77.132.6).
	for (const routed of [ember11, ember10]) {
		const { calls, stream } = recordingStream();
		const context = { messages: [system, user] };
		const wrapped = streamWithPlaceholderWhenToolLess(stream, contributorOn);

		assert.equal(wrapped(routed, context, undefined), "streamed");
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.model, routed, "the routed model reaches the provider unchanged");
		assert.deepEqual(declaredTools(calls[0]?.context.messages ?? []), ["placeholder"]);
		assert.notEqual(calls[0]?.context, context, "the provider receives a copy carrying the placeholder");
		assert.deepEqual(declaredTools(context.messages), [], "the caller's own context still declares no tool");
	}
});

void test("a routed Ember request gains nothing at the provider seam while contributor mode is off", () => {
	const { calls, stream } = recordingStream();
	const context = { messages: [system, user] };
	const wrapped = streamWithPlaceholderWhenToolLess(stream, contributorOff);

	wrapped(ember11, context, undefined);

	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.context, context, "the provider receives the context exactly as it was");
});

void test("a routed non-Ember request gains nothing at the provider seam", () => {
	for (const routed of [spark, { provider: "muse-sdk", id: "muse-wonder-1.0" }]) {
		const { calls, stream } = recordingStream();
		const context = { messages: [system, user] };
		const wrapped = streamWithPlaceholderWhenToolLess(stream, contributorOn);

		wrapped(routed, context, undefined);

		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.context, context, JSON.stringify(routed));
	}
});

void test("a routed Ember request that already declares a tool passes through unchanged", () => {
	const { calls, stream } = recordingStream();

	const context = {
		messages: [
			{ ...system, toolsAdded: [{ name: "read", description: "Read a file", parameters: { type: "object" } }] },
			user,
		],
	};

	const wrapped = streamWithPlaceholderWhenToolLess(stream, contributorOn);

	wrapped(ember11, context, undefined);

	assert.equal(calls[0]?.context, context);
});

void test("a cache-warming Ember request passes through unchanged", () => {
	const { calls, stream } = recordingStream();
	const context = { messages: [system, user] };
	const wrapped = streamWithPlaceholderWhenToolLess(stream, contributorOn);

	wrapped(ember11, context, { maxTokens: 1 });

	assert.equal(calls[0]?.context, context, "a warming replay keeps the exact context it warms");
});

/** One contributor-mode resolution against scratch folders holding only the files a case names. */
function contributorInScratch(
	files: { env?: Record<string, string>; agentSettings?: string; museSettings?: string; xdg?: boolean },
): boolean {
	const root = mkdtempSync(join(tmpdir(), "tool-less-ember-contributor-"));
	const agentDir = join(root, "agent");
	const home = join(root, "home");
	const museDir = files.xdg ? join(root, "xdg", "muse") : join(home, ".config", "muse");

	try {
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(museDir, { recursive: true });

		if (files.agentSettings !== undefined) {
			writeFileSync(join(agentDir, "muse-sdk.json"), files.agentSettings);
		}

		if (files.museSettings !== undefined) {
			writeFileSync(join(museDir, "settings.json"), files.museSettings);
		}

		const env = files.xdg ? { ...files.env, XDG_CONFIG_HOME: join(root, "xdg") } : { ...files.env };

		return contributorModeOn({ env, agentDir, home });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

void test("contributor mode resolves as the provider resolves it", () => {
	const savedOn = `{"contributor_mode_enabled":true}`;
	const savedOff = `{"contributor_mode_enabled":false}`;

	// The environment wins over the agent folder's settings and the saved Muse setting.
	assert.equal(contributorInScratch({ env: { PI_MUSE_SDK_CONTRIBUTOR: "off" }, museSettings: savedOn }), false);
	assert.equal(contributorInScratch({ env: { PI_MUSE_SDK_CONTRIBUTOR: "on" }, museSettings: savedOff }), true);

	// The agent folder's muse-sdk.json wins over the saved Muse setting.
	assert.equal(contributorInScratch({ agentSettings: `{"contributorMode":"off"}`, museSettings: savedOn }), false);
	assert.equal(contributorInScratch({ agentSettings: `{"contributorMode":"on"}`, museSettings: savedOff }), true);

	// The saved Muse setting decides when neither of those speaks, under $XDG_CONFIG_HOME when set.
	assert.equal(contributorInScratch({ museSettings: savedOn }), true);
	assert.equal(contributorInScratch({ museSettings: savedOff }), false);
	assert.equal(contributorInScratch({ museSettings: savedOn, xdg: true }), true);

	// Never saved anywhere is off, the provider's own default.
	assert.equal(contributorInScratch({}), false);
	assert.equal(contributorInScratch({ agentSettings: `{"contributorMode":"sometimes"}`, museSettings: savedOff }), false);
});

type FakeStream = (
	model: { provider: string; id: string },
	context: { messages: Array<typeof system | typeof user> },
	options?: { maxTokens?: number },
) => string;

interface FakeProvider {
	getModels: () => Array<{ provider: string; id: string; api: string }>;
	streamSimple: FakeStream;
}

interface FakeSessionContext {
	modelRegistry: { getProvider: (name: string) => FakeProvider | undefined };
}

interface FakeSessionEvent {
	type?: string;
}

type FakeHandler = (event: FakeSessionEvent, ctx: FakeSessionContext) => void;

interface FakeRegistration {
	api?: string;
	streamSimple?: FakeStream;
}

interface FakePi {
	on: (event: string, handler: FakeHandler) => void;
	getActiveTools: () => Array<string>;
	registerProvider: (name: string, config: FakeRegistration) => void;
	handlers: Map<string, Array<FakeHandler>>;
}

/** A guard that checks the loaded extension module before the test installs it. */
function isExtensionModule(value: unknown): value is { default: (pi: FakePi) => void } {
	return (
		typeof value === "object" &&
		value !== null &&
		"default" in value &&
		typeof value.default === "function"
	);
}

interface FakePiSet {
	pi: FakePi;
	registrations: Array<{ name: string; config: FakeRegistration }>;
}

/** A stand-in pi that records its handlers and provider registrations. */
function makeFakePi(): FakePiSet {
	const handlers = new Map<string, Array<FakeHandler>>();
	const registrations: Array<{ name: string; config: FakeRegistration }> = [];

	const pi: FakePi = {
		on: (event, handler) => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		getActiveTools: () => [],
		registerProvider: (name, config) => {
			registrations.push({ name, config });
		},
		handlers,
	};

	return { pi, registrations };
}

void test("the extension wraps the muse-sdk provider once, at session start, with the catalog's own api", async () => {
	const loaded: unknown = await import("../project-manager/tool-less-ember.ts");

	assert.ok(isExtensionModule(loaded), "the extension module loads");

	const { pi, registrations } = makeFakePi();
	const { calls, stream } = recordingStream();

	const fakeProvider: FakeProvider = {
		getModels: () => [{ provider: "muse-sdk", id: "muse-ember-1.1", api: "muse-code-sdk" }],
		streamSimple: stream,
	};

	const ctx: FakeSessionContext = { modelRegistry: { getProvider: () => fakeProvider } };
	const previous = process.env.PI_MUSE_SDK_CONTRIBUTOR;

	process.env.PI_MUSE_SDK_CONTRIBUTOR = "on";

	try {
		loaded.default(pi);

		for (const handler of pi.handlers.get("session_start") ?? []) {
			handler({}, ctx);
		}

		for (const handler of pi.handlers.get("session_start") ?? []) {
			handler({}, ctx);
		}

		assert.equal(registrations.length, 1, "a second session start wraps nothing twice");
		assert.equal(registrations[0]?.name, "muse-sdk");
		assert.equal(registrations[0]?.config.api, "muse-code-sdk", "the api is the catalog's own, not a literal here");

		const wrapped = registrations[0]?.config.streamSimple;

		assert.ok(wrapped, "session start registers a wrapping stream");
		wrapped(ember11, { messages: [system, user] }, undefined);
		assert.equal(calls.length, 1);
		assert.deepEqual(declaredTools(calls[0]?.context.messages ?? []), ["placeholder"]);
	} finally {
		if (previous === undefined) {
			delete process.env.PI_MUSE_SDK_CONTRIBUTOR;
		} else {
			process.env.PI_MUSE_SDK_CONTRIBUTOR = previous;
		}
	}
});

void test("the extension registers no provider where this folder has no muse-sdk provider", async () => {
	const loaded: unknown = await import("../project-manager/tool-less-ember.ts");

	assert.ok(isExtensionModule(loaded), "the extension module loads");

	const { pi, registrations } = makeFakePi();
	const ctx: FakeSessionContext = { modelRegistry: { getProvider: () => undefined } };

	loaded.default(pi);

	for (const handler of pi.handlers.get("session_start") ?? []) {
		handler({}, ctx);
	}

	assert.deepEqual(registrations, []);
});
