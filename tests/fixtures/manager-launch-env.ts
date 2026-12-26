/**
 * The Manager launch variables a live Manager pane's shell exports and
 * `project-manager/start` reads to choose the role and branch it starts
 * (fac-as77.123):
 * `FACTORY_EM_EPIC` names the Epic an Epic Manager leads, `FACTORY_EO_EPIC`
 * the Epic an Epic Owner owns, and `FACTORY_PM_BRANCH` the branch either of
 * them leads. A test that builds a Manager start's environment from the
 * calling shell's environment strikes every name here first, then names any
 * it means itself: a Run an Epic Owner started inherits its pane's
 * `FACTORY_EO_EPIC` and `FACTORY_PM_BRANCH`, and a start that kept them
 * would take the test's plain Project Manager for that Owner. One list, so
 * the next launch variable is added in one place.
 */
export const MANAGER_LAUNCH_ENV: ReadonlyArray<string> = ["FACTORY_EM_EPIC", "FACTORY_EO_EPIC", "FACTORY_PM_BRANCH"];

/** Strike every Manager launch variable from `env`, in place. */
export function stripManagerLaunchEnv(env: NodeJS.ProcessEnv): void {
	for (const key of MANAGER_LAUNCH_ENV) {
		delete env[key];
	}
}
