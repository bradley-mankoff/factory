/**
 * activity: keeps the Factory's session activity store current (fac-0r6.5, fac-as77.144).
 *
 * The store holds four tables. The two older ones keep their own columns because a
 * Manager turn and a Run node track different things: `manager_sessions` holds one row
 * per Project Manager turn, and `runs` holds one row per AI node session of a Run,
 * carrying the Run, the Workflow, the Bead, the node, the model that answered, how the
 * session ended and what it cost; `factory sessions` reads both as the timeline. Beside
 * them stand the session record's two tables: `sessions`, one row per Factory session
 * holding what it is and what it is running on now, and `calls`, one row per model call
 * pi reports, holding its separate token counts as history. This extension writes all
 * four by a script call to bin/activity, never a model call; `activity sessions` and
 * `activity calls` print the new tables as JSON for a screen to read.
 *
 * The session record covers every session outside a Run for now (fac-as77.144.1): a
 * Manager's own session is a manager row, a session a Manager sends in pi's print or
 * JSON mode is a sub-agent row naming the sending pane, and any other session the
 * extension loads in is a sub-agent with no pane, because the person's own pi folder
 * never loads it. The extension writes that row at session start, on a change of model
 * or thinking level, on pi-chains' `pi-chains:serving` announcement and at each answer,
 * and at session end; a Run node writes no session row yet, only its old `runs` row
 * when it settles (fac-as77.144.2). It tells a Run apart by the variables Archon and
 * project-manager/start set: a Run node has WORKFLOW_ID, and a Project Manager has
 * FACTORY_PM_AGENT, which a Run node inherits from the pane that started it, so
 * WORKFLOW_ID is checked first and a Run never writes Manager turns. A sub-agent
 * inherits the same pane name, so its mode, not the name, tells it from its Manager
 * for the session record; its turns still land in the Manager's old turn log under
 * that pane name, exactly as they did before the session record, beside its own
 * rows, until fac-as77.144.4 removes the old tables. A session on a hand-picked
 * model is recorded from pi's own current login, model and thinking level,
 * always: no answer and no announcement changes them. A session on a Chain role
 * instead has one remembered seat, empty until known, set whole by whichever
 * happens last — pi-chains' announcement for this session naming the Chain role
 * it is on now, or an answer that named a real login (not `chain`) and began
 * after the last model change — and cleared by a model change; a thinking-level
 * change never touches it, and pi's session level for a Chain (always the `off`
 * it offered) is never recorded. An answer's own call row keeps the login,
 * model and level the answer ran on whatever the session has moved to since,
 * and its began role; an answer naming no real login takes the session row it
 * had when it began. At session start on a Chain, the seat is seeded from the
 * last answer on the branch that began after the branch's last model change, so
 * a reloaded or resumed session keeps the login, model and level it was already
 * running on, judged by when the answer began, not by where its entry stands —
 * and only when that last model change names the Chain role the session is on
 * now, so a start on another model seeds nothing and the seat stays empty until
 * an announcement or an answer sets it.
 *
 * A write that fails is left alone: the store is for debugging, so it must never turn a
 * turn or a Run into a failure when the disk is full or the command is not installed yet.
 * It runs to the end before its handler returns, because the run of a session is over at
 * `agent_settled` and a write still in flight when pi exits would be lost.
 */
import { execFileSync } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/** The assistant fields the writes read: pi's own message shape, kept small so this file
 * does not depend on a type that may move. */
type Reply = {
	role?: string;
	provider?: string;
	model?: string;
	thinkingLevel?: string;
	stopReason?: string;
	timestamp?: number;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		cacheWrite1h?: number;
		reasoning?: number;
		totalTokens?: number;
		cost?: { total?: number };
	};
};

/** One count as the store takes it: the number pi reported, or empty when pi reported
 * none, so a missing count is stored empty and never as zero. */
function countOf(count: number | undefined): string {
	return count === undefined ? "" : String(count);
}

/** One command's stdout, or undefined when it could not run or exited nonzero. The write
 * is best effort, so every failure takes the same path: record nothing, break nothing.
 * `env` replaces the environment the command inherits, for the one caller that must
 * word its answer the same way whatever Mac it runs on (see `pidStarted`). */
function stdoutOf(command: string, args: Array<string>, cwd: string, env?: NodeJS.ProcessEnv): string | undefined {
	try {
		return execFileSync(command, args, { cwd, timeout: 5000, encoding: "utf8", maxBuffer: 1024 * 1024, env });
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

/** The role a pane name carries: the prefixes bin/pm-pane names its kinds by, with
 * the Epic variables start exports for an Epic Manager or Owner ahead of them. */
function roleOf(pane: string): string {
	if (process.env.FACTORY_EO_EPIC) {return "eo";}

	if (process.env.FACTORY_EM_EPIC) {return "em";}

	if (pane === "gm" || pane.startsWith("gm-")) {return "gm";}

	if (pane.startsWith("pm-")) {return "pm";}

	if (pane.startsWith("em-")) {return "em";}

	if (pane.startsWith("eo-")) {return "eo";}

	return "";
}

/** The Epic a Manager leads, from the variable its start exports; empty for the rest. */
function epicOf(): string {
	return process.env.FACTORY_EO_EPIC ?? process.env.FACTORY_EM_EPIC ?? "";
}

/** What kind of session this is: a Manager's own session is interactive (or RPC, in
 * a test), and a session a Manager sent runs in pi's print or JSON mode under the
 * Manager's pane name. Any other session the extension loads in is a sub-agent: it
 * has no pane of its own, and the person's own pi folder never loads the extension. */
function kindOf(ctx: ExtensionContext, pane: string): string {
	if (ctx.mode === "print" || ctx.mode === "json") {return "sub-agent";}

	return pane ? "manager" : "sub-agent";
}

/** Whether the session's own model is a Chain role. Pi registers each role with only
 * the `off` thinking level, so pi's session thinking level says nothing about the
 * level a Chain request ran at, and is never recorded for a Chain. */
function isChain(ctx: ExtensionContext): boolean {
	return ctx.model?.provider === "chain";
}

export default function activity(pi: ExtensionAPI): void {
	// The session record's state for this process (fac-as77.144). A Chain session
	// has one remembered seat, `seat`, set whole by whichever of an announcement
	// for this session or a qualifying answer happens last, and cleared by a model
	// change. A hand-picked session remembers no seat: pi's own current model and
	// level are its record, always. `lastModelChangeAt` is when the session last
	// changed model as epoch milliseconds (0 until one is known), so an answer can
	// be judged by whether it began after that change. `answerBegan` is the
	// session row as it stood when the answer in flight began, taken at its turn
	// start, with the model-change time then standing: an answer's own call row
	// reads its role (and, naming no real login, its whole identity) from there,
	// never from wherever the session has moved to by the time it ends.
	type Identity = { role: string; login: string; model: string; thinking: string };

	type AnswerBegan = { identity: Identity; wasChain: boolean; modelChangeAt: number };

	let seat: Identity | undefined;
	let lastModelChangeAt = 0;
	let answerBegan: AnswerBegan | undefined;
	let lastCtx: ExtensionContext | undefined;
	let answerCount = 0;
	// Usage entries a scan has already seen, by entry id: pi's prompt-cache warmer
	// persists each refresh as one, in the idle time after an answer, so this recorder
	// picks refreshes up by scanning the session's entries rather than by event.
	const seenUsage = new Set<string>();
	let usageTimer: ReturnType<typeof setInterval> | undefined;
	let startedFor = "";
	let startedAt = "";
	let lastAnswerAt = "";
	let pidStartedCache: string | undefined;

	pi.on("turn_end", (event, ctx) => {
		const pane = process.env.FACTORY_PM_AGENT;

		// A session a Manager sends runs in print or JSON mode under the Manager's pane
		// name, and its turns land in the old turn log under that name exactly as they
		// did before the session record, beside the sub-agent's own new rows: the old
		// tables keep being written as they were until fac-as77.144.4 removes them.
		// (A Run node still never writes Manager turns; WORKFLOW_ID is checked first.)
		if (process.env.WORKFLOW_ID || !pane) {return;}

		// SAFETY: Reply's every field is optional, so branding the turn's message never claims a field is present; modelOf, the timestamp and the usage all fall back when a field is missing.
		const reply = event.message as Reply;
		// The old row keeps the same time value as the answer's call row, which
		// fac-as77.144.4 needs to match the two: the message's own timestamp when it
		// carries one (as pi's answers do), else the time its `message_end` used.
		const at = reply.timestamp !== undefined ? new Date(reply.timestamp).toISOString() : lastAnswerAt || new Date().toISOString();
		stdoutOf(
			"activity",
			["manager-turn", at, pane, ctx.cwd, String(event.turnIndex + 1), modelOf(reply, ctx.model), String(reply.usage?.totalTokens ?? 0), String(reply.usage?.cost?.total ?? 0)],
			ctx.cwd,
		);
	});

	pi.on("agent_settled", (event, ctx) => {
		const run = process.env.WORKFLOW_ID;

		if (!run) {return;}

		const replies = ctx.sessionManager
			.getEntries()
			.flatMap((entry) => (entry.type === "message" && entry.message.role === "assistant" ? [entry.message] : []));

		const last = replies.at(-1);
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

	// A Run node writes no session row or call row yet, only its old `runs` row above
	// (fac-as77.144.2), so the session record is wired up only outside a Run.
	if (process.env.WORKFLOW_ID) {return;}

	/** When this process started, as `ps` words it, so the store can tell this process
	 * from a later one that reuses its number. Empty when `ps` cannot say. The wording
	 * is pinned to UTC in the C locale, the same pin the reader in bin/activity uses:
	 * `lstart` otherwise speaks local time in the locale's words, so a reader in
	 * another time zone (or after Mac changed its own) would word a live process's
	 * start differently and read the session as gone. */
	const pidStarted = (): string => {
		if (pidStartedCache === undefined) {
			pidStartedCache = (stdoutOf("ps", ["-o", "lstart=", "-p", String(process.pid)], process.cwd(), { ...process.env, TZ: "UTC", LC_ALL: "C" }) ?? "").trim().split(/\s+/).join(" ");
		}

		return pidStartedCache;
	};

	/** What the session row says now, as separate role, login, model and thinking
	 * level. On a hand-picked model those last three are pi's own current values,
	 * always, and the role is the pane's for a Manager's own session and empty for
	 * a sub-agent, whose pane name is its Manager's. On a Chain role the role is
	 * the Chain's name before and after any answer, and login, model and level are
	 * the remembered seat's, empty until a seat is known: pi's own model there
	 * names no login and its level is only the off the Chain offered, so neither
	 * is ever read for a Chain. */
	const identityOf = (ctx: ExtensionContext): Identity => {
		if (isChain(ctx)) {
			const role = ctx.model?.id ?? "";

			return seat ? { ...seat, role } : { role, login: "", model: "", thinking: "" };
		}

		const pane = process.env.FACTORY_PM_AGENT ?? "";

		return {
			role: kindOf(ctx, pane) === "manager" ? roleOf(pane) : "",
			login: ctx.model?.provider ?? "",
			model: ctx.model?.id ?? "",
			thinking: ctx.thinkingLevel ?? "",
		};
	};

	/** Writes the session's row: one upsert in the store, at session start, on a change
	 * of model or thinking level, on an announcement, at each answer and at the end.
	 * A Run step writes no session row yet (fac-as77.144.2); its old row below stands. */
	const writeSession = (ctx: ExtensionContext, endedAt = ""): void => {
		const pane = process.env.FACTORY_PM_AGENT ?? "";
		const identity = identityOf(ctx);
		const sessionId = ctx.sessionManager.getSessionId();

		if (startedFor !== sessionId) {
			startedFor = sessionId;
			startedAt = new Date().toISOString();
		}

		stdoutOf(
			"activity",
			[
				"session", sessionId, kindOf(ctx, pane), pane, ctx.cwd, identity.role, epicOf(), "", "", "", "",
				identity.login, identity.model, identity.thinking, String(process.pid), pidStarted(), startedAt, new Date().toISOString(), lastAnswerAt, endedAt,
			],
			ctx.cwd,
		);
	};

	/** Writes one model call's history row, never to be changed: its time, the login,
	 * model and thinking level it ran on, each token count pi reported as its own
	 * field beside the total and the cost pi reported. A count pi did not report is
	 * passed empty. The entry id keys the row inside its session, so a call recorded
	 * twice is kept once. */
	const writeCall = (ctx: ExtensionContext, kind: string, at: string, entryId: string, identity: Identity, usage: Reply["usage"]): void => {
		stdoutOf(
			"activity",
			[
				"call", ctx.sessionManager.getSessionId(), kind, at, entryId, identity.login, identity.model, identity.thinking,
				countOf(usage?.input), countOf(usage?.output), countOf(usage?.cacheRead), countOf(usage?.cacheWrite), countOf(usage?.cacheWrite1h), countOf(usage?.reasoning),
				countOf(usage?.totalTokens), countOf(usage?.cost?.total),
			],
			ctx.cwd,
		);
	};

	/** The thinking level already known for a login and model: the known identity's
	 * own when it names that very login and model, else empty, because a level read
	 * from another seat would stand wrong for good in a call row. */
	const levelOf = (known: Identity | undefined, login: string, model: string): string =>
		known?.login === login && known.model === model ? known.thinking : "";

	/** The identity an answer's call row is recorded under. An answer that names a
	 * real login keeps its own provider and model and its own thinking level
	 * (`thinkingLevel` on pi's message, the level the request ran at — on a Chain,
	 * the routed seat's level), whatever the session has moved to since it began.
	 * Failing a level of its own, a hand-picked answer takes the session level it
	 * began at, and a Chain answer takes the began seat's level only when that
	 * seat is the very login and model it ran on — never pi's session level for a
	 * Chain, which is only the off it offered, so an unknown level stays empty
	 * rather than standing forever, wrong, in a call row that is never changed.
	 * An answer naming no real login (the chain itself, or none before it reached
	 * one) takes the whole session row as it stood when the answer began. In
	 * both cases the role is the began row's. */
	const answerIdentity = (began: AnswerBegan, reply: Reply): Identity => {
		if (reply.provider && reply.provider !== "chain") {
			const login = reply.provider;
			const model = reply.model ?? began.identity.model;

			const beganThinking = began.wasChain ? levelOf(began.identity, login, model) : began.identity.thinking;

			return { role: began.identity.role, login, model, thinking: reply.thinkingLevel || beganThinking };
		}

		return began.identity;
	};

	/** Reads the session's usage entries for prompt-cache refreshes not yet recorded.
	 * Pi's warmer persists a refresh as a `cache_warm` usage entry naming its own
	 * provider and model, and that entry is the call's only record, so the recorder
	 * scans for it on its events and on a short timer while the session lives. Every
	 * other usage entry is left out: usage a session only passes on from a sub-agent
	 * arrives the same way, and the sub-agent has its own rows, so counting it here
	 * would count one call twice. With `recordNew` false the scan only marks entries
	 * seen, which is how a resumed session treats calls its earlier process recorded. */
	const scanUsage = (ctx: ExtensionContext, recordNew: boolean): void => {
		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type !== "usage" || seenUsage.has(entry.id)) {continue;}

			seenUsage.add(entry.id);

			if (!recordNew || entry.kind !== "cache_warm") {continue;}

			// A refresh entry naming its own login or model keeps them, as the call
			// really ran on them; only a field it names none of its own takes the
			// session's identity at that moment. Its thinking level is the level of the
			// login and model it is recorded under: the session's, when those are the
			// session's own seat, and empty when the entry named a seat of its own,
			// whose level nothing reports — a wrong level here would stand forever in
			// a call row that is never changed.
			const sessionIdentity = identityOf(ctx);
			const login = entry.provider || sessionIdentity.login;
			const model = entry.model || sessionIdentity.model;

			const identity: Identity = { ...sessionIdentity, login, model, thinking: levelOf(sessionIdentity, login, model) };

			writeCall(ctx, "cache-refresh", entry.timestamp, entry.id, identity, entry.usage);
		}
	};

	/** Starts the periodic usage scan, replacing any scan a previous session started. */
	const startUsageScan = (): void => {
		if (usageTimer) {clearInterval(usageTimer);}

		usageTimer = setInterval(() => {
			if (lastCtx) {scanUsage(lastCtx, true);}
		}, 1000);
		usageTimer.unref();
	};

	/** Seeds the remembered seat from the branch a session starts on, and reads the
	 * branch's last model-change time into `lastModelChangeAt`. The seed is the
	 * last answer on the current branch that named a real login and began after
	 * that last model change — judged by the answer's own timestamp against the
	 * change's, not by where its entry stands, because an answer held across a
	 * model change lands after the change's entry though it began before it, and
	 * such an answer set no seat when it ended. The seed is taken only when the
	 * branch's last model change names the Chain role the session is on now:
	 * pi writes no model-change entry at a start on another model (it writes one
	 * at the next prompt), so a session resumed with `--model` onto a Chain
	 * still carries the stopped model's change on its branch, and seeding from
	 * it would pair the new role with the previous model's seat. With no model
	 * change on the branch, or one naming another model, nothing is seeded and
	 * the seat stays empty until an announcement or an answer sets it. A reload
	 * or a resumed session starts with no seat in memory, and a Chain session's
	 * own model names none, so without this its known login, model and level
	 * would blank until the next answer. Seeding writes no call row and touches
	 * neither the start time nor the time of last answer: it only fills the
	 * seat the next session-row write reads. A hand-picked model needs no seed —
	 * its own model and level already stand — but its branch's model-change time
	 * is still read, so the judgement an answer in flight is measured by means
	 * the same thing in this process as in the next. */
	const seedSeat = (ctx: ExtensionContext): void => {
		let seeded: Identity | undefined;
		let seededAt = 0;
		let lastModelChange: { provider: string; modelId: string } | undefined;

		lastModelChangeAt = 0;

		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "model_change") {
				const at = Date.parse(entry.timestamp);

				lastModelChangeAt = Number.isNaN(at) ? 0 : at;
				lastModelChange = { provider: entry.provider, modelId: entry.modelId };
				continue;
			}

			if (entry.type !== "message" || entry.message.role !== "assistant") {continue;}

			const message = entry.message;

			if (!message.provider || message.provider === "chain") {continue;}

			seeded = { role: "", login: message.provider, model: message.model ?? "", thinking: message.thinkingLevel ?? "" };
			seededAt = message.timestamp ?? 0;
		}

		if (!isChain(ctx) || !seeded || seededAt < lastModelChangeAt) {return;}

		if (!lastModelChange || lastModelChange.provider !== ctx.model?.provider || lastModelChange.modelId !== ctx.model?.id) {return;}

		seat = { ...seeded, role: ctx.model?.id ?? "" };
	};

	pi.on("session_start", (_event, ctx) => {
		lastCtx = ctx;
		const sessionId = ctx.sessionManager.getSessionId();

		if (startedFor !== sessionId) {
			startedFor = sessionId;
			startedAt = new Date().toISOString();
			lastAnswerAt = "";
			seat = undefined;
			answerBegan = undefined;
			answerCount = 0;
			seenUsage.clear();
		}

		seedSeat(ctx);
		scanUsage(ctx, false);
		writeSession(ctx);
		startUsageScan();
	});

	// A model change (a hand-picked model, or another Chain role as a model) clears
	// the remembered seat: an announcement and a last answer then speak of what the
	// session left, and the new model's own login and model stand instead. Its time
	// is kept, so answers are judged by whether they began after it.
	pi.on("model_select", (_event, ctx) => {
		lastCtx = ctx;
		seat = undefined;
		lastModelChangeAt = Date.now();
		writeSession(ctx);
		scanUsage(ctx, true);
	});

	// A thinking-level change never touches the remembered seat. On a hand-picked
	// model the row takes pi's new level at once, because identityOf reads pi's own
	// level; on a Chain the row is rewritten with the seat it already had, since a
	// Chain sets its level per request and pi's own level for a Chain is always the
	// off it offered.
	pi.on("thinking_level_select", (_event, ctx) => {
		lastCtx = ctx;
		writeSession(ctx);
		scanUsage(ctx, true);
	});

	/** The session row as an answer beginning now would read it. */
	const beginAnswer = (ctx: ExtensionContext): AnswerBegan => ({ identity: identityOf(ctx), wasChain: isChain(ctx), modelChangeAt: lastModelChangeAt });

	// An answer begins at its turn start, before its request goes out: remember the
	// session row as it stands then, with the model-change time then standing. A
	// model or thinking-level change while the answer is in flight moves the
	// session row at once, but the answer's own call row — and whether it may set
	// a Chain session's seat when it ends — is judged from this beginning.
	pi.on("turn_start", (_event, ctx) => {
		lastCtx = ctx;
		answerBegan = beginAnswer(ctx);
	});

	// pi-chains announces, on pi's shared event bus, whenever the seat a session's
	// request goes to changes: one `pi-chains:serving` event carrying the session id,
	// role, login, model and thinking level it now serves on. An announcement sets
	// a Chain session's remembered seat whole only when it is for this session and
	// names the Chain role this session is on now; an event for another session or
	// another role, and any event to a hand-picked session, changes nothing. The bus
	// handler gets no context of its own, so it writes through the last one captured.
	pi.events.on("pi-chains:serving", (data) => {
		if (!lastCtx || !isObject(data) || !isChain(lastCtx)) {return;}

		const rawSessionId: unknown = "sessionId" in data ? data.sessionId : undefined;
		const rawRole: unknown = "role" in data ? data.role : undefined;
		const rawLogin: unknown = "login" in data ? data.login : undefined;
		const rawModel: unknown = "model" in data ? data.model : undefined;
		const rawThinking: unknown = "thinking" in data ? data.thinking : undefined;

		if (!isString(rawSessionId) || rawSessionId !== lastCtx.sessionManager.getSessionId()) {return;}

		const announced: Identity = {
			role: isString(rawRole) ? rawRole : "",
			login: isString(rawLogin) ? rawLogin : "",
			model: isString(rawModel) ? rawModel : "",
			thinking: isString(rawThinking) ? rawThinking : "",
		};

		if (announced.role !== (lastCtx.model?.id ?? "")) {return;}

		seat = announced;
		writeSession(lastCtx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		lastCtx = ctx;
		scanUsage(ctx, true);

		if (usageTimer) {
			clearInterval(usageTimer);
			usageTimer = undefined;
		}

		writeSession(ctx, new Date().toISOString());
	});

	// A compaction's summary call and a branch summary are model calls that are not
	// answers: each gets its own call row, once, from the entry pi records it on, with
	// the login, model and thinking level of the seat the session is recorded under
	// at that moment, because those entries carry usage but no provider or model of
	// their own. On a Chain that level is the known seat's, and empty while no seat
	// is known — never the off the Chain offered the session. Neither moves the
	// session row at all, so neither changes its time of last answer.
	pi.on("session_compact", (event, ctx) => {
		lastCtx = ctx;
		const entry = event.compactionEntry;
		writeCall(ctx, "compaction", entry.timestamp, entry.id, identityOf(ctx), entry.usage);
	});

	pi.on("session_tree", (event, ctx) => {
		if (!event.summaryEntry) {return;}

		lastCtx = ctx;
		const entry = event.summaryEntry;
		writeCall(ctx, "branch-summary", entry.timestamp, entry.id, identityOf(ctx), entry.usage);
		scanUsage(ctx, true);
	});

	pi.on("agent_settled", (_event, ctx) => {
		lastCtx = ctx;
		scanUsage(ctx, true);
	});

	// Every answer pi reports gets its call row, the failed and stopped ones included:
	// `message_end` fires for each assistant message however it ended, while a turn
	// can hold several answers. The session row is written with it, so its time of
	// last answer moves only here, never for a call that is not an answer.
	pi.on("message_end", (event, ctx) => {
		lastCtx = ctx;
		// SAFETY: Reply's every field is optional, so branding the message never claims a field is present; the role check keeps only assistant messages.
		const reply = event.message as Reply;

		if (reply.role !== "assistant") {return;}

		answerCount += 1;
		const at = new Date(reply.timestamp ?? Date.now()).toISOString();
		lastAnswerAt = at;
		// The began row is the one taken at this answer's turn start. An answer
		// heard of with no turn start behind it falls back to the row now, judged
		// by its own timestamp against the last model change.
		const began = answerBegan ?? beginAnswer(ctx);
		const beganAfterModelChange = answerBegan ? began.modelChangeAt === lastModelChangeAt : (reply.timestamp ?? 0) >= lastModelChangeAt;

		answerBegan = undefined;
		const identity = answerIdentity(began, reply);

		// On a Chain still, an answer that named a real login and began after the
		// last model change sets the remembered seat whole, its level falling back
		// to the remembered level only for the same login and model it already
		// names. An answer that began before a model change sets nothing, so the
		// model the session moved to — hand-picked (which remembers no seat at all)
		// or another Chain role, whose seat was cleared — stands when it lands.
		// An answer naming `chain` names no seat, so it sets none either.
		if (isChain(ctx) && beganAfterModelChange && reply.provider && reply.provider !== "chain") {
			const thinking = identity.thinking || levelOf(seat, identity.login, identity.model);

			seat = { role: ctx.model?.id ?? "", login: identity.login, model: identity.model, thinking };
		}

		writeCall(ctx, "answer", at, `message-${String(reply.timestamp ?? Date.now())}-${answerCount}`, identity, reply.usage);
		writeSession(ctx);
		scanUsage(ctx, true);
	});
}
