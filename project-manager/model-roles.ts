/**
 * model-roles: no Manager works until every Factory role has at least one model
 * (fac-as77.29.3, the Epic's Spec, "The block").
 *
 * A GM, Project Manager or Epic Manager still opens while a role is missing, so the person
 * can set the models from the same pane's Mac. At session start this extension shows one
 * warning naming each missing role and the "Setting the model roles" section of the
 * Managers' instructions. The warning is a UI notice only (`ctx.ui.notify`): it is never
 * recorded as a session message, so it never enters the model's context and no stale
 * claim that roles are missing reaches the model once the roles are set. (A recorded
 * custom message would do both -- shown a second time in the pane and sent to the model
 * -- and could not stand in for a blocked start anyway: pi writes a session file only
 * once it holds a user or assistant message, which the block refuses, so
 * `project-manager/em` decides a blocked start from the Chains file itself.) While any
 * role is missing it refuses each submitted prompt with the same warning and the prompt
 * reaches no model, so no work starts on a Factory that cannot finish it. The Chains
 * file is read again on each prompt, through bin/missing-model-roles, so setting the
 * missing roles clears the block with no restart.
 *
 * A Notice never reaches that refusal: `project-manager/notices.ts` delivers one with
 * `pi.sendMessage(..., {triggerTurn: true})`, which starts a run without firing the
 * input event, so a blocked Manager took a model turn from every Notice that arrived
 * while a role was missing (fac-as77.29.4). The Notices reader therefore holds delivery
 * while this block stands, asking the query published below on each read that has a
 * batch to send: the Notice stays pending in its file, is never marked delivered or
 * acted on early, and the next read after the roles are set delivers it. Holding beats
 * stopping the turn in a before-agent-start hook, which pi does not let a handler
 * cancel: the run still invokes the provider's stream function, abort signal or not,
 * so the model is reached all the same.
 *
 * The file read is the one pi-chains routes a Manager on: `PI_CHAINS_FILE` when it names an
 * existing file (a pane's own copy after a scoped edit), else `chains.json` in the agent
 * folder the launcher names, which install links to the Mac-wide file the Profile names.
 * All three Managers load this extension from that folder (`project-manager/start` for a
 * Project Manager and an Epic Manager, `project-manager/gm` for the GM), so the check runs
 * for each alike. A Run node's session never reads it: `WORKFLOW_ID` rules those out, as
 * the pane-name keeper does, and a session with no Manager name (`FACTORY_PM_AGENT`, which
 * both launchers export) is not a Manager's session.
 *
 * A check that cannot run — the script missing, say — blocks nothing: a broken check must
 * not stop a Manager whose roles are set, and install puts the script beside this file's
 * real path, so it is there whenever the extension is.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The Factory root this file lives in, through its install link: `project-manager/` sits
 * in it, so the script and the instructions are beside this file by their real paths. */
const factoryRoot = dirname(dirname(realpathSync(import.meta.filename)));

/**
 * The key this extension publishes its missing-roles query under, on the process rather
 * than this load, so the Notices reader finds the query a reload published the way it
 * finds its Notice file (fac-as77.29.4). The query returns the roles with no model just
 * now and an empty list when none is missing, when this session is no Manager's, or when
 * the check cannot run -- the same answers the prompt refusal acts on, read fresh on
 * each call, so setting the roles clears the hold with no restart and no message.
 */
const missingRolesKey = Symbol.for("factory.model-roles.missing");

/** The missing-roles query the Notices reader asks before it sends a batch. */
type MissingRolesQuery = () => Array<string>;

/** A guard that checks a spawned command's stdout before the warning reads it as lines. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** The Chains file: `PI_CHAINS_FILE` when it names an existing file, else `chains.json` in
 * the agent folder (`PI_CODING_AGENT_DIR` when set, the person's pi folder otherwise),
 * the rule pi-chains routes by. */
const chainsPath = (): string => {
	const override = process.env.PI_CHAINS_FILE;

	if (override && existsSync(override)) {return override;}

	return join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "chains.json");
};

/** The roles with no model in the Chains file just now, or undefined when the check could
 * not run. The script exits 1 exactly while a role is missing, printing each one, and 0
 * printing nothing when every role has a model, so an exit that disagrees with its lines
 * is a check that did not run, not an answer. */
const missingRoles = (): Array<string> | undefined => {
	const result = spawnSync(join(factoryRoot, "bin", "missing-model-roles"), [chainsPath()], { encoding: "utf8", timeout: 5000 });

	if (result.error || !isString(result.stdout)) {return undefined;}

	const lines = result.stdout.split("\n").filter((line) => line.trim() !== "");

	if ((result.status === 0 && lines.length > 0) || (result.status === 1 && lines.length === 0) || (result.status !== 0 && result.status !== 1)) {return undefined;}

	return lines;
};

/** The one warning a missing role earns, at start and at each refused prompt: the roles
 * missing, and where the instructions for setting them are. */
const warningFor = (missing: Array<string>): string =>
	`Every Factory role needs at least one model before a Manager can work. Missing: ${missing.join(", ")}. Set each one as "Setting the model roles" in ${join(factoryRoot, "project-manager", "instructions.md")} says, then send the prompt again.`;

/** Whether this session is a Manager's: a Run node inherits the Manager's name but carries
 * `WORKFLOW_ID`, and a plain pi session has no Manager name at all. */
const isManager = (): boolean => !process.env.WORKFLOW_ID && Boolean(process.env.FACTORY_PM_AGENT);

export default function modelRoles(pi: ExtensionAPI): void {
	// Published for the Notices reader, which holds delivery while a role is missing:
	// the session_start and input handlers below cannot reach a Notice's turn, which
	// starts without either event (fac-as77.29.4).
	// SAFETY: missingRolesKey is the Symbol.for name this extension shares with project-manager/notices.ts, and no other Factory extension writes to this slot, so it holds only the query below; branding the shared global never claims another field.
	const processWide = globalThis as typeof globalThis & { [missingRolesKey]?: MissingRolesQuery };
	processWide[missingRolesKey] = (): Array<string> => (isManager() ? (missingRoles() ?? []) : []);

	pi.on("session_start", async (_event, ctx) => {
		if (!isManager()) {return;}

		const missing = missingRoles();

		if (missing && missing.length > 0) {
			ctx.ui.notify(warningFor(missing), "warning");
		}
	});

	pi.on("input", async (_event, ctx) => {
		if (!isManager()) {return { action: "continue" };}

		const missing = missingRoles();

		if (!missing || missing.length === 0) {return { action: "continue" };}

		ctx.ui.notify(warningFor(missing), "error");

		return { action: "handled" };
	});
}
