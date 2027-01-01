/**
 * A Manager restarts itself (project-manager/factory-manager.ts), seen in a real pi in a real terminal:
 * in its own pane, never over words in its text box, not at all once quit, after /new and /reload
 * as well as on a stamp change alone, once per stamp, and back on the model the Profile names now
 * unless the person picked another by hand, whose thinking level is kept too. Beside the restart,
 * its closing itself: a stale close request dropped, a fresh one not acted on over words in its
 * box, with a prompt open or at work, or idle with a message still queued -- each held past
 * the close's quiet time after the last key, so that condition alone keeps it standing -- or
 * within fifteen minutes of a key pressed for /new or just before its own restart (ten seconds
 * here, against the restart's one), a turn starting drops the request, and once the box is
 * empty and it is quiet it quits with its goodbye in the record. The queued-while-idle state
 * is reached as a person reaches it: a message queued behind a held turn, then /compact,
 * whose abort ends the turn without draining the queue.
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

/** A guard that checks a parsed value is a request the test provider recorded. */
function isRequest(value: unknown): value is { messages: Array<string> } {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * How long a PTY scenario may run before the test stops it: an outer guard only. The
 * scenarios carry minutes of fixed waits of their own (quiet periods scaled to seconds),
 * and under the full check many suites run at once, so a scenario starved of the
 * processor for minutes still finishes its stages -- its own polls check what they wait
 * for whenever they are scheduled. 210 seconds was not enough under that load.
 */
const PTY_TIMEOUT_MS = 900_000;

/** One Manager record row the fixture saw. */
type Row = { pid: number; started_at: string; state: string };

void test("a Manager told that what it runs on has changed restarts in its own place once nobody is writing in it, after /new and /reload too, and comes back on the model set now unless the person picked one by hand", () => {
	assert.ok(pi, "this Mac has a pi to start");
	const home = realpathSync(scratchDir("factory-restart-"));

	const seen: { rows: Record<string, Row>; args: Record<string, string>; child?: number; said?: string; requests_left?: Array<string>; close_requests_after_the_stale_one?: Array<string>; close_requests_with_words_in_its_box?: Array<string>; close_requests_after_closing?: Array<string>; close_requests_after_agent_start?: Array<string>; close_requests_while_queued_and_idle?: Array<string> } = JSON.parse(
		execFileSync("python3", [join(root, "tests", "fixtures", "manager-in-a-pty.py"), root, join(home, "home"), pi, join(root, "tests", "fixtures", "reply-test-provider.ts"), join(home, "home", "projects"), `gm=${join(home, "home")}=`, "restart"], { encoding: "utf8", timeout: PTY_TIMEOUT_MS }),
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
	assert.equal(at("stale close dropped").started_at, at("before closing").started_at, "a close request older than two minutes is dropped, and the Manager stands");
	assert.deepEqual(seen.close_requests_after_the_stale_one ?? [], [], "the dropped request is taken away");
	assert.equal(at("close with words in its box").started_at, at("before the final close").started_at, "a fresh close request is not acted on while words stand in its box, held there past ten seconds after the last key");
	assert.equal((seen.close_requests_with_words_in_its_box ?? []).length, 1, "the fresh request stands while the box holds words");
	assert.equal(at("close after /new, a recent key").state, "idle", "a key pressed for /new still counts after the reload, so the Manager stands");
	assert.equal(at("close after /new, a recent key").started_at, at("after /new for closing").started_at, "and is the same process, not one that closed and came back");
	assert.equal(at("close after a restart, a recent key").state, "idle", "a key pressed just before its own restart still counts in the process after it");
	assert.equal(at("close after a restart, a recent key").started_at, at("after a restart that followed a key").started_at, "and that process stands, although fifteen minutes at this scale is ten seconds and the restart's quiet is one");
	assert.equal(at("close with a prompt open").state, "asking", "a fresh close request is not acted on while a prompt is open, held open past ten seconds after the last key");
	assert.deepEqual(seen.close_requests_after_agent_start ?? [], [], "a turn starting drops a close request left while the Manager stood idle");
	assert.equal(at("close while working").state, "working", "a fresh close request is not acted on while the Manager works, held at work past ten seconds after the last key");
	assert.equal(at("close while queued").state, "working", "nor with a message queued behind that held turn");
	assert.equal(at("close while queued and idle").state, "idle", "nor idle with that message still queued, left there when /compact aborted the turn: past ten seconds after the last key, the queued message alone keeps it standing");
	assert.equal(at("close while queued and idle").pid, seen.child, "and it is the same process, not one that closed and came back");
	assert.equal((seen.close_requests_while_queued_and_idle ?? []).length, 1, "the close request stands while the message queues, for the tidying to take away once it has gone");
	assert.equal(at("close just after its box was emptied").started_at, at("before the final close").started_at, "emptying the box is itself a key: two seconds later, past the restart's one second of quiet, the Manager still stands");
	assert.equal(at("close just after its box was emptied").state, "idle", "and stands idle, not ended");
	assert.equal(at("closed").state, "ended", "once the box is empty and it is quiet for the close's fifteen minutes, the Manager closes itself with its goodbye in the record");
	assert.equal((seen.close_requests_after_closing ?? []).length, 1, "the request it acted on stands for the tidying to take away");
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
			{ encoding: "utf8", timeout: PTY_TIMEOUT_MS, env: { ...process.env, PATH: mac.env.PATH, STAND_INS: mac.env.STAND_INS } },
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

void test("the planning agent open at the install restarts itself in its own process and reads both unread old-file lines, each once", () => {
	assert.ok(pi, "this Mac has a pi to start");
	const mac = factoryHome();
	const folder = mac.project("repo", { beads: [{ id: "fac-123", issue_type: "epic" }] });
	const home = realpathSync(scratchDir("factory-rename-"));

	const seen: { rows: Record<string, Row & { label: string }>; requests: string; child: number } = JSON.parse(
		execFileSync("python3", [join(root, "tests", "fixtures", "manager-in-a-pty.py"), root, join(home, "home"), pi, join(root, "tests", "fixtures", "reply-test-provider.ts"), join(home, "home", "projects"), `old-start=${folder}=`, "rename"], { encoding: "utf8", timeout: PTY_TIMEOUT_MS }),
	);

	assert.equal(seen.rows.started.label, "eo-repo-fac-123", "the planning agent stood open under its old label");
	assert.equal(seen.rows.restarted.label, "em-repo-fac-123", "and came back under its new label");
	assert.equal(seen.rows.restarted.pid, seen.child, "in its own process, as factory-manager.ts restarts it");
	assert.notEqual(seen.rows.restarted.started_at, seen.rows.started.started_at, "started afresh by its own restart");

	// Each request logs the whole conversation it was sent, so a line delivered on the first
	// turn stands in every later request's history too: count it among the messages of the
	// last request, where a second handing-over would stand as a second message.
	// The reply provider writes one JSON object a line holding {messages: string[]}, the text
	// of each message it was sent (tests/fixtures/reply-test-provider.ts).
	const requests = seen.requests.split("\n").filter(Boolean).map((line) => {
		const parsed: unknown = JSON.parse(line);

		assert.ok(isRequest(parsed), "the provider recorded a request");

		return parsed;
	});

	const lastMessages = requests.at(-1)?.messages ?? [];

	const inConversation = (marker: string): number => lastMessages.filter((message) => message.includes(marker)).length;

	assert.equal(inConversation("waited unread in the old file"), 1, "the unread line of its eo- file reached it once, and no second time");
	assert.equal(inConversation("retired agent left unread"), 1, "the line the retired agent left in the em- file reached it once, and no second time");
});
