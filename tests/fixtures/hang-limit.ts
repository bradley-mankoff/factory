/**
 * Five minutes for a program hung for good, and stopping it with any child that stayed in its
 * process group. A test that waits for a program takes one of these instead of waiting with no
 * limit of its own: how long pi or a look takes on a busy Mac is their time, not a deadline a
 * test may fail on, and no busy Mac brings a test near five minutes, so only a hang reaches
 * the limit — then the test fails naming what it waited for, and the finally that stops the
 * program has run. `stopProgram` kills the process group the program leads (the test spawns
 * it detached), so a child it spawned that stayed in that group cannot outlive it holding
 * its pipes and keep the test file from ending. A child the program puts in a session of its
 * own is outside that group, and `stopProgram` does not reach it: whoever spawned it must
 * let it go, or stop it, some other way. A program the test did not spawn itself is known only
 * by its command line, so `commandsNaming` says which ones still work in a folder the test is
 * about to take away.
 */
import { execFileSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { realpathSync } from "node:fs";

/** Stops a spawned program and any child it spawned that stayed in the program's process group. */
export const stopProgram = (child: ChildProcess): void => {
	if (child.pid === undefined) {return;}

	try {process.kill(-child.pid, "SIGKILL");}
	catch {child.kill("SIGKILL");}
};

/** The command lines of the running programs that name `folder`, by the path given or by the real one, /private first, that a program resolves it to. */
export const commandsNaming = (folder: string): Array<string> => {
	const spellings = [folder, realpathSync(folder)];

	return execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" })
		.split("\n")
		.filter((line) => spellings.some((spelling) => line.includes(spelling)));
};

export type HangLimit = {
	/** Throws, naming `what`, once the five minutes have passed. */
	failIfHung: (what: string) => void;
	/** Waits for `ended` until the five minutes pass, then throws naming `what`. */
	untilEnded: <T>(ended: Promise<T>, what: string) => Promise<T>;
};

/** The five minutes, for a wait that takes its limit as a number of seconds, as `until` of page-server.ts does. */
export const HANG_SECONDS = 5 * 60;

/** One five-minute deadline for the waits of one test, from the moment it is taken. */
export const hangLimit = (): HangLimit => {
	const deadline = Date.now() + HANG_SECONDS * 1000;

	const failIfHung = (what: string): void => {
		if (Date.now() > deadline) {throw new Error(`${what}: five minutes passed and it had not happened`);}
	};

	const untilEnded = async <T>(ended: Promise<T>, what: string): Promise<T> => {
		let timer: ReturnType<typeof setTimeout> | undefined;

		const limit = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {reject(new Error(`${what}: five minutes passed and it had not ended`));}, Math.max(0, deadline - Date.now()));
		});

		try {return await Promise.race([ended, limit]);}
		finally {if (timer !== undefined) {clearTimeout(timer);}}
	};

	return { failIfHung, untilEnded };
};
