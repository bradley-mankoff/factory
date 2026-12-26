/**
 * A stand-in at pi's edge for pi failing while it prepares a run, the way it does when the
 * run's starting message cannot be built: pi's send has already returned to the caller, the
 * failure is reported as an extension error nobody in the session answers, no run starts and
 * no run settles (fac-as77.139.6, criteria 2). The Notices tests hold pi in that state by
 * writing the file PREPARE_FAILURE_FILE names, and end it by removing the file, as choosing
 * a working model again would.
 *
 * While the file stands, a run started by a Notice carries one handler message more, whose
 * content throws when pi reads it while building the run's messages. The throw happens
 * inside pi's run preparation, so pi's asynchronous send rejects after it returned. Runs a
 * person starts are left alone, so the failure stands in for pi's, not for a session that
 * cannot run at all.
 */
import { appendFileSync, existsSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const failureFile = process.env.PREPARE_FAILURE_FILE ?? "";
const attemptsLog = process.env.PREPARE_FAILURE_LOG ?? "";

export default function prepareFailure(pi: ExtensionAPI): void {
	pi.on("before_agent_start", async (event) => {
		if (!failureFile || !existsSync(failureFile)) {return;}

		if (event.messageType !== "custom" || event.message.customType !== "notice") {return;}

		// A test that watches the wait between tries reads the time of each failed try here,
		// as the stand-in's own record of what pi asked it to prepare.
		if (attemptsLog) {
			try {
				appendFileSync(attemptsLog, `${Date.now()}\n`);
			} catch {
				// The record is the test's to read; a write that fails leaves it shorter, not wrong.
			}
		}

		const message = {
			customType: "prepare-failure",
			content: "",
			display: false,
		};

		Object.defineProperty(message, "content", {
			enumerable: true,
			get(): string {
				throw new Error("the reply test provider was told run preparation fails");
			},
		});

		return { message };
	});
}
