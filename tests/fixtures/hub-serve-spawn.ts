/**
 * The one way the hub tests spawn the page server (fac-as77.88.1): through the
 * tests/fixtures/hub-serve-wrapper.py wrapper on a stdin pipe the spawning
 * process holds open, so the wrapper — and the server in it — ends when that
 * process ends for any reason, a SIGKILL included, when no handler in it can
 * run. `start` in tests/hub.test.ts and the holder the SIGKILL test kills both
 * spawn through here, so that test proves the spawn `start` itself performs:
 * there is no second spawn line for the two to drift apart or for one to be
 * changed while the other still passes.
 *
 * The returned `stderrText` hands back what the server has written to its
 * error output so far, which `start` shows when the server exits before it
 * ever listens. The pipe is drained here as it arrives, capped to its last
 * stretch, so a server that writes a long error never blocks on a full pipe
 * and a long-lived server's earlier output does not grow without bound.
 */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { join } from "node:path";

const hubServeWrapper = join(import.meta.dirname, "hub-serve-wrapper.py");

/** One spawned page server: its process, and what it has written to its error output so far. */
export type SpawnedHubServe = {
	server: ChildProcess;
	stderrText: () => string;
};

/** Spawn the hub server named by `command` on `port`, through the wrapper on a stdin pipe this process holds open. */
export function spawnHubServe(command: string, port: number, env: NodeJS.ProcessEnv): SpawnedHubServe {
	const server = spawn("python3", [hubServeWrapper, command, String(port)], { stdio: ["pipe", "ignore", "pipe"], env });
	server.unref();
	server.on("error", () => {});
	server.stdin?.on("error", () => {});

	const chunks: Array<Buffer> = [];
	let heldBytes = 0;

	server.stderr?.on("data", (chunk: Buffer) => {
		chunks.push(chunk);
		heldBytes += chunk.length;

		while (heldBytes > 16_384 && chunks.length > 1) {
			heldBytes -= chunks.shift()?.length ?? 0;
		}
	});

	return {
		server,
		stderrText: (): string => Buffer.concat(chunks).toString("utf8"),
	};
}
