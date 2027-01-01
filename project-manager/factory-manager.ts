/**
 * manager: what a Manager tells the Factory about itself, and how it restarts itself.
 *
 * **Its state.** The Manager writes whether it is idle, working or asking into the Factory's
 * record (bin/record), with the conversation it holds, and marks itself ended when it is quit.
 * Every program that needs to know who runs, or how one is, reads that (factory_core/managers.py).
 *
 * **Restarting itself.** Two things ask for it: what Managers run on has changed, which shows as
 * a new stamp in `managers-stamp` (install writes one when any file a Manager loads differs), and
 * a request left for this process in `restart/<pid>` (`factory restart`). The stamp a Manager
 * started on is remembered for the life of its process, so starting a new conversation, resuming
 * one or reloading does not hide a change. The Manager acts only
 * while it is quiet: idle, nothing queued, no prompt open, nothing in the text box, and no key
 * pressed in its pane for five minutes. It then quits pi, and as the process ends it becomes its
 * own launcher again on the same conversation, in the same pane and under the same process number.
 * So no program ever types into its pane or reads its screen, and nothing the person was writing
 * is lost. Restarts are spread over two minutes, because twenty Managers starting at once slow
 * the Mac.
 *
 * **Closing itself.** A request left for this process in `close/<pid>` (the watchdog's tidying,
 * factory_core/tidying.py) asks the same quiet, but with fifteen minutes since the last key
 * instead of five -- the last key's moment is kept in the environment, so `/new`, a reload and
 * the Manager's own restart do not make it look as if no key was ever pressed -- and no spread,
 * because the request is dropped when older than two minutes
 * -- one look of the watchdog -- and the tidying asks anew at its next look if the Manager is
 * still nobody's. The Manager then quits pi as when a person quits it (not as a restart: no
 * launcher follows, and the shutdown below writes its goodbye), and leaves the request standing,
 * so the tidying can tell whose pane to close after it. An ordinary line that arrives while
 * it closes is not lost: it stands in the Manager's Notice file, and the tidying opens the
 * Manager again elsewhere through `bring_back` rather than closing that pane over it. A line
 * marked `[later]` arrives the same way but opens nobody: it stands in the file until the
 * next line or prompt that wakes the Manager brings it in.
 *
 * A model the person picked by hand survives. The launcher exports the model it started this
 * process on in `FACTORY_MANAGER_STARTED_MODEL`; a restart resolves those words with pi's own
 * `resolveCliModel`, the lookup pi itself used at the start — a thinking level after a colon,
 * a bare id, an id several providers have and part of an id all mean what pi meant by them —
 * and compares like with like. A present model that differs from the starting one is a pick
 * and is passed on with its thinking level, at every restart, not only the first; the starting
 * model itself is passed on not at all, so a changed Profile model takes effect. Where pi
 * resolves the words to no model, the present model is passed on, so a pick is never lost
 * that way; a Manager started before the launchers named the starting model is that case
 * once, and has the variable from its next start.
 *
 * A Manager whose last three answers all failed at the provider restarts itself too, at most once
 * an hour, and is told to carry on, because a fresh process reads the models and logins again.
 *
 * **Coming back after herdr restarts.** herdr brings a pane back by running the command its agent
 * reported, so a Manager reports bin/manager-resume at each session start, with its own label as
 * the command's argument. herdr starts only one of two panes in one folder that report the same
 * command, so the label keeps two Managers' commands apart; manager-resume ignores it and finds
 * the Manager by its pane in the record. The report goes out
 * under herdr's own pi integration's name with the process's start as its number, which is lower
 * than any the integration uses; a higher one would make herdr ignore the integration and freeze
 * the pane's status. pi runs these handlers in the order it loads files, awaiting each, and this
 * file's name sorts before the integration's (herdr-agent-state.ts) once installed as
 * `factory-manager.ts`.
 *
 * Every write and report is best effort with a short limit: a full disk or a missing herdr never
 * stops a Manager.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { resolveCliModel } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { factoryRoot, whoAmI } from "./who.ts";

const record = join(factoryRoot, "bin", "record");
const stampFile = join(factoryRoot, "managers-stamp");
const requestFile = join(factoryRoot, "restart", String(process.pid));
const closeFile = join(factoryRoot, "close", String(process.pid));

/** Milliseconds from the environment, for tests, or the default. */
const millis = (name: string, usual: number): number => {
	const given = Number(process.env[name]);

	return Number.isFinite(given) && given >= 0 && process.env[name] ? given : usual;
};

const lookEvery = millis("FACTORY_MANAGER_LOOK_MS", 5000);
const quietFor = millis("FACTORY_MANAGER_QUIET_MS", 5 * 60_000);
const quietForClose = millis("FACTORY_MANAGER_CLOSE_QUIET_MS", 15 * 60_000);

/** How long a close request stands before this Manager drops it: one look of the watchdog. */
const closeRequestFor = 2 * 60_000;

const spreadOver = millis("FACTORY_MANAGER_SPREAD_MS", 2 * 60_000);
const failuresBeforeRestart = 3;
const healAgainAfter = 60 * 60_000;

const fileText = (path: string): string => {
	try {
		return readFileSync(path, "utf8").trim();
	} catch {
		return "";
	}
};

/**
 * The stamp this process started on, read once and then kept in the environment. A new
 * conversation, a resumed one or a reload re-runs this extension in the same process, and
 * reading the file again there would take the changed stamp for the starting one and hide
 * that a restart is due. When the Manager restarts itself it leaves the stamp now standing
 * in the environment instead, so the next process starts on it and the same change asks
 * for no second restart.
 */
const startedStamp = (): string => {
	const remembered = process.env.FACTORY_MANAGER_STARTED_STAMP;

	if (remembered !== undefined) {return remembered;}

	const stamp = fileText(stampFile);
	process.env.FACTORY_MANAGER_STARTED_STAMP = stamp;

	return stamp;
};

/** The two methods pi's model lookup calls on its runtime. */
type RuntimeMethods = Pick<ModelRuntime, "getModels" | "hasConfiguredAuth">;

/**
 * Whether a value carries the two methods pi's model lookup calls on its runtime. The
 * context offers pi's models registry rather than that runtime, so a restart hands the
 * lookup a runtime made from the registry and this guard is the narrowing that says what
 * the lookup will be asked for.
 */
const isModelRuntime = (value: RuntimeMethods): value is ModelRuntime =>
	"getModels" in value && "hasConfiguredAuth" in value && typeof value.getModels === "function" && typeof value.hasConfiguredAuth === "function";

/**
 * The model the launcher's words name, in the form pi reports a model in, or undefined where
 * pi resolves them to no model. Pi's own CLI lookup answers, never a copy of it here, and the
 * registry answers its `hasConfiguredAuth` for a model of the provider named. The starting
 * model is taken from the launcher's words and never from this process's own model, which may
 * itself be a pick a previous restart handed over.
 */
const startingModel = (words: string, ctx: ExtensionContext): string | undefined => {
	const models = ctx.modelRegistry.getAll();

	const runtime = {
		getModels: () => models,
		hasConfiguredAuth: (provider: string) => {
			const model = models.find((entry) => entry.provider === provider);

			return model ? ctx.modelRegistry.hasConfiguredAuth(model) : false;
		},
	};

	if (!isModelRuntime(runtime)) {return undefined;}

	const resolved = resolveCliModel({ cliModel: words, modelRuntime: runtime });

	return resolved.model ? `${resolved.model.provider}/${resolved.model.id}` : undefined;
};

/** Runs one command to its end or its limit, whatever becomes of it. */
const attempt = (command: string, args: Array<string>, timeout: number): Promise<void> =>
	new Promise((resolve) => {
		execFile(command, args, { timeout }, () => {
			resolve();
		});
	});

/** How long ago a close request was left for this process, or null where none stands. */
const closeRequestedFor = (): number | null => {
	try {
		return Date.now() - statSync(closeFile).mtimeMs;
	} catch {
		return null;
	}
};

export default function manager(pi: ExtensionAPI): void {
	const who = whoAmI();

	if (who.kind !== "manager") {return;}

	const pid = String(process.pid);

	// Read the starting stamp now, as the extension loads: a change in the first seconds,
	// before the first look for one, is still a change from what this process started on.
	startedStamp();
	const wait = Math.random() * spreadOver;
	let current: ExtensionContext | undefined;
	let writes: Promise<void> = Promise.resolve();
	let asking = false;
	// The last key's moment, kept in the environment as the starting stamp and the healed hour
	// are: a new or reloaded closure (/new, /resume, /reload) and the next process after this
	// Manager restarts itself both inherit it, where a closure starting at 0 would read as no
	// key pressed for fifteen minutes at once.
	let lastKeyAt = Number(process.env.FACTORY_MANAGER_LAST_KEY_AT ?? 0) || 0;
	let failures = 0;
	let wantedSince = 0;
	let restarting = false;
	let look: ReturnType<typeof setInterval> | undefined;
	let stopListening: (() => void) | undefined;

	const say = (state: string): void => {
		if (!current) {return;}

		const session = current.sessionManager;
		const fields = ["manager-state", pid, state, session.getSessionId(), session.getSessionFile() ?? ""];

		// One after another, so the last state written is the last one that was true.
		writes = writes.then(() => attempt(record, fields, 5000));
	};

	/** Why this Manager should restart, or "" when nothing asks for it. */
	const reason = (): string => {
		const asked = fileText(requestFile);

		if (asked) {return asked;}

		const stamp = fileText(stampFile);

		if (stamp && stamp !== startedStamp()) {return "what it runs on has changed";}

		// The hour is kept in the environment, which the new process inherits.
		const healedAt = Number(process.env.FACTORY_MANAGER_HEALED_AT ?? 0);

		return failures >= failuresBeforeRestart && Date.now() - healedAt > healAgainAfter ? "its last answers all failed" : "";
	};

	const quiet = (ctx: ExtensionContext, forMs: number): boolean =>
		ctx.isIdle() && !ctx.hasPendingMessages() && !asking && ctx.ui.getEditorText().trim() === "" && Date.now() - lastKeyAt >= forMs;

	const restart = (ctx: ExtensionContext): void => {
		restarting = true;
		const file = ctx.sessionManager.getSessionFile();
		const args: Array<string> = [];

		// A conversation with nothing in it yet has no file, and the Manager starts afresh.
		if (file && existsSync(file)) {args.push("--session", file);}

		const present = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "";
		const started = startingModel(process.env.FACTORY_MANAGER_STARTED_MODEL ?? "", ctx);

		if (ctx.model && present !== started) {
			args.push("--model", present);

			// A Chain's level comes from its entry, so only a real model's pick carries its level.
			if (ctx.thinkingLevel && ctx.model.provider !== "chain") {args.push("--thinking", ctx.thinkingLevel);}
		}

		// The next process starts on the stamp now standing and on the environment below, so it
		// carries that stamp as its starting one; the launcher does not name it.
		process.env.FACTORY_MANAGER_STARTED_STAMP = fileText(stampFile);

		if (failures >= failuresBeforeRestart) {
			process.env.FACTORY_MANAGER_HEALED_AT = String(Date.now());
			args.push("Your last answers failed at the model's provider, so you were restarted on this conversation. Carry on from your last instructions.");
		}

		rmSync(requestFile, { force: true });
		const launcher = join(factoryRoot, "project-manager", who.role === "gm" ? "gm" : "start");
		const environment = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));

		process.once("exit", () => {
			process.execve("/bin/sh", ["sh", "-c", 'exec "$0" "$@"', launcher, ...args], environment);
		});
		ctx.shutdown();
	};

	pi.on("session_start", async (_event, ctx) => {
		current = ctx;
		const pane = process.env.HERDR_PANE_ID;

		if (process.env.HERDR_ENV === "1" && pane && ctx.mode === "tui") {
			const start = String(Math.floor(performance.timeOrigin * 1000));
			await attempt(
				"herdr",
				["pane", "report-agent", pane, "--source", "herdr:pi", "--agent", "pi", "--state", "idle", "--seq", start, "--", "env", join(factoryRoot, "bin", "manager-resume"), who.label],
				2000,
			);
			void attempt("herdr", ["pane", "rename", pane, who.label], 5000);
		}

		stopListening?.();
		stopListening = ctx.mode === "tui" ? ctx.ui.onTerminalInput(() => {
			lastKeyAt = Date.now();
			process.env.FACTORY_MANAGER_LAST_KEY_AT = String(lastKeyAt);

			return undefined;
		}) : undefined;
		say("idle");

		if (look) {clearInterval(look);}

		look = setInterval(() => {
			if (restarting || !current) {return;}

			const closing = closeRequestedFor();

			if (closing !== null) {
				if (closing > closeRequestFor) {
					rmSync(closeFile, { force: true });
					wantedSince = 0;

					return;
				}

				// Quitting as a person quits it: `restarting` stays false, so the shutdown below
				// writes this Manager's goodbye, and the request file stands for the tidying.
				if (quiet(current, quietForClose)) {current.shutdown();}

				return;
			}

			if (!reason()) {
				wantedSince = 0;

				return;
			}

			wantedSince ||= Date.now();

			if (Date.now() - wantedSince >= wait && quiet(current, quietFor)) {restart(current);}
		}, lookEvery);
		look.unref();
	});

	pi.on("agent_start", (_event, ctx) => {
		current = ctx;
		// A turn starting is not a Manager nobody needs any more: drop a close request left
		// while it stood idle, rather than close it seconds after settling, with work going.
		rmSync(closeFile, { force: true });
		say("working");
	});

	pi.on("message_end", (event) => {
		if (event.message.role === "assistant") {failures = event.message.stopReason === "error" ? failures + 1 : 0;}
	});

	pi.on("agent_settled", (_event, ctx) => {
		current = ctx;
		say("idle");
	});

	pi.on("ui_prompt_start", (_event, ctx) => {
		current = ctx;
		asking = true;
		say("asking");
	});

	pi.on("ui_prompt_end", (_event, ctx) => {
		current = ctx;
		asking = false;
		say(ctx.isIdle() ? "idle" : "working");
	});

	pi.on("session_shutdown", (event) => {
		if (look) {clearInterval(look);}

		stopListening?.();
		stopListening = undefined;

		// A new or resumed conversation starts right after in this same process, and a Manager
		// restarting itself is still the same Manager. Only quitting ends it, and pi is on its way
		// out then, so this write is waited for.
		if (event.reason !== "quit" || restarting) {return;}

		try {
			execFileSync(record, ["manager-ended", pid], { timeout: 5000 });
		} catch {
			// Then it reads as one that died, and is looked at rather than forgotten.
		}
	});
}
