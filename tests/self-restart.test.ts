/**
 * A Manager restarts itself (project-manager/factory-manager.ts), seen in a real pi in a real terminal:
 * in its own place, never over words in its text box, and not at all once it was quit.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** The Factory's own pi where this Mac has it, else the one on PATH. */
const pi = [join(process.env.HOME ?? "", ".local", "share", "factory", "commands", "pi"), ...(process.env.PATH ?? "").split(":").map((folder) => join(folder, "pi"))].find((file) => {
	try {
		accessSync(file, constants.X_OK);

		return true;
	} catch {
		return false;
	}
});

void test("a Manager told that what it runs on has changed restarts in its own place, once nobody is writing in it", () => {
	assert.ok(pi, "this Mac has a pi to start");
	const home = realpathSync(scratchDir("factory-restart-"));

	const seen: Record<string, { pid: number; started_at: string; state: string }> & { child?: number; said?: string } = JSON.parse(
		execFileSync("python3", [join(root, "tests", "fixtures", "manager-in-a-pty.py"), root, join(home, "home"), pi, join(root, "tests", "fixtures", "reply-test-provider.ts"), join(home, "home", "projects"), `gm=${join(home, "home")}=`, "restart"], { encoding: "utf8", timeout: 120_000 }),
	);

	const at = (when: string): { pid: number; started_at: string; state: string } => {
		const row = seen[when];
		assert.ok(row, when);

		return row;
	};

	assert.equal(at("started").state, "idle");
	assert.equal(at("started").pid, seen.child, "the record names the process pi runs under");
	assert.equal(at("with words in its box").started_at, at("started").started_at, "nothing the person was writing is lost");
	assert.notEqual(at("once the box is empty").started_at, at("started").started_at);
	assert.equal(at("once the box is empty").pid, seen.child, "the same process, in the same pane");
	assert.match(seen.said ?? "", /gm will restart itself/);
	assert.notEqual(at("asked to").started_at, at("once the box is empty").started_at);
	assert.deepEqual(seen["requests left"], []);
	assert.equal(at("quit").state, "ended");
});

void test("two Managers in one folder report two different resume commands to herdr, each holding its own label", () => {
	assert.ok(pi, "this Mac has a pi to start");
	const mac = factoryHome();
	const folder = mac.project("shared");
	const home = realpathSync(scratchDir("factory-restart-two-"));

	const seen: { folder: string; managers: Array<{ label: string; folder: string }>; reports: Array<string> } = JSON.parse(
		execFileSync(
			"python3",
			[join(root, "tests", "fixtures", "manager-in-a-pty.py"), root, join(home, "home"), pi, join(root, "tests", "fixtures", "reply-test-provider.ts"), folder, `gm=${join(home, "home")}=p1`, `start=${folder}=p2`, "two"],
			{ encoding: "utf8", timeout: 180_000, env: { ...process.env, PATH: mac.env.PATH, STAND_INS: mac.env.STAND_INS } },
		),
	);

	assert.deepEqual(seen.managers.map(({ label }) => label).sort(), ["gm", "pm-shared"]);
	assert.ok(seen.managers.every(({ folder }) => folder === seen.folder), "both Managers stand in the one folder");
	const [first, second] = seen.reports;
	assert.ok(first && second, "each Manager reported a resume command");
	assert.notEqual(first, second, "herdr starts only one of two panes with the same folder and command");
	assert.ok(seen.reports.some((report) => report.endsWith("manager-resume gm")), "the GM's command holds its label");
	assert.ok(seen.reports.some((report) => report.endsWith("manager-resume pm-shared")), "the Project Manager's command holds its label");
});
