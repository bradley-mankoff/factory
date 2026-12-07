/**
 * Scout lookups: the gate that keeps a Scout from finishing before it has used each
 * lookup its task named as required (fac-60v.20.6).
 *
 * A Scout is one cheap pi run a Project Manager starts through pi's sample subagent
 * extension for a question whose answer it needs before going on (GLOSSARY.md, `Scout`).
 * The task names the lookups the Scout must use in a line of the form
 * `Lookups you must use: web_search, code-review-graph`, and this extension, which the
 * Managers' pi folder loads and each Scout run therefore inherits, records every tool
 * call the run makes and sends the run back, naming the lookups still missing, when it
 * tries to settle without them. Two send-backs is all it gets, the way pi-flows sends a
 * Run's node back twice before it may finish with its failures recorded (fac-qpv.3.1): a
 * Scout whose required lookup keeps failing says so in its answer instead of circling
 * forever on a broken tool.
 *
 * The extension reads only sessions whose system prompt holds the Scout's own first
 * line, `You are a Scout.`, so a Project Manager's own session, which names required
 * lookups when it writes a Scout's task, is never gated. A task that names no required
 * lookups settles as before. What counts as using a lookup is calling it: a pi tool by
 * its own name (`web_search`), a shell lookup by the program its bash command runs
 * (`code-review-graph`, `rg`, `bd memories`), so the gate needs no list of the lookups
 * there are and the pending tool-set decision can still change that set freely.
 */
import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionAPI,
	ExtensionContext,
	ToolCallEvent,
} from "@earendil-works/pi-coding-agent";

/** The Scout's own first line, which marks the sessions this gate reads. */
export const SCOUT_MARKER = "You are a Scout.";

/** How many times the gate sends one Scout back before it may finish without its lookups. */
const MAX_SEND_BACKS = 2;

/** A lookup name for the gate's comparison: lowercased with its whitespace collapsed. */
export function normalizeLookup(name: string): string {
	return name.toLowerCase().replaceAll(/\s+/g, " ").trim();
}

/** The required lookups a task names, as written, in the order they first appear. */
export function requiredLookupsOf(text: string): Array<string> {
	const required: Array<string> = [];
	const seen = new Set<string>();

	for (const line of text.split("\n")) {
		const match = /^\s*lookups you must use\s*:\s*(.+?)\s*$/i.exec(line);

		if (!match) {
			continue;
		}

		for (const name of match[1].split(",")) {
			const raw = name.trim();
			const key = normalizeLookup(raw);

			if (raw === "" || seen.has(key)) {
				continue;
			}

			seen.add(key);
			required.push(raw);
		}
	}

	return required;
}

/** Whether a parsed value is text. */
const isText = (value: unknown): value is string => typeof value === "string";

/** The lookups one bash command evidences, from the program each of its parts runs. */
export function evidencedFromBash(command: string): Array<string> {
	const evidenced: Array<string> = [];
	const seen = new Set<string>();

	const add = (name: string): void => {
		const key = normalizeLookup(name);

		if (key === "" || seen.has(key)) {
			return;
		}

		seen.add(key);
		evidenced.push(key);
	};

	for (const segment of command.split(/[;&|\n]+/)) {
		const words = segment
			.trim()
			.split(/\s+/)
			.map((token) => token.replaceAll(/^["']+|["']+$/g, ""))
			.filter((token) => token !== "" && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));

		if (words.length === 0) {
			continue;
		}

		const program = words[0].split("/").pop() ?? "";

		if (program === "") {
			continue;
		}

		add(program);

		if (program.toLowerCase() === "bd" && words.length > 1) {
			add(`bd ${words[1]}`);
		}
	}

	if (evidenced.length === 0) {
		evidenced.push("bash");
	}

	return evidenced;
}

/** A tool call's input that names the shell command it runs. */
type CommandInput = { readonly command: string };

/** Whether a tool call's input names the shell command it runs. */
export function hasCommand(input: unknown): input is CommandInput {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return false;
	}

	return isText(input.command);
}

/** The normalized lookups one tool call evidences: a pi tool by name, bash by program. */
export function evidencedLookups(toolName: string, command: string | undefined): Array<string> {
	const name = toolName.toLowerCase();

	if (name === "") {
		return [];
	}

	if (name !== "bash") {
		return [name];
	}

	if (command === undefined || command === "") {
		return ["bash"];
	}

	return evidencedFromBash(command);
}

/** The required lookups, as written, whose normalized form no recorded call evidenced. */
export function missingLookups(required: Array<string>, used: ReadonlySet<string>): Array<string> {
	return required.filter((name) => !used.has(normalizeLookup(name)));
}

/** A message part that carries text. */
type TextPart = { readonly type: string; readonly text: string };

/** Whether a message part carries text. */
const isTextPart = (part: unknown): part is TextPart => {
	if (typeof part !== "object" || part === null || Array.isArray(part)) {
		return false;
	}

	return part.type === "text" && isText(part.text);
};

/** An agent message as the gate reads it: its role fixes it, its content stays parsed. */
type ContextMessage = { readonly role: string; readonly content?: unknown };

/** The text an agent message carries, the way pi-flows reads it for its own marker. */
function textOf(message: ContextMessage): string {
	const content: unknown = message.content;

	if (content === undefined) {
		return "";
	}

	if (isText(content)) {
		return content;
	}

	if (!Array.isArray(content)) {
		return "";
	}

	return content.filter(isTextPart).map((part) => part.text).join("\n");
}

/** One gated session: the normalized lookups its tool calls have evidenced so far. */
type Session = { used: Set<string>; sendBacks: number };

const sessions = new Map<string, Session>();

/** A session's state, opened on first use and kept, so its evidence and send-backs stay put. */
const sessionFor = (ctx: ExtensionContext): Session => {
	const id = ctx.sessionManager.getSessionId();
	const session = sessions.get(id) ?? { used: new Set<string>(), sendBacks: 0 };
	sessions.set(id, session);

	return session;
};

/** Whether the session runs the Scout, the only session this gate reads. */
const isScout = (ctx: ExtensionContext): boolean => ctx.getSystemPrompt().includes(SCOUT_MARKER);

/** Records what one tool call evidences, in a Scout's session alone. */
const onToolCall = (event: ToolCallEvent, ctx: ExtensionContext): void => {
	if (!isScout(ctx)) {
		return;
	}

	const toolName: unknown = event.toolName;
	const input: unknown = event.input;

	if (!isText(toolName)) {
		return;
	}

	const session = sessionFor(ctx);

	for (const name of evidencedLookups(toolName, hasCommand(input) ? input.command : undefined)) {
		session.used.add(name);
	}
};

/** The task text the run was started with: the system prompt and every message so far. */
const taskTextOf = (ctx: ExtensionContext, event: AgentBeforeSettleEvent): string =>
	[ctx.getSystemPrompt(), ...event.context.contextMessages.map(textOf)].join("\n");

/**
 * Sends a Scout that tries to finish without its required lookups back with the ones
 * still missing, twice, the way pi-flows sends a node back; afterwards it may finish,
 * and its answer says what it could not use.
 */
const onBeforeSettle = (
	event: AgentBeforeSettleEvent,
	ctx: ExtensionContext,
): AgentBeforeSettleEventResult | undefined => {
	if (event.outcome !== "completed") {
		return undefined;
	}

	if (!isScout(ctx)) {
		return undefined;
	}

	const session = sessionFor(ctx);
	const missing = missingLookups(requiredLookupsOf(taskTextOf(ctx, event)), session.used);

	if (missing.length === 0) {
		return undefined;
	}

	if (session.sendBacks >= MAX_SEND_BACKS) {
		return undefined;
	}

	session.sendBacks += 1;

	return {
		entries: [
			{
				type: "custom_message",
				customType: "scout-lookups",
				content: `This is send-back ${session.sendBacks} of ${MAX_SEND_BACKS}: use each required lookup before you finish. Still missing: ${missing.join(", ")}. Use each missing lookup, then finish.`,
				display: true,
			},
		],
		continue: true,
	};
};

export default function scoutLookups(pi: ExtensionAPI): void {
	pi.on("tool_call", onToolCall);
	pi.on("agent_before_settle", onBeforeSettle);
}
