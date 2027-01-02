/**
 * end-leftovers: when a Run's pi exits, it first stops every process left in its process group.
 *
 * Archon signals that group once pi has gone. macOS refuses the signal (EPERM) while a process
 * there is still exiting, and Archon then fails the step though its answer is recorded, so a
 * finished review was lost and paid for twice (fac-as77.165).
 *
 * - **In the process's exit event, synchronously**: Archon ends a step without `session_shutdown`.
 * - **It stops the leftovers and does not only wait**: Claude Code lives until Claude's library
 *   stops it at the very end of pi's exit. Archon would kill the same processes a moment later.
 * - **Only where pi leads its group**, as Archon starts it. A pi an agent starts inside a Run
 *   shares its group with processes that are not its own to stop.
 * - **It never holds up or changes an ending**: it gives up after 5 seconds or when ps fails, and
 *   leaves pi's exit code alone.
 */
import { spawnSync } from "node:child_process";

// The variable is for the test that judges what is stopped: on a busy Mac one ps can take 5 seconds.
const GIVE_UP_MS = Number(process.env.FACTORY_END_LEFTOVERS_GIVE_UP_MS) || 5000;
const PAUSE_MS = 10;

/** Set on the process and not in this module, because one pi can load an extension's module more
 * than once, and each would add a handler. */
const addedKey = Symbol.for("factory.end-leftovers.added");

/** The processes of this pi's group that have not ended, without pi itself and the ps that lists
 * them. None when pi does not lead the group, or when the listing fails. */
function leftovers(timeoutMs: number): Array<number> {
	const listing = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL" });

	if (listing.status !== 0) {return [];}

	return listing.stdout
		.split("\n")
		.map((line) => line.trim().split(/\s+/))
		// A group carries its leader's id, so a pi that leads none finds nobody here.
		.filter(([, pgid]) => Number(pgid) === process.pid)
		// Z has ended and only waits to be collected, which pi's own end brings about.
		.filter(([, , stat]) => !stat?.startsWith("Z"))
		.map(([pid]) => Number(pid))
		.filter((pid) => pid !== process.pid && pid !== listing.pid);
}

function stopLeftovers(): void {
	const giveUpAt = Date.now() + GIVE_UP_MS;

	for (let remainingMs = GIVE_UP_MS; remainingMs > 0; remainingMs = giveUpAt - Date.now()) {
		const pids = leftovers(remainingMs);

		if (pids.length === 0) {return;}

		for (const pid of pids) {
			try {
				process.kill(pid, "SIGKILL");
			} catch {
				// Gone since the listing, or already exiting: the next look tells.
			}
		}

		// A pause that blocks, because nothing asynchronous runs any more in an exit event.
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
	}
}

export default function endLeftovers(): void {
	const processWide: typeof globalThis & { [addedKey]?: boolean } = globalThis;

	if (processWide[addedKey]) {return;}

	processWide[addedKey] = true;
	process.on("exit", stopLeftovers);
}
