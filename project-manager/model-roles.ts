/**
 * model-roles: no Manager works until every Factory role has at least one model
 * (fac-as77.29.3, the Epic's Spec, "The block").
 *
 * A GM, Project Manager, Epic Manager or Epic Owner still opens while a role is missing, so
 * the person can set the models from the same pane's Mac. At session start this extension
 * shows one warning naming each missing role and what sets them — the setup command, or,
 * when this pane reads its own Chains file, how to add the roles to that file — in words
 * meant for the person. The warning is a UI notice only (`ctx.ui.notify`): it is never
 * recorded as a session message, so it never enters the model's context and no stale
 * claim that roles are missing reaches the model once the roles are set. (A recorded
 * custom message would do both -- shown a second time in the pane and sent to the model
 * -- and could not stand in for a blocked start anyway: pi writes a session file only
 * once it holds a user or assistant message, which the block refuses, so
 * `project-manager/em` decides a blocked start from the Chains file and from pi
 * running in the pane.) While any
 * role is missing it refuses each submitted prompt with the same warning and the prompt
 * reaches no model, so no work starts on a Factory that cannot finish it. The Chains
 * file is read again on each prompt, through bin/missing-model-roles, so setting the
 * missing roles clears the block with no restart.
 *
 * A Manager whose own role is missing opens on a placeholder Chain model this extension
 * registers at load (fac-as77.29.5). pi-chains registers a model for a role only while
 * the role has an entry, and registers no chain provider at all while no role has one
 * -- a fresh install's blank Chains file, or one whose roles are all empty lists -- so
 * pi started on `chain/pm` (or `chain/em`, `chain/eo`, `chain/gm`), as the launchers start it,
 * exited on the unknown model before this warning could show. For each Manager role
 * with no model when the extension loads, it therefore registers a virtual model under
 * the same `chain/<role>` name whose route throws, naming the missing role. The block
 * itself refuses every prompt while a role is missing, so no request reaches that
 * route; it stands only so pi opens on the Manager's own Chain and stays open showing
 * the warning. A role with a model gets no placeholder, so a real model pi-chains
 * registered stands in either load order. Once the file gains the role, pi-chains'
 * re-read registers the real model in the placeholder's place (registering the same
 * provider and id replaces it), and the next prompt runs on the Chain with no restart.
 *
 * A re-read needs an event pi-chains refreshes on: session start, a model selection or
 * a submitted prompt's input event. A typed prompt supplies the input event, but a
 * Notice's `triggerTurn` turn (below) supplies none of the three, and selecting the
 * same `chain/<role>` model again emits no model selection at all -- pi suppresses a
 * selection equal to the current one -- so a held Notice released once the roles were
 * set routed on the placeholder and threw, while roles were in fact set
 * (fac-as77.29.6). Before the first run that would start on a placeholder whose role
 * now has a model, this extension therefore steps the selection to another model and
 * back: the second selection emits the model_select pi-chains re-reads on, registering
 * the real Chain model in the placeholder's place, and routing resolves `chain/<role>`
 * only after that, at the run's first request. The step happens in a
 * before-agent-start handler, which does not stop the run (no handler can): it only
 * changes which registered model the run's first request routes on.
 *
 * A Notice never reaches that refusal: `project-manager/notices.ts` delivers one with
 * `pi.sendMessage(..., {triggerTurn: true})`, which starts a run without firing the
 * input event, so a blocked Manager took a model turn from every Notice that arrived
 * while a role was missing (fac-as77.29.4). The Notices reader therefore holds delivery
 * while this block stands, asking the query this extension publishes (through
 * `project-manager/missing-roles-query.ts`, fac-as77.29.7) on each read that has a
 * batch to send: the Notice stays pending in its file, is never marked delivered or
 * acted on early, and the next read after the roles are set delivers it. Holding beats
 * stopping the turn in a before-agent-start hook, which pi does not let a handler
 * cancel: the run still invokes the provider's stream function, abort signal or not,
 * so the model is reached all the same. The before-agent-start step above does not
 * stop a turn either: it only swaps the placeholder for the real Chain model before
 * the released Notice's first request routes, so the model is reached on its Chain.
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
import { publishMissingRolesQuery } from "./missing-roles-query.ts";

/** The Factory root this file lives in, through its install link: `project-manager/` sits
 * in it, so the script is beside this file by its real path. */
const factoryRoot = dirname(dirname(realpathSync(import.meta.filename)));

/** A guard that checks a spawned command's stdout before the warning reads it as lines. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** This pane's own Chains file, when `PI_CHAINS_FILE` names an existing one: the file a
 * scoped `/chains` save in this pane left behind, which pi-chains routes this pane on
 * instead of the Mac-wide file. */
const paneChainsPath = (): string | undefined => {
	const override = process.env.PI_CHAINS_FILE;

	return override && existsSync(override) ? override : undefined;
};

/** The Chains file: this pane's own file when it has one, else `chains.json` in the agent
 * folder (`PI_CODING_AGENT_DIR` when set, the person's pi folder otherwise), the rule
 * pi-chains routes by. */
const chainsPath = (): string => paneChainsPath() ?? join(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent"), "chains.json");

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

/** The command that sets every role's models in this Mac's Mac-wide Chains file, in a
 * terminal: the line the warning and a placeholder's error give the person while the file
 * read is that Mac-wide file, so neither sends them to a file written for Managers. */
const setupModelsCommand = "~/.local/share/factory/release/scripts/setup models --yes";

/** What sets the missing roles, in words meant for the person: the one set of steps the
 * warning and a placeholder's error both give, so neither ever states a step that cannot
 * clear the block it reads. On the Mac-wide file that is the setup command. When the file
 * read is this pane's own, that command sets a different file, so the steps leave it out
 * and say how that named file gains each missing role instead: in a terminal or an editor,
 * copy another role's entry there under the missing role's name, naming a model the person
 * has — the example shape given works on a file with no entry to copy either. */
const fixForMissing = (missing: Array<string>): string => {
	const paneFile = paneChainsPath();

	if (!paneFile) {return `Run ${setupModelsCommand} in a terminal, press Enter at a role to keep the models it already has, then send the prompt again.`;}

	const exampleRole = missing[0] ?? "role";

	return `Add each missing role to ${paneFile} in a terminal or an editor, each as a list with at least one model you have. Copy another role's entry in that file and change its key to the missing role's name — for example "${exampleRole}": [{"model": "provider/model", "thinking": "medium"}] — then send the prompt again.`;
};

/** The one warning a missing role earns, at start and at each refused prompt: the roles
 * missing, then what sets them. */
const warningFor = (missing: Array<string>): string => `Every Factory role needs at least one model before a Manager can work. Missing: ${missing.join(", ")}. ${fixForMissing(missing)}`;

/** Whether this session is a Manager's: a Run node inherits the Manager's name but carries
 * `WORKFLOW_ID`, and a plain pi session has no Manager name at all. */
const isManager = (): boolean => !process.env.WORKFLOW_ID && Boolean(process.env.FACTORY_PM_AGENT);

/** The roles a Manager starts on its own Chain by, the only ones a placeholder can stand
 * in for: a Manager session opens on one of these, never on a build or review role's. */
const managerRoles = new Set(["pm", "em", "eo", "gm"]);

export default function modelRoles(pi: ExtensionAPI): void {
	/** The Manager roles this load registered a placeholder for, kept for the load's life so a
	 * run starting on one can be told from a run on a real Chain model (fac-as77.29.6). */
	const placeholderRoles = new Set<string>();
	/** The placeholder model object registered for each such role, captured at session start,
	 * when the registry holds the very object this extension registered. Kept after the real
	 * model replaces it, so the placeholder stays recognisable for this load's life: a real
	 * registration is a different object, and a registration pi-chains removed while its role
	 * was missing leaves nothing registered for the role at all. Only identity is read, never
	 * a field, so the object is kept untyped. */
	const placeholderModels = new Map<string, object>();

	// Placeholder Chain models for the Manager roles with no model just now, so pi opens on
	// the Manager's own Chain where pi-chains registered none (see the header, fac-as77.29.5).
	// Only a missing role gets one, so a real model pi-chains registered is never overwritten
	// in either load order; the block below refuses every prompt while a role is missing, so
	// the placeholder's route never runs and stands only to throw if a request somehow
	// reaches it. The file is read once here, at load, the one moment pi's model lookup
	// needs the placeholder in place.
	if (isManager()) {
		for (const role of missingRoles() ?? []) {
			if (!managerRoles.has(role)) {continue;}

			placeholderRoles.add(role);
			pi.registerVirtualModel({
				provider: "chain",
				id: role,
				name: `Chain: ${role}`,
				thinkingLevels: ["off"],
				route: () => {
					throw new Error(`chain/${role} has no model in the Chains file, so this Manager cannot work on it yet. ${fixForMissing([role])}`);
				},
			});
		}
	}

	// Published for the Notices reader, which holds delivery while a role is missing:
	// the session_start and input handlers below cannot reach a Notice's turn, which
	// starts without either event (fac-as77.29.4).
	publishMissingRolesQuery((): Array<string> => (isManager() ? (missingRoles() ?? []) : []));

	pi.on("session_start", async (_event, ctx) => {
		if (!isManager()) {return;}

		const missing = missingRoles();

		if (missing && missing.length > 0) {
			ctx.ui.notify(warningFor(missing), "warning");

			// Capture each placeholder still standing, the registry's own object for the role,
			// so the before-agent-start handler below can tell it from the real Chain model
			// pi-chains registers in its place once the role gains a model (fac-as77.29.6).
			for (const role of missing) {
				if (!managerRoles.has(role)) {continue;}

				const registered = ctx.modelRegistry.find("chain", role);

				if (registered) {placeholderModels.set(role, registered);}
			}
		}
	});

	pi.on("input", async (_event, ctx) => {
		if (!isManager()) {return { action: "continue" };}

		const missing = missingRoles();

		if (!missing || missing.length === 0) {return { action: "continue" };}

		ctx.ui.notify(warningFor(missing), "error");

		return { action: "handled" };
	});

	// Before a run's first request, swap a placeholder the run would route on for the real
	// Chain model, once its role has gained a model (fac-as77.29.6; see the header). A run
	// reaches this handler for every starting message, typed or custom, and routing resolves
	// `chain/<role>` only after it, so a Notice's triggerTurn turn -- which fires no input
	// event for pi-chains to re-read on, and no model selection, pi suppressing a selection
	// equal to the current one -- takes the real Chain here instead of throwing on the
	// placeholder. While the role is still missing nothing changes: the Notices reader
	// holds its batch, typed prompts were refused above, and any other run still meets the
	// placeholder's own error.
	pi.on("before_agent_start", async (_event, ctx) => {
		if (!isManager()) {return;}

		const current = ctx.model;

		if (!current || current.provider !== "chain") {return;}

		const registered = ctx.modelRegistry.find("chain", current.id);
		const placeholder = placeholderModels.get(current.id);
		// The three ways the run stands on this load's placeholder: the placeholder itself
		// still registered, a registration removed while its role was missing (nothing
		// registered now), or -- before any capture -- the very object selected, registered
		// as a placeholder for this role.
		const placeholderStillRegistered = placeholder !== undefined && registered === placeholder;
		const noChainModelRegistered = registered === undefined;
		const placeholderNotYetCaptured = placeholder === undefined && placeholderRoles.has(current.id) && registered === current;
		const onPlaceholder = placeholderStillRegistered || noChainModelRegistered || placeholderNotYetCaptured;

		if (!onPlaceholder) {return;}

		const missing = missingRoles();

		if (!missing || missing.includes(current.id)) {return;}

		// Step the selection away and back, because pi emits model_select only when the
		// selected model actually changes, and pi-chains re-reads the Chains file on that
		// event: the return selection registers the real Chain model in the placeholder's
		// place before this run's first request routes (see the header). Another Chain
		// model is stepped to first when one is listed -- its own selection already re-reads,
		// and a virtual Chain model's only thinking level is off, the level this session
		// already runs on, so the step changes no thinking level -- and any other listed
		// model with credentials serves when no other Chain model is listed. A step that
		// cannot be taken leaves the placeholder to throw as before, rather than leaving
		// the session selected on the stepped-to model.
		const availableModels = ctx.modelRegistry.getAvailable();
		const stepAwayTargets = [...availableModels, ...ctx.modelRegistry.getAll().filter((model) => model.provider === "chain")];
		const seenModelKeys = new Set<string>([`${current.provider}/${current.id}`]);

		const distinctStepAwayTargets = stepAwayTargets.filter((model) => {
			const modelKey = `${model.provider}/${model.id}`;

			if (seenModelKeys.has(modelKey)) {return false;}

			seenModelKeys.add(modelKey);

			return true;
		});

		const chainTargetsFirst = [
			...distinctStepAwayTargets.filter((model) => model.provider === "chain"),
			...distinctStepAwayTargets.filter((model) => model.provider !== "chain"),
		];

		let steppedAway = false;

		for (const stepAwayTarget of chainTargetsFirst) {
			try {
				await pi.setModel(stepAwayTarget);
				steppedAway = true;
				break;
			} catch {
				// The next listed model is tried; a selection that fails changed nothing.
			}
		}

		if (!steppedAway) {return;}

		try {
			await pi.setModel(ctx.modelRegistry.find("chain", current.id) ?? current);
		} catch {
			try {
				await pi.setModel(current);
			} catch {
				// The session stays on the stepped-to model; the run routes there rather
				// than on the placeholder, and the next selection of the Chain re-reads.
			}
		}
	});
}
