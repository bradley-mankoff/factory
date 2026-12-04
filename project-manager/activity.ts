/**
 * activity: keeps the Factory's session activity store current (fac-0r6.5).
 *
 * One extension, two kinds of session, because the store has two tables with their own
 * columns: a Project Manager's session appends a row for every turn, and each AI node of a
 * Run appends one row for its session, carrying the Run, the Workflow, the Bead, the node,
 * the model that answered, how the session ended and what it cost. Both appends are a
 * script call to bin/activity, never a model call, and the timeline that reads them back is
 * `factory sessions`.
 *
 * The extension does nothing outside a Factory session, and it tells the two apart by the
 * variables Archon and project-manager/start set: a Run node has WORKFLOW_ID, and a
 * Project Manager has FACTORY_PM_AGENT. A Run node inherits FACTORY_PM_AGENT from the
 * pane that started it, so WORKFLOW_ID is checked first and a Run never writes Manager
 * turns.
 *
 * A write that fails is left alone: the store is for debugging, so it must never turn a
 * turn or a Run into a failure when the disk is full or the command is not installed yet.
 * It runs to the end before its handler returns, because the run of a session is over at
 * `agent_settled` and a write still in flight when pi exits would be lost.
 */
import { execFileSync } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The assistant fields the writes read: pi's own message shape, kept small so this file
 * does not depend on a type that may move. */
type Reply = {
	provider?: string;
	model?: string;
	stopReason?: string;
	timestamp?: number;
	usage?: { totalTokens?: number; cost?: { total?: number } };
};

/** One command's stdout, or undefined when it could not run or exited nonzero. The write
 * is best effort, so every failure takes the same path: record nothing, break nothing. */
function stdoutOf(command: string, args: Array<string>, cwd: string): string | undefined {
	try {
		return execFileSync(command, args, { cwd, timeout: 5000, encoding: "utf8", maxBuffer: 1024 * 1024 });
	} catch {
		return undefined;
	}
}

/** A guard that checks a value is an object with readable fields before the extension reads them. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the extension reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The model that answered, as `provider/model`. A Chain can change the model from request
 * to request, so the answer's own provider and model are what was really used; the
 * session's model is the fallback when no reply carries one. */
function modelOf(reply: Reply | undefined, fallback: { provider?: string; id?: string } | undefined): string {
	if (reply?.provider && reply.model) {return `${reply.provider}/${reply.model}`;}

	if (fallback?.provider && fallback.id) {return `${fallback.provider}/${fallback.id}`;}

	return "unknown";
}

export default function activity(pi: ExtensionAPI): void {
	pi.on("turn_end", (event, ctx) => {
		const pane = process.env.FACTORY_PM_AGENT;

		if (process.env.WORKFLOW_ID || !pane) {return;}
		// SAFETY: Reply's every field is optional, so branding the turn's message never claims a field is present; modelOf, the timestamp and the usage all fall back when a field is missing.
		const reply = event.message as Reply;
		stdoutOf(
			"activity",
			["manager-turn", new Date(reply.timestamp ?? Date.now()).toISOString(), pane, ctx.cwd, String(event.turnIndex + 1), modelOf(reply, ctx.model), String(reply.usage?.totalTokens ?? 0), String(reply.usage?.cost?.total ?? 0)],
			ctx.cwd,
		);
	});

	pi.on("agent_settled", (event, ctx) => {
		const run = process.env.WORKFLOW_ID;

		if (!run) {return;}

		const replies = ctx.sessionManager
			.getEntries()
			.flatMap((entry) => (entry.type === "message" && entry.message.role === "assistant" ? [entry.message] : []));

		const last = replies[replies.length - 1];
		const cost = replies.reduce((total, reply) => total + (reply.usage?.cost?.total ?? 0), 0);
		// The Workflow comes from Archon's own record of the Run, and the Bead from the message
		// it recorded, which bin/activity reads through bin/bead, so a Run row means the same
		// thing as the Notice and the Bead it names. A failed read keeps the row: the Run id
		// and the spend are still worth having, and "unknown" is honest about what could not
		// be read.
		let workflow = "unknown";
		let runMessage = "";
		let node = "";

		try {
			const executionParsed: unknown = JSON.parse(process.env.ARCHON_NODE_EXECUTION ?? "{}");

			if (isObject(executionParsed) && "path" in executionParsed && isString(executionParsed.path)) {
				node = executionParsed.path;
			}

			const runParsed: unknown = JSON.parse(stdoutOf("archon", ["workflow", "get", run, "--json"], ctx.cwd) ?? "{}");

			if (isObject(runParsed)) {
				if ("workflow_name" in runParsed) {
					const name: unknown = runParsed.workflow_name;

					if (isString(name) && name) {
						workflow = name;
					}
				}

				if ("user_message" in runParsed) {
					const message: unknown = runParsed.user_message;

					if (isString(message)) {
						runMessage = message;
					}
				}
			}
		} catch {
			// Nothing here is worth failing a session for; the empty fields say so.
		}

		const outcome = event.aborted ? "aborted" : last?.stopReason === "error" ? "error" : "completed";
		stdoutOf(
			"activity",
			["run", new Date().toISOString(), run, node, workflow, runMessage, modelOf(last, ctx.model), outcome, String(cost)],
			ctx.cwd,
		);
	});
}
