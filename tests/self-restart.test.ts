/**
 * A Manager restarts itself (project-manager/factory-manager.ts), seen in a real pi in a real terminal:
 * in its own pane, never over words in its text box, not at all once quit, after /new and /reload
 * as well as on a stamp change alone, once per stamp, and back on the model the Profile names now
 * unless the person picked another by hand, whose thinking level is kept too.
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

/** One Manager record row the fixture saw. */
type Row = { pid: number; started_at: string; state: string };

void test("a Manager told that what it runs on has changed restarts in its own place once nobody is writing in it, after /new and /reload too, and comes back on the model set now unless the person picked one by hand", () => {
	assert.ok(pi, "this Mac has a pi to start");
	const home = realpathSync(scratchDir("factory-restart-"));

	const seen: { rows: Record<string, Row>; args: Record<string, string>; child?: number; said?: string; requests_left?: Array<string> } = JSON.parse(
		execFileSync("python3", [join(root, "tests", "fixtures", "manager-in-a-pty.py"), root, join(home, "home"), pi, join(root, "tests", "fixtures", "reply-test-provider.ts"), join(home, "home", "projects"), `gm=${join(home, "home")}=`, "restart"], { encoding: "utf8", timeout: 120_000 }),
	);

	const at = (when: string): Row => {
		const row = seen.rows[when];
		assert.ok(row, when);

		return row;
	};

	// The last value pi was started with for `flag`: pi takes the last of two, so the last is the one it runs on.
	const startedWith = (when: string, flag: string): string | undefined => {
		const lines = (seen.args[when] ?? "").split("\n");
		const argv = lines.slice(lines.lastIndexOf("start") + 1).filter((line) => line.startsWith("arg=")).map((line) => line.slice(4));
		const flagAt = argv.lastIndexOf(flag);

		return flagAt >= 0 ? argv[flagAt + 1] : undefined;
	};

	assert.equal(at("started").state, "idle");
	assert.equal(at("started").pid, seen.child, "the record names the process pi runs under");
	assert.equal(at("with words in its box").started_at, at("after the early stamp").started_at, "nothing the person was writing is lost");
	assert.notEqual(at("once the box is empty").started_at, at("started").started_at);
	assert.equal(at("once the box is empty").pid, seen.child, "the same process, in the same pane");
	assert.match(seen.said ?? "", /gm will restart itself/);
	assert.notEqual(at("asked to").started_at, at("once the box is empty").started_at);
	assert.deepEqual(seen.requests_left ?? [], []);
	assert.notEqual(at("after the early stamp").started_at, at("started").started_at, "a stamp change in the first moments after the start is not missed");
	assert.notEqual(at("after /new").started_at, at("asked to").started_at, "starting a new conversation does not hide that what it runs on has changed");
	assert.equal(at("after /new").pid, seen.child, "the same process, in the same pane");
	assert.equal(at("still after /new").started_at, at("after /new").started_at, "it does not restart again for the same stamp");
	assert.notEqual(at("after /reload").started_at, at("after /new").started_at, "reloading does not hide that what it runs on has changed");
	assert.equal(at("still after /reload").started_at, at("after /reload").started_at, "it does not restart again for the same stamp");
	assert.equal(startedWith("after the hand-picked model", "--model"), "reply-test/reply-two", "a model picked by hand is kept over a restart");
	assert.equal(startedWith("after the hand-picked model", "--thinking"), "high", "and so is its thinking level");
	assert.equal(startedWith("after the hand-picked model again", "--model"), "reply-test/reply-two", "a model picked by hand is still kept at the next restart, not only the first");
	assert.equal(startedWith("after the hand-picked model again", "--thinking"), "high", "and so is its thinking level, again");
	assert.equal(startedWith("back on the profile model", "--model"), "reply-test/reply", "a Manager started on the plain model in its Profile comes back on the model now in the Profile");
	assert.equal(startedWith("after the suffixed profile model", "--model"), "reply-test/reply-two:high", "a Profile line with a thinking level starts pi on that model with that level");
	assert.equal(startedWith("back on reply after the suffix", "--model"), "reply-test/reply", "and a Manager started on it still comes back on the model now in the Profile");
	assert.equal(startedWith("after the bare profile model", "--model"), "reply-two", "a bare model id in the Profile starts pi on that model");
	assert.equal(startedWith("back on reply after the bare model", "--model"), "reply-test/reply", "and it too gives way to the changed line");
	assert.equal(startedWith("after the partial profile model", "--model"), "reply-tw", "part of a model id in the Profile starts pi on that model");
	assert.equal(startedWith("back on reply after the partial model", "--model"), "reply-test/reply", "and a model named by part of its id gives way to the changed line");
	assert.equal(startedWith("back on reply after the partial model", "--thinking"), undefined, "and no thinking level nobody asked for is passed on");
	assert.equal(startedWith("after the chain profile model", "--model"), "chain/pm", "a Chain in the Profile starts pi on that Chain");
	assert.equal(startedWith("after the hand-picked model on the chain", "--model"), "reply-test/reply-two", "a model picked by hand on a Chain start is kept over a restart");
	assert.equal(startedWith("after the hand-picked model on the chain", "--thinking"), "high", "and so is its thinking level");
	assert.equal(startedWith("after the hand-picked model on the chain again", "--model"), "reply-test/reply-two", "and still kept at the next restart, not only the first");
	assert.equal(startedWith("after the hand-picked model on the chain again", "--thinking"), "high", "and so is its thinking level, again");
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
