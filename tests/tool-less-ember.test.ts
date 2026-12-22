/**
 * Tool-less Ember: a tool-less request to a direct muse-sdk Ember model carries one
 * placeholder tool declaration, so the Muse host serves it under contributor mode
 * (fac-as77.132.4), and no other request changes.
 *
 * The seam is the extension's own decision, tested through its interface with known-good
 * literals: which models and which declared tool sets gain the placeholder, and that the
 * session's messages are not mutated. That the Muse host then serves the request in
 * both pi folders, and that a request already carrying tools costs the same with and
 * without the extension, is proven by live probes recorded on the Bead, not by this test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeholderTool, withPlaceholderWhenToolLess } from "../project-manager/tool-less-ember.ts";

const ember11 = { provider: "muse-sdk", id: "muse-ember-1.1" };
const ember10 = { provider: "muse-sdk", id: "muse-ember-1.0" };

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
	const result = withPlaceholderWhenToolLess([system, user], ember11);

	assert.deepEqual(result?.messages?.length, 2);
	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
	assert.equal(result?.messages?.[0]?.role, "system");
	assert.equal(result?.messages?.[1], user, "the conversation itself is carried unchanged");
});

void test("a tool-less direct Ember 1.0 request gains the placeholder too", () => {
	const result = withPlaceholderWhenToolLess([system, user], ember10);

	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
});

void test("the session's own messages are not mutated by gaining the placeholder", () => {
	const messages = [system, user];

	withPlaceholderWhenToolLess(messages, ember11);

	assert.deepEqual(messages, [system, user]);
	assert.equal("toolsAdded" in system, false, "the session transcript still declares no tool");
});

void test("an Ember request that already declares a tool is left untouched", () => {
	const tooled = [
		{ ...system, toolsAdded: [{ name: "read", description: "Read a file", parameters: { type: "object" } }] },
		user,
	];

	assert.equal(withPlaceholderWhenToolLess(tooled, ember11), undefined);
});

void test("a tool declared and then removed leaves the request tool-less, so the placeholder is gained", () => {
	const removed = [
		{ ...system, toolsAdded: [{ name: "read", description: "Read a file", parameters: { type: "object" } }] },
		{ role: "system", content: "", toolsRemoved: [{ name: "read" }], timestamp: 3 },
		user,
	];

	const result = withPlaceholderWhenToolLess(removed, ember11);

	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
});

void test("a placeholder already declared is not declared twice", () => {
	const carried = [{ ...system, toolsAdded: [{ ...placeholderTool }] }, user];

	assert.equal(withPlaceholderWhenToolLess(carried, ember11), undefined);
});

void test("a tool-less request to any other model gains nothing", () => {
	for (const model of [
		{ provider: "muse-sdk", id: "muse-spark-1.3" },
		{ provider: "muse-sdk", id: "muse-wonder-1.0" },
		{ provider: "opencode-go", id: "muse-ember-1.1" },
		{ provider: "chain", id: "pm" },
		undefined,
	]) {
		assert.equal(withPlaceholderWhenToolLess([system, user], model), undefined, JSON.stringify(model));
	}
});

void test("a tool-less Ember request with no system message gains a leading one carrying the placeholder", () => {
	const result = withPlaceholderWhenToolLess([user], ember11);
	const head = result?.messages?.[0];

	assert.equal(head?.role, "system");
	assert.deepEqual(declaredTools(result?.messages ?? []), ["placeholder"]);
	assert.equal(result?.messages?.[1], user);
});

