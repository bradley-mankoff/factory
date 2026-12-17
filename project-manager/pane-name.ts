/**
 * pane-name: a running Project Manager keeps its herdr pane named pm-<folder>, naming it
 * back within a minute if anything renames it (fac-mfes.2, the Epic's Spec fac-mfes).
 *
 * A Project Manager is found by its herdr pane's name, pm-<folder>: Notices are addressed
 * to it, another project's report looks for it, and the launcher's check for a running
 * Manager relies on it. The launcher sets the name once, at start, and nothing kept it: on
 * 2026-12-04 a test renamed the Factory Manager's pane, and the next report from another
 * project found no pane with the right name and opened a duplicate Factory Manager. This
 * extension compares the pane's label with the Manager's name when the session starts and
 * then once a minute, and renames the pane only when the two differ. Nothing is refused:
 * the Human, renaming the pane by hand, sees the name come back.
 *
 * The Manager's name and pane id are the ones the launcher already exports to the session
 * as FACTORY_PM_AGENT and HERDR_PANE_ID (project-manager/start). A session with no
 * Manager name or no herdr pane is not a Manager's session in herdr, so the extension does
 * nothing there and makes no herdr call at all: a plain pi and a Run's agent never touch
 * herdr. A Run inherits the Manager's name, so WORKFLOW_ID is checked too. A herdr that
 * fails or is missing changes nothing and raises nothing.
 *
 * pi rebuilds its extensions on /new, /resume and /reload in the same process, so the
 * timer lives on the process rather than this load: a second session start clears the
 * timer the first one left before starting its own, so the check never runs twice a
 * minute, and it stops at session shutdown.
 */
import { execFile } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** How long between checks, in milliseconds: a renamed pane is named back within a minute. */
const defaultEveryMs = 60_000;

/**
 * The key the timer is kept under, on the process rather than this load, so the load after
 * a runtime rebuild finds the timer the earlier load left, the way `/new`, `/resume` and
 * `/reload` reload the extensions.
 */
const timerKey = Symbol.for("factory.pane-name.timer");

/** A guard that checks a value is an object with readable fields before the reader reads them. */
function isObject(value: unknown): value is object {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed field before the extension reads it as the pane's label. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** How long between checks, read at each session start so a test shortens it. */
const everyMs = (): number => {
	const raw = Number(process.env.FACTORY_PANE_NAME_INTERVAL_MS);

	return Number.isFinite(raw) && raw > 0 ? raw : defaultEveryMs;
};

/** One `herdr` call's stdout, or undefined when herdr is missing or the call fails. */
function herdr(args: Array<string>): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile("herdr", args, { encoding: "utf8" }, (error, stdout) => {
			if (error) {return resolve(undefined);}

			resolve(stdout);
		});
	});
}

/** Stops the process-wide check timer, if one is running, and clears its slot, so a
 * rebuilt extension's new timer never runs beside the old one. */
function clearTimer(): void {
	// SAFETY: timerKey is a module-private symbol, so this slot can only have been written by this extension in this process; branding the shared global never claims another field.
	const processWide = globalThis as typeof globalThis & { [timerKey]?: NodeJS.Timeout };

	if (processWide[timerKey]) {clearInterval(processWide[timerKey]);}

	processWide[timerKey] = undefined;
}

/** The pane's current label, or undefined when herdr could not answer. */
async function paneLabel(paneId: string): Promise<string | undefined> {
	const stdout = await herdr(["pane", "get", paneId]);

	if (stdout === undefined) {return undefined;}

	try {
		const parsed: unknown = JSON.parse(stdout);

		if (!isObject(parsed) || !("result" in parsed) || !isObject(parsed.result)) {return undefined;}

		if (!("pane" in parsed.result) || !isObject(parsed.result.pane)) {return undefined;}

		if (!("label" in parsed.result.pane)) {return undefined;}

		const label: unknown = parsed.result.pane.label;

		return isString(label) ? label : undefined;
	} catch {
		return undefined;
	}
}

/** Names the pane `name`, resolving when herdr answers or fails. */
async function renamePane(paneId: string, name: string): Promise<void> {
	await herdr(["pane", "rename", paneId, name]);
}

/** Names the pane back to the Manager's name when the two differ, and nothing otherwise. */
async function keepName(): Promise<void> {
	// A Run's agent inherits the Manager's name, so the Run's own marker rules it out
	// first; a plain pi has no Manager name and a session outside herdr has no pane.
	if (process.env.WORKFLOW_ID) {return;}

	const name = process.env.FACTORY_PM_AGENT;
	const paneId = process.env.HERDR_PANE_ID;

	if (!name || !paneId) {return;}

	const label = await paneLabel(paneId);

	if (label === undefined || label === name) {return;}

	await renamePane(paneId, name);
}

export default function paneName(pi: ExtensionAPI): void {
	/** Whether a check is still running, so a slow herdr never stacks checks on each other. */
	let checking = false;

	const checkOnce = (): void => {
		if (checking) {return;}

		checking = true;
		void keepName().finally(() => {
			checking = false;
		});
	};

	pi.on("session_start", async () => {
		clearTimer();
		checking = false;

		checkOnce();

		// The slot lives on the process, so the load after a runtime rebuild finds the
		// timer this one left; clearing it first keeps the check to once a minute.
		// SAFETY: timerKey is a module-private symbol, so the slot holds only the timer this module left there; branding the shared global never claims another field.
		const processWide = globalThis as typeof globalThis & { [timerKey]?: NodeJS.Timeout };

		processWide[timerKey] = setInterval(() => {
			checkOnce();
		}, everyMs());
	});

	pi.on("session_shutdown", async () => {
		clearTimer();
	});
}
