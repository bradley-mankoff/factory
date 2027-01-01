/**
 * record: keeps the Factory's record of what each agent runs on, and of every model call.
 *
 * It writes three of the record's tables through bin/record (factory_core/record.py): one row a
 * conversation, replaced in place, with the login, model and thinking level it is on now, one
 * row a model call with each token count apart, and one row a guide opening (below). It loads in
 * the Managers' pi and in the Runs' pi, so a Manager, an agent a Manager sends and every AI step
 * of a Run each have their row from the moment they start. The person's own pi folder does not
 * load it.
 *
 * **Which login serves.** On a model picked by hand, the row is pi's own current login, model and
 * level. On a Chain role pi knows only the Chain, and offers it the level `off`, so neither is
 * recorded: the row holds one remembered seat, empty until known, set whole by whichever happens
 * last of pi-chains' `pi-chains:serving` announcement for this conversation and role, or an answer
 * that named a real login and began after the last model change. A model change clears it. At a
 * start on a Chain the seat is seeded from the last such answer on the branch, so a restarted
 * Manager does not show nothing until it next answers.
 *
 * **An answer's own row** keeps the login, model and level it ran on, whatever the conversation has
 * moved to since. A level nobody reported stays empty, because a call's row is never corrected.
 *
 * **Which guides were opened.** When a conversation in a Run starts the recorder notes that its
 * guide openings are being noted, and each playbook or design guide it then opens is noted with how:
 * by the reading tool or by a shell command. An opening counts only when pi's `tool_result` event
 * names a file in an installed `prompts/guides/` folder — at its lasting path or inside a
 * version's folder — and the result holds that file's first line, so a listing, a search for
 * names, a failed read and a project's own copy of a like-named file do not count. A second
 * opening of the same guide in the same conversation changes nothing. Whether a build's builder
 * opened what it should have is judged later from this record (`factory guides`); no review
 * reads it.
 *
 * A write that fails is left alone: the record must never turn a turn or a Run into a failure.
 * Each write runs to its end before its handler returns, because a session can end at once after.
 */
import { execFile, execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { factoryRoot, programs, whoAmI } from "./who.ts";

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

/** Whether the session's own model is a Chain role. Pi registers each role with only
 * the `off` thinking level, so pi's session thinking level says nothing about the
 * level a Chain request ran at, and is never recorded for a Chain. */
function isChain(ctx: ExtensionContext): boolean {
	return ctx.model?.provider === "chain";
}

/** A spelling with its home spelled out: a leading `~`, `$HOME` or `${HOME}` is the home folder's. */
function expandedSpelling(spelling: string): string {
	return spelling.startsWith("~/") ? join(homedir(), spelling.slice(2))
		: spelling.startsWith("$HOME/") ? join(homedir(), spelling.slice(6))
		: spelling.startsWith("${HOME}/") ? join(homedir(), spelling.slice(8))
		: spelling;
}

/** The absolute path a spelling names when it names a file directly inside an installed guides
 * folder, else undefined: at the lasting path `factoryRoot` names, resolved through its links,
 * or inside any version's folder beside it. A relative spelling is the given folder's. */
function guidePathOf(spelling: string, cwd: string): string | undefined {
	let absolute = resolve(cwd, expandedSpelling(spelling));

	try {
		absolute = realpathSync(absolute);
	} catch {
		// The spelling names nothing there: it can still be compared as spelled.
	}

	const lasting = join(factoryRoot, "prompts", "guides");
	let lastingFolder = resolve(lasting);

	try {
		lastingFolder = realpathSync(lasting);
	} catch {
		// No lasting folder here: the spelling alone is what can be compared.
	}

	if (dirname(absolute) === lastingFolder) {return absolute;}

	const versions = `${join(factoryRoot, "versions")}/`;
	const parts = absolute.startsWith(versions) ? absolute.slice(versions.length).split("/") : [];

	return parts.length === 4 && parts[1] === "prompts" && parts[2] === "guides" ? absolute : undefined;
}

/** Whether a tool result holds a guide file's first line somewhere among its lines. A listing
 * names files without their contents and a search prefixes each match with its file and line,
 * so neither holds the line itself the way reading the file does. */
function resultHoldsFirstLine(file: string, lines: Array<string>): boolean {
	let firstLine: string;

	try {
		firstLine = readFileSync(file, "utf8").split("\n", 1)[0]?.replace(/\r$/, "") ?? "";
	} catch {
		return false;
	}

	return firstLine.trim() !== "" && lines.some((line) => line.trim() === firstLine.trim());
}

export default function record(pi: ExtensionAPI): void {
	const who = whoAmI();

	if (who.kind === "person") {return;}

	const recordCommand = join(programs(), "record");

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

	/** When this process started, as `ps` words it, so the store can tell this process
	 * from a later one that reuses its number. Empty when `ps` cannot say. The wording is
	 * pinned to UTC and the C locale, as the record's reader pins it. */
	const pidStarted = (): string => {
		if (pidStartedCache === undefined) {
			pidStartedCache = (stdoutOf("ps", ["-o", "lstart=", "-p", String(process.pid)], process.cwd(), { ...process.env, TZ: "UTC", LC_ALL: "C" }) ?? "").trim().split(/\s+/).join(" ");
		}

		return pidStartedCache;
	};

	/** What the session row says now, as separate role, login, model and thinking
	 * level. On a hand-picked model those last three are pi's own current values,
	 * always, and the role is the Manager's own, empty for any other agent. On a
	 * Chain role the role is the Chain's name, and login, model and level are the
	 * remembered seat's, empty until one is known. */
	const identityOf = (ctx: ExtensionContext): Identity => {
		if (isChain(ctx)) {
			const role = ctx.model?.id ?? "";

			return seat ? { ...seat, role } : { role, login: "", model: "", thinking: "" };
		}

		return {
			role: who.kind === "manager" ? who.role : "",
			login: ctx.model?.provider ?? "",
			model: ctx.model?.id ?? "",
			thinking: ctx.thinkingLevel ?? "",
		};
	};

	/** The Workflow and Bead of the Run this agent works in, read from Archon once and in the
	 * background: an Archon that fails or hangs leaves both empty and holds nothing up. */
	let work = { workflow: "", bead: "" };

	const readWork = (ctx: ExtensionContext): void => {
		if (!("run" in who) || !who.run || work.workflow) {return;}

		execFile("archon", ["workflow", "get", who.run, "--json"], { cwd: ctx.cwd, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
			if (error) {return;}

			try {
				const run: unknown = JSON.parse(stdout);

				if (!isObject(run)) {return;}

				const message = "user_message" in run && isString(run.user_message) ? run.user_message : "";
				const last = message.split(" \u00B7 ").at(-1)?.trim() ?? "";
				work = {
					workflow: "workflow_name" in run && isString(run.workflow_name) ? run.workflow_name : "",
					bead: /^[A-Za-z0-9][A-Za-z0-9.-]*-[A-Za-z0-9.-]+$/.test(last) ? last : "",
				};
				writeSession(ctx);
			} catch {
				// Archon answered something else; the row stands without them.
			}
		});
	};

	/** The fields of this conversation's row, replaced in place, as `session` and `answer` take them. */
	const sessionFields = (ctx: ExtensionContext, endedAt = ""): Array<string> => {
		const identity = identityOf(ctx);
		const sessionId = ctx.sessionManager.getSessionId();

		if (startedFor !== sessionId) {
			startedFor = sessionId;
			startedAt = new Date().toISOString();
		}

		return [
			sessionId, who.kind, "label" in who ? who.label : "", ctx.cwd, identity.role,
			process.env.FACTORY_EM_EPIC ?? process.env.FACTORY_EO_EPIC ?? "", work.bead, "run" in who ? who.run : "", work.workflow, "node" in who ? who.node : "",
			identity.login, identity.model, identity.thinking, String(process.pid), pidStarted(), startedAt, new Date().toISOString(), lastAnswerAt, endedAt,
		];
	};

	/** Writes this conversation's row, replaced in place. */
	const writeSession = (ctx: ExtensionContext, endedAt = ""): void => {
		stdoutOf(recordCommand, ["session", ...sessionFields(ctx, endedAt)], ctx.cwd);
	};

	/** The fields of one model call's history row, never to be changed: its time, the login,
	 * model and thinking level it ran on, each token count pi reported as its own
	 * field beside the total and the cost pi reported. A count pi did not report is
	 * passed empty. The entry id keys the row inside its session, so a call recorded
	 * twice is kept once. */
	const callFields = (ctx: ExtensionContext, kind: string, at: string, entryId: string, identity: Identity, usage: Reply["usage"]): Array<string> => [
		ctx.sessionManager.getSessionId(), kind, at, entryId, identity.login, identity.model, identity.thinking,
		countOf(usage?.input), countOf(usage?.output), countOf(usage?.cacheRead), countOf(usage?.cacheWrite), countOf(usage?.cacheWrite1h), countOf(usage?.reasoning),
		countOf(usage?.totalTokens), countOf(usage?.cost?.total),
	];

	/** Writes one model call's history row on its own. */
	const writeCall = (ctx: ExtensionContext, kind: string, at: string, entryId: string, identity: Identity, usage: Reply["usage"]): void => {
		stdoutOf(recordCommand, ["call", ...callFields(ctx, kind, at, entryId, identity, usage)], ctx.cwd);
	};

	/** Writes one model answer's call row and its session row in one start of bin/record.
	 * The session fields are read here, after the seat this answer may have set. */
	const writeAnswer = (ctx: ExtensionContext, at: string, entryId: string, identity: Identity, usage: Reply["usage"]): void => {
		stdoutOf(recordCommand, ["answer", ...sessionFields(ctx), ...callFields(ctx, "answer", at, entryId, identity, usage)], ctx.cwd);
	};

	/** Writes one guide opening's row, or — with an empty guide — the note that this conversation's
	 * openings are being noted. The store keeps the first row, so a second opening changes nothing. */
	const writeGuide = (ctx: ExtensionContext, guide: string, via: string, at: string): void => {
		stdoutOf(recordCommand, ["guide", ctx.sessionManager.getSessionId(), guide, via, at], ctx.cwd);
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

		if ("run" in who && who.run) {writeGuide(ctx, "", "", startedAt || new Date().toISOString());}

		readWork(ctx);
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

	// The event's error mark is not read: a shell command can print a guide and then end in error,
	// and the guide was opened all the same.
	pi.on("tool_result", (event, ctx) => {
		lastCtx = ctx;

		if (!("run" in who) || !who.run) {return;}

		const lines: Array<string> = [];

		for (const part of event.content) {
			if (part.type === "text") {lines.push(...part.text.split("\n"));}
		}

		if (lines.length === 0) {return;}

		const noteOpening = (spelling: string, via: string, cwd: string): void => {
			const file = guidePathOf(spelling, cwd);

			if (file && resultHoldsFirstLine(file, lines)) {writeGuide(ctx, basename(file), via, new Date().toISOString());}
		};

		const input: unknown = event.input;

		if (!isObject(input)) {return;}

		if (event.toolName === "read") {
			const pathValue: unknown = "path" in input ? input.path : undefined;

			if (isString(pathValue)) {noteOpening(pathValue, "read", ctx.cwd);}
		} else if (event.toolName === "bash") {
			const command: unknown = "command" in input ? input.command : undefined;

			if (!isString(command)) {return;}

			// A shell command that changes into a folder first opens its files from there:
			// each `&&` or `;` segment after a `cd` reads its spellings against that folder.
			let segmentCwd = ctx.cwd;

			for (const segment of command.split(/&&|;/)) {
				const words = segment.split(/[\s'"`;|&()<>]+/).filter((word) => word !== "");
				const cdAt = words.indexOf("cd");
				const target = cdAt >= 0 ? words[cdAt + 1] : undefined;

				if (target !== undefined) {segmentCwd = resolve(segmentCwd, expandedSpelling(target));}

				for (const word of words) {
					if (word.includes("/") || word.endsWith(".md")) {noteOpening(word, "bash", segmentCwd);}
				}
			}
		}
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
	// can hold several answers. The session row is written with it in the same write,
	// so its time of last answer moves only here, never for a call that is not an answer.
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

		writeAnswer(ctx, at, `message-${String(reply.timestamp ?? Date.now())}-${answerCount}`, identity, reply.usage);
		scanUsage(ctx, true);
	});
}
