/**
 * flow-check-heartbeat: while a checked node's Flow checks run, report that a check is
 * still running, so Archon's idle watchdog does not kill a finished agent for silence
 * (fac-as77.95).
 *
 * A node's checks run at `agent_before_settle`, after its agent's last message and outside
 * any tool call, so pi sends Archon nothing while they run: a check longer than the node's
 * `idle_timeout` timed the node out, Archon retried it, and the retry redid the work and
 * timed out the same way. This extension starts an interval when a checked node's settle
 * begins and clears it when the agent settles (`agent_settled`), which pi emits in the
 * `finally` of the run that ran the settle boundary: after every boundary handler has
 * returned, and once on every path out of that run, by completion, by abort and by a
 * handler's throw. A failed check that sends the agent back continues the same run, so
 * between the send-back and the next settle no event clears the interval; a continued turn
 * would then run with its watchdog reset every minute until the process exits, its idle
 * timeout switched off for the rest of the node. So the interval is also cleared at
 * `turn_start` and `agent_start`, the first events of the continued turn, and restarted at
 * the next settle: the heartbeat spans the checks' time only, and a stalled provider in a
 * rework turn still meets the node's idle timeout. Each tick notifies through the handler's
 * `ctx`, which Archon's pi provider turns into a watchdog reset only where the node runs
 * interactive -- the checked nodes opt in with `pi: {interactive: true}`, and every other
 * node keeps Archon's default, where the provider binds no UI context and `ctx.ui.notify`
 * is pi's no-op default. The heartbeat therefore reaches Archon only on a node that opted
 * in.
 *
 * Order matters, and pi promises it only by how extensions load. pi runs `agent_before_settle`
 * handlers one after another, each awaited before the next, in the order the extensions
 * loaded: an extension in the agent folder's `extensions/` loads before the packages in
 * `settings.json`, so this interval is already running when pi-flows' handler starts its
 * checks. If a package's extension ever ran first, its checks would run before this handler
 * starts the interval, and a check longer than the idle timeout would still time the node
 * out; the tests in tests/flow-check-heartbeat.test.ts load the two together in that
 * same order and would fail. A tick that throws is swallowed: a heartbeat that could fail a
 * turn would be worse than the timeout it prevents.
 *
 * The heartbeat is capped, because reporting a running check as activity for as long as it
 * runs would keep a hanging check's node alive forever, holding its worktree and Run slot,
 * where the idle timeout used to end it (fac-as77.106.2). Once one settle's checks have had
 * 90 minutes, the interval stops without another tick, so Archon's idle watchdog (20 minutes
 * on a build's work node, five on the others) catches the node within 110 minutes. A check
 * that finishes inside the cap keeps the node alive exactly as before; the next settle
 * starts a fresh cap. The Project Manager chose 90 minutes (fac-as77.106.3) from the
 * idle-timeout study's measurements (fac-as77.110,
 * ~/.local/share/factory/research/idle-timeout-study/findings.md): the nine checks it could
 * time from killed Runs kept running 20.2 to 116.1 minutes after the final message (median
 * 59.5, lock waits included), so a 60-minute cap would still have killed about a third of
 * the finished kills. The study left the cap open, its first scout preferring 45 to 60
 * minutes and its second 90, and the Project Manager judged a false kill a whole rework pass
 * against a hung check, which is rare and holds its slot at most 110 minutes.
 *
 * No marker is read here: a checked node's checks are its settle work, and a node with no
 * marker has no checks to wait for, so its settle boundary returns at once and the interval
 * is cleared at `agent_settled` before it can tick.
 *
 * `session_shutdown` is not one of the clearing points: Archon ends a node by disposing its
 * pi session, which invalidates the extension context without emitting that event, so
 * nothing here may rely on it (fac-as77.95, second pass).
 */
import type { AgentSettledEvent, AgentStartEvent, ExtensionAPI, ExtensionContext, TurnStartEvent } from "@earendil-works/pi-coding-agent";

/** How often a still-running check is reported: well inside the shortest idle timeout a
 * checked node sets (five minutes today), and often enough that one swallowed tick still
 * leaves the next inside the window. A tick longer than the node's idle timeout would
 * never fire before the watchdog fires, so the interval stays far below every checked
 * node's timeout. One tick a minute also keeps the Run console to one line a minute
 * instead of sixty (fac-as77.106.1). */
const DEFAULT_HEARTBEAT_MS = 60_000;

/** How long one settle's checks may be reported: 90 minutes, so a slow but working check
 * keeps its node alive while a hanging one stops resetting the watchdog and meets the node's
 * idle timeout within 110 minutes (fac-as77.106.2). The Project Manager chose 90
 * (fac-as77.106.3) from the idle-timeout study's measurements (fac-as77.110): nine checks
 * from killed Runs kept running 20.2 to 116.1 minutes after the final message (median 59.5,
 * lock waits included), so 60 would still have killed about a third of them. The study left
 * the cap open, its first scout preferring 45 to 60 and its second 90; the Project Manager
 * judged a false kill a whole rework pass against a hung check, which is rare. */
const DEFAULT_CAP_MS = 90 * 60 * 1000;

/** A test-only setting in milliseconds: the fallback unless the named variable holds a
 * positive number. Read at each settle, like pane-name's interval, so a test can shorten
 * one session without a production config naming the variable. */
function settingMs(name: string, fallback: number): number {
	const raw = Number(process.env[name]);

	return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

/** The heartbeat one session sends while its checks run, cleared when its checks end or its
 * cap is reached. */
type Heartbeat = { timer: ReturnType<typeof setInterval> };

/** One session per id, because a Run's nodes share this module, as pi-flows keeps its own. */
const sessions = new Map<string, Heartbeat>();

/** Clears one session's heartbeat and forgets it: no timer and no map entry survives a
 * settled node, which a node that shares this process with later nodes would otherwise
 * carry for the rest of the Run. */
function stop(sessionId: string): void {
	const heartbeat = sessions.get(sessionId);

	if (heartbeat) {clearInterval(heartbeat.timer);}

	sessions.delete(sessionId);
}

/** Clears the heartbeat of the session an event names: the continued turn's first events
 * and the settled run's end. */
function stopForSession(_event: AgentSettledEvent | AgentStartEvent | TurnStartEvent, ctx: ExtensionContext): void {
	stop(ctx.sessionManager.getSessionId());
}

export default function flowCheckHeartbeat(pi: ExtensionAPI): void {
	pi.on("agent_before_settle", (event, ctx) => {
		if (event.outcome !== "completed") {return undefined;}

		const id = ctx.sessionManager.getSessionId();
		stop(id);

		const startedAt = Date.now();
		const cap = settingMs("FACTORY_FLOW_CHECK_HEARTBEAT_CAP_MS", DEFAULT_CAP_MS);

		const timer = setInterval(() => {
			if (Date.now() - startedAt >= cap) {
				// The cap is spent: stop reporting, so the idle timeout ends a check that hangs.
				stop(id);

				return;
			}

			try {
				// "info" is the level pi's notify takes, but Archon's pi UI context turns every
				// notify into a warning chunk (code pi.extension_notify), whatever the level, and
				// that chunk is what resets the watchdog: its other UI methods emit nothing. So the
				// level only softens the text, and the console line stays a warning (fac-as77.106.1).
				ctx.ui.notify("flow-check-heartbeat: the node's Flow checks are still running", "info");
			} catch {
				// A tick that cannot report must never fail the turn it is keeping alive.
			}
		}, settingMs("FACTORY_FLOW_CHECK_HEARTBEAT_INTERVAL_MS", DEFAULT_HEARTBEAT_MS));

		timer.unref?.();
		sessions.set(id, { timer });

		return undefined;
	});

	// A send-back continues the same run: the continued turn's first events clear the
	// heartbeat, so a rework turn runs under its own idle timeout again, and the next
	// settle restarts the heartbeat for the next round of checks. pi emits `agent_settled`
	// in the finally of the run that ran the settle boundary, after every boundary handler
	// has returned: the checks have ended by then, on every path out.
	pi.on("turn_start", stopForSession);
	pi.on("agent_start", stopForSession);
	pi.on("agent_settled", stopForSession);
}
