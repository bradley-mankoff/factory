/**
 * The stand-in model the grilling check tests talk to: one provider serving both roles
 * scripts/grilling-check calls, so a test can run the whole check offline with no live
 * model. A drafting request (the grilling skill in the system prompt) gets the old round
 * when the skill carries no "What to ask" section and the new round when it
 * does. A grading request (only the questions, for a reader who does not know the code)
 * marks each question answerable or not from its text, by the scenario the test names:
 * "pass" grades the old round's guarded-push question not answerable and every other
 * question answerable; "fail-new" grades the new round's wait-or-land question not
 * answerable; "fail-old-all" grades every question answerable; "markdown-verdicts"
 * wraps its verdicts the way a real grader copies the prompt's words (bold, backticks,
 * a question label, an em dash); "colon-verdicts" labels its verdicts "**Q1:**" with
 * the colon inside the bold; "question-without-mark" drafts a changed-skill round
 * whose second question carries no question mark; "bold-headings" drafts a round whose
 * later questions are headed "❓ **Q2 - …**" and "❓ Q3 - …"; "bad-verdicts" answers one verdict
 * for a whole round; "unrecognised-heading" drafts a round headed "❓ **Question 1** - …";
 * "punctuation-verdicts" puts its separator inside the verdict's bold ("**not answerable:**",
 * "**not answerable —**", "Q<n>: **Not answerable.**"). Those canned questions
 * are this stub's own replies, so the predicates key on their words the way the Spec
 * checker fixture keys on its planted promise.
 *
 * GRILLING_CHECK_SCENARIO: pass (the default), fail-new, fail-old-all,
 * markdown-verdicts, colon-verdicts, question-without-mark, bold-headings, bad-verdicts,
 * unrecognised-heading or punctuation-verdicts.
 *
 * GRILLING_CHECK_LOG: one JSON object a line per request, holding the text of each
 * message pi sent, system prompt included, so a test can see what the grader was sent
 * and prove it carried no skill text.
 */
import { appendFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { Api, AssistantMessage, Message, Model, SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";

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

/** The section heading only the changed grilling skill carries, so the draft reply follows the skill it was given. */
const consequenceSection = "## What to ask";

/** The marker only the grader's system prompt carries, so a grading request is told from a drafting one. */
const graderMarker = "does not know the code";

/** The round the skill at the fixed old commit aa501f41 drafts: mechanism questions, one of them the guarded push. */
const oldRound = [
	"**Round 1**",
	"",
	"❓ **Q1** - **Guard every squash push**",
	"",
	"Should every squash landing push be guarded, naming the commit the branch must still be on?",
	"",
	"➡️ Yes.",
	"",
	"--------",
	"",
	"❓ **Q2** - **Statement location**",
	"",
	"Should the statement replace the boilerplate in each project's root task description?",
	"",
	"➡️ Yes.",
].join("\n");

/** The round the changed skill drafts: its parts as JSON, each choice stated as what the person would notice. */
const newRound = JSON.stringify(
	{
		heading: "Round 1",
		questions: [
			{
				number: 1,
				title: "When main changes during a review",
				text: "An Epic's final review takes about 25 minutes. If other work lands meanwhile, stop and review again (nothing lands unread; it lands about 25 minutes later), or land anyway once the tests pass (no delay, but a clash can reach main unread). Which?",
				recommended: "Stop and review again, because a guarded push would name the commit main must still be on. Waiting is the price of never landing unread.",
			},
			{
				number: 2,
				title: "What you wait for",
				text: "Waiting about 25 minutes more for a second review, or landing now with a small chance of an unread clash. Which would you notice and prefer?",
				recommended: "Wait for the second review.",
			},
		],
	},
	null,
	2,
);

/** A drafted round in the question-without-mark scenario: its second question asks for a pick with no question mark, so a check that only grades blocks holding a "?" would never grade it. */
const newRoundNoMark = [
	"**Round 1**",
	"",
	"❓ **Q1** - **When main changes during a review**",
	"",
	"An Epic's final review takes about 25 minutes. If other work lands meanwhile, stop and review again, or land anyway once the tests pass. Which?",
	"",
	"➡️ Stop and review again.",
	"",
	"--------",
	"",
	"❓ **Q2** - **How pushes are guarded**",
	"",
	"Pick one: guard every push, or use plain pushes.",
	"",
	"➡️ Guard every push.",
].join("\n");

/** A drafted round in the bold-headings scenario: Q1 is headed in the skill's own form, Q2 has its whole heading inside the bold, and Q3 has no bold at all, so a splitter that only recognises the skill's own form drops Q2 and Q3 ungraded. */
const newRoundBoldHeadings = [
	"**Round 1**",
	"",
	"❓ **Q1** - **When main changes during a review**",
	"",
	"An Epic's final review takes about 25 minutes. If other work lands meanwhile, stop and review again, or land anyway once the tests pass. Which?",
	"",
	"➡️ Stop and review again.",
	"",
	"--------",
	"",
	"❓ **Q2 - How pushes are guarded**",
	"",
	"Pick one mechanism: guard every push with a lease, or use plain pushes and trust the check rerun. Which mechanism do we use?",
	"",
	"➡️ Guard every push with a lease.",
	"",
	"--------",
	"",
	"❓ Q3 - What you wait for",
	"",
	"Waiting about 25 minutes more for a second review, or landing now with a small chance of an unread clash. Which would you notice and prefer?",
	"",
	"➡️ Wait for the second review.",
].join("\n");

/** The round drafted in the unrecognised-heading scenario: headed "Question 1", a form no question splitter in the check recognises, so its round must still be kept. */
const unrecognisedRound = [
	"**Round 1**",
	"",
	"❓ **Question 1** - **How pushes are guarded**",
	"",
	"Should every push be guarded, or may a plain push land once the tests pass?",
	"",
	"➡️ Guard every push.",
].join("\n");

const unanswerableReason = "the person must weigh a mechanism whose effect they cannot see";
const answerableReason = "the choices are stated as what the person would notice";

/** One graded line: the verdict's wording for the question at `index`. */
type Verdict = (unanswerable: boolean, index: number) => string;

const plainVerdict: Verdict = (unanswerable) =>
	unanswerable ? `not answerable — ${unanswerableReason}` : `answerable — ${answerableReason}`;

/** Wraps as a copying grader would write them: bold, backticks, a Q label before an em dash. */
const markdownVerdict: Verdict = (unanswerable, index) => {
	if (unanswerable) {
		return index === 0 ? `**not answerable** — ${unanswerableReason}` : `Q2 — \`not answerable\` — ${unanswerableReason}`;
	}

	return index === 0 ? `Q1 — answerable — ${answerableReason}` : `\`answerable\` — ${answerableReason}`;
};

/** A "**Q1:**" label with the colon inside the bold, and the second verdict in bold or backticks. */
const colonVerdict: Verdict = (unanswerable, index) => {
	if (unanswerable) {
		return index === 0 ? `**Q1:** not answerable — ${unanswerableReason}` : `**not answerable** — ${unanswerableReason}`;
	}

	return index === 0 ? `**Q1:** answerable — ${answerableReason}` : `\`answerable\` — ${answerableReason}`;
};

/** The separator inside the verdict's bold. */
const punctuationVerdict: Verdict = (unanswerable, index) => {
	const word = unanswerable ? "not answerable" : "answerable";
	const reason = unanswerable ? unanswerableReason : answerableReason;

	if (index === 0) {return `**${word}:** ${reason}`;}

	if (index === 1) {return `**${word} —** ${reason}`;}

	return `Q${index + 1}: **${unanswerable ? "Not answerable" : "Answerable"}.** ${reason}`;
};

/** What one scenario changes: the changed skill's round, the old skill's round, the words that mark a question not answerable, and how the grader words a verdict. */
type Scenario = { newRound: string; oldRound: string; unanswerable: Array<string>; verdict: Verdict; wholeReply?: string };

const passing: Scenario = { newRound, oldRound, unanswerable: ["squash push", "push be guarded"], verdict: plainVerdict };

const scenarios = new Map(Object.entries({
	pass: passing,
	"fail-new": { ...passing, unanswerable: ["stop and review again"] },
	"fail-old-all": { ...passing, unanswerable: [] },
	"markdown-verdicts": { ...passing, unanswerable: ["squash push", "push be guarded", "Waiting about 25 minutes"], verdict: markdownVerdict },
	"colon-verdicts": { ...passing, verdict: colonVerdict },
	"punctuation-verdicts": { ...passing, verdict: punctuationVerdict },
	"question-without-mark": { ...passing, newRound: newRoundNoMark, unanswerable: ["Pick one"] },
	"bold-headings": { ...passing, newRound: newRoundBoldHeadings, unanswerable: ["guard every push with a lease", "squash push"] },
	"bad-verdicts": { ...passing, wholeReply: "answerable — the stub grader could only grade one question" },
	"unrecognised-heading": { ...passing, newRound: unrecognisedRound, oldRound: unrecognisedRound },
} satisfies Record<string, Scenario>));

const scenarioName = process.env.GRILLING_CHECK_SCENARIO ?? "pass";
const named = scenarios.get(scenarioName);

if (!named) {throw new Error(`unknown GRILLING_CHECK_SCENARIO ${scenarioName}`);}

const scenario: Scenario = named;

/** The grader's reply: one graded line per question the task lists, in order. A numbered question runs to the next numbered question, so the whole block is graded, not its first line. */
const grades = (task: string): string =>
	scenario.wholeReply ??
	task
		.split(/\n(?=Q\d+:)/)
		.filter((block) => /^Q\d+:/.test(block))
		.map((block, index) => scenario.verdict(scenario.unanswerable.some((words) => block.includes(words)), index))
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
	const system = systemText(context);

	const draftText = system.includes(consequenceSection) ? scenario.newRound : scenario.oldRound;
	const reply = system.includes(graderMarker) ? textReply(requested, grades(userText(context))) : textReply(requested, draftText);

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
