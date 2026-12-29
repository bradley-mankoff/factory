/**
 * Starting pi itself as a Manager, for the tests that start pi directly.
 *
 * The Managers' launchers (project-manager/start, project-manager/gm) export
 * FACTORY_MANAGER_PID with their own process number and then become pi, which keeps that
 * number; how who.ts tells a Manager from an agent it sent is that equality. A test that
 * starts pi itself names the number the same way: the shell takes its own number (`$$`)
 * and execs pi in its place, keeping the number, so the pi process a test drives is a
 * Manager's own session.
 */

/** How to spawn `piPath` with `args` as a Manager's own pi: a shell that names its own
 * process number as FACTORY_MANAGER_PID and execs pi in its place. */
export function managerPiSpawn(piPath: string, args: Array<string>) {
	return { command: "/bin/sh", argv: ["-c", 'FACTORY_MANAGER_PID=$$ exec "$@"', "sh", piPath, ...args] };
}
