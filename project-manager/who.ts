/**
 * who: which agent this pi process is. Every Factory extension asks here, so none keeps a rule
 * of its own.
 *
 * A Manager is the process its launcher became: project-manager/start and project-manager/gm
 * export FACTORY_MANAGER_PID with their own number and then become pi, which keeps it. An agent
 * a Manager sends inherits every variable of its Manager's, that one included, but runs under a
 * number of its own, so it is never taken for its Manager. A Run's steps all run inside Archon's
 * process, which marks itself the same way on its first step, so an agent a step sends is told
 * from the step. The person's own pi has none of these variables.
 */
import { realpathSync } from "node:fs";
import { dirname } from "node:path";

export type Role = "gm" | "pm" | "eo" | "em";

export type Who =
	| { kind: "manager"; label: string; role: Role; epic: string }
	| { kind: "run-step"; run: string; node: string }
	| { kind: "helper"; label: string; run: string; node: string }
	| { kind: "person" };

/** The Factory's folder, found from this file through the link install makes to it. */
export const factoryRoot = dirname(dirname(realpathSync(import.meta.filename)));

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

/** The role a Manager's label begins with, by the rule in bin/pm-pane. */
function roleOf(label: string): Role {
	const head = label.split("-", 1)[0];

	return head === "gm" || head === "eo" || head === "em" ? head : "pm";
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

	// Unset only where no launcher ran, as in a test that starts pi itself.
	if ((process.env.FACTORY_MANAGER_PID ?? own) !== own) {return { kind: "helper", label, run, node: "" };}

	return { kind: "manager", label, role: roleOf(label), epic: process.env.FACTORY_EO_EPIC ?? process.env.FACTORY_EM_EPIC ?? "" };
}
