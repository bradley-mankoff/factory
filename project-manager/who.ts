/**
 * who: which agent this pi process is. Every Factory extension asks here, so none keeps a rule
 * of its own.
 *
 * A Manager is the process its launcher became: project-manager/start and project-manager/gm
 * export FACTORY_MANAGER_PID with their own number and then become pi, which keeps it. An agent
 * a Manager sends inherits every variable of its Manager's, that one included, but runs under a
 * number of its own, so it is never taken for its Manager; an agent sent without that variable
 * inherits the Manager's name but no Manager number, and is a helper the same way. Only a
 * process carrying its launcher's number is a Manager, so a test that starts pi itself has to
 * name the number the way the launchers do. A Run's steps all run inside Archon's process,
 * which marks itself the same way on its first step, so an agent a step sends is told from the
 * step. The person's own pi has none of these variables.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export type Role = "gm" | "pm" | "em";

export type Who =
	| { kind: "manager"; label: string; role: Role; epic: string }
	| { kind: "run-step"; run: string; node: string }
	| { kind: "helper"; label: string; run: string; node: string }
	| { kind: "person" };

/** The folder of this file's own version, found through the links install makes to it. */
const ownFolder = dirname(dirname(realpathSync(import.meta.filename)));

/** The Factory's folder, whose paths last from version to version (scripts/install-version). */
export const factoryRoot = existsSync(join(ownFolder, "..", "in-use")) ? dirname(dirname(ownFolder)) : ownFolder;

/** The folder of the programs an extension runs: a step of a Run's those of the extension's own version,
 * a Manager's those in use, because a Manager can outlive the version it started on. */
export const programs = (): string => join(process.env.WORKFLOW_ID ? ownFolder : factoryRoot, "bin");

/** A guard for what Archon says of the step it runs. */
function namesAStep(value: unknown): value is { path: string } {
	return typeof value === "object" && value !== null && "path" in value && typeof value.path === "string";
}

/** The step of the Run this process works on, from Archon's own account of it. */
function runNode(): string {
	try {
		const execution: unknown = JSON.parse(process.env.ARCHON_NODE_EXECUTION ?? "{}");

		return namesAStep(execution) ? execution.path : "";
	} catch {
		// No step named; the Run's id alone still says where this belongs.
		return "";
	}
}

/** The role a Manager's label begins with, by the rule in bin/pm-pane. An Epic agent's
 * pre-rename eo label is the em role it now runs on, for a session a start typed before
 * the rename still holds. */
function roleOf(label: string): Role {
	const head = label.split("-", 1)[0];

	return head === "gm" || head === "em" || head === "eo" ? (head === "eo" ? "em" : head) : "pm";
}

/** Every label naming this Manager: an Epic agent's em-... label and the eo-... its
 * records and Asks carried before the rename (fac-as77.189.9), each naming the same
 * Manager. Any other label names only itself. The pairing is by the label's own prefix:
 * the exact counterpart of a hashed long label is named by bin/pm-pane in Python
 * (`factory_core.managers.epic_labels`), which a session here has no folder to ask. */
export function managerLabels(label: string): Array<string> {
	const dash = label.indexOf("-");
	const head = dash === -1 ? label : label.slice(0, dash);
	const tail = dash === -1 ? "" : label.slice(dash + 1);

	return (head === "em" || head === "eo") && tail ? [label, `${head === "em" ? "eo" : "em"}-${tail}`] : [label];
}

/** Whether an Ask naming `askingPane` was asked by the Manager `ownLabel` names, under
 * either of its labels: a question put in as eo-... before the rename still waits in the
 * renamed em- session's own name, and the other way round. */
export function isOwnAsk(ownLabel: string, askingPane: string): boolean {
	return managerLabels(ownLabel).includes(askingPane);
}

export function whoAmI(): Who {
	const run = process.env.WORKFLOW_ID ?? "";
	const label = process.env.FACTORY_PM_AGENT ?? "";
	const own = String(process.pid);

	if (run) {
		process.env.FACTORY_RUN_PID ??= own;

		return process.env.FACTORY_RUN_PID === own ? { kind: "run-step", run, node: runNode() } : { kind: "helper", label, run, node: runNode() };
	}

	if (!label) {return { kind: "person" };}

	// The launcher's number, or no number at all: a process with this Manager's name but not
	// its number -- inherited mismatch and unset alike -- is an agent the Manager sent.
	if (process.env.FACTORY_MANAGER_PID !== own) {return { kind: "helper", label, run, node: "" };}

	return { kind: "manager", label, role: roleOf(label), epic: process.env.FACTORY_EM_EPIC ?? process.env.FACTORY_EO_EPIC ?? "" };
}
