/**
 * Messages between the person and the GM through the assistant door (fac-as77.181.9): the person's
 * assistant sends a message that reaches the GM as a Notice counting as his own word, the GM replies
 * with `factory gm-reply <id>`, and the assistant reads that reply back by the message's id. The
 * seam is the door as a client sees it, as in assistant-door.test.ts: each test starts the real
 * server on the loopback address, with the stand-in GitHub of tests/fixtures/door-server.ts, and
 * talks MCP over HTTP. What the GM is given is read where bin/tell-pm leaves it, the GM's Notice
 * file, and what is kept is read where a catch-up reads it, the news feed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home, Json } from "./fixtures/factory-home.ts";
import { serveDoor } from "./fixtures/door-server.ts";
import type { Door } from "./fixtures/door-server.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");

/** What factory_tell_gm answers. */
type Sent = {
	read_at?: string;
	id?: string;
	sent?: boolean;
	waiting?: boolean;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** What factory_gm_reply answers. */
type Reply = {
	read_at?: string;
	id?: string;
	found?: boolean;
	reply?: string | null;
	replied_at?: string;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** One news event as `factory news --json` prints it. */
type NewsEvent = { at: string; kind: string; project: string; text: string };

/** Calls one door tool and takes its answer as the shape named: a refusal or a missing answer fails here, naming the reply. */
const callTool = async <Answer>(door: Door, token: string, name: string, args: Record<string, Json> = {}): Promise<Answer> => {
	const { status, answer, body } = await door.call(token, name, args);

	assert.equal(status, 200, body);

	return promised<Answer>(JSON.stringify(answer));
};

const pause = (seconds: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

/** The lines of the GM's Notice file on this Mac, where bin/tell-pm leaves what the GM is told. */
const gmNotices = (mac: Home): Array<string> => {
	const file = join(mac.factory, "notices", "gm.md");

	return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};

/** The news since the person was last caught up, without moving his bookmark. */
const news = (mac: Home): Array<NewsEvent> => promised<Array<NewsEvent>>(mac.run("factory", ["news", "--peek", "--json"]).stdout);

void test("a message with quotes, backticks, a dollar sign and a line break reaches the GM as one Notice, word for word, and nothing in it is run", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const ran = join(mac.home, "ran-by-the-message");
	const door = await serveDoor(mac);
	const token = await door.signIn();

	const before = Date.now();

	const sent = await callTool<Sent>(door, token, "factory_tell_gm", {
		message: `Please "pass this on" \`exactly\` and spend $5, then $(touch ${ran}) on the next\nline \`touch ${ran}\` done`,
	});

	const after = Date.now();

	assert.ok(sent.id, `the send gives back the message's id: ${JSON.stringify(sent)}`);
	assert.equal(sent.sent, true, "the message was left for the GM");
	const readAt = Date.parse(String(sent.read_at));

	assert.ok(Number.isFinite(readAt) && readAt >= before - 5000 && readAt <= after + 5000, `read_at names when the facts were read: ${sent.read_at}`);

	// The line break is folded to a space and every other character kept, so the whole message
	// stands in the one Notice line the GM's session takes from its file.
	const folded = `Please "pass this on" \`exactly\` and spend $5, then $(touch ${ran}) on the next line \`touch ${ran}\` done`;
	const lines = gmNotices(mac);

	assert.equal(lines.length, 1, `the message reached the GM as one Notice: ${JSON.stringify(lines)}`);
	assert.ok(lines[0].includes(folded), `every word and character stands, the line break folded: ${lines[0]}`);
	assert.ok(lines[0].includes(sent.id), `the Notice carries the message's id: ${lines[0]}`);
	assert.ok(lines[0].includes("through his assistant"), `the Notice says it is the person's word through his assistant: ${lines[0]}`);
	assert.ok(lines[0].includes("his own word"), `the Notice says it counts as his own word: ${lines[0]}`);
	assert.equal(existsSync(ran), false, "nothing in the message was run");

	const empty = await callTool<Sent>(door, token, "factory_tell_gm", { message: "  \n  " });

	assert.equal(empty.sent, false, "a message with no words is refused, not left as an empty Notice");
	assert.equal(gmNotices(mac).length, 1, "the refused message left no second Notice");

	const nulled = await callTool<Sent>(door, token, "factory_tell_gm", { message: "keep\0this word" });

	assert.equal(nulled.sent, true, "a NUL in the message does not end the call in an error");
	assert.ok(gmNotices(mac).at(-1)?.includes("keepthis word"), `the NUL is dropped and the words stand: ${gmNotices(mac).at(-1)}`);
});

void test("the GM's reply, given with factory gm-reply naming the id, is read back by the reply tool with a planted key blanked", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);
	const token = await door.signIn();

	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "should the total round up?" });
	assert.ok(sent.id, `the send gives back the message's id: ${JSON.stringify(sent)}`);

	const beforeReply = await callTool<Reply>(door, token, "factory_gm_reply", { id: sent.id });

	assert.equal(beforeReply.found, true, "the message is known before the GM has replied");
	assert.equal(beforeReply.reply, null, "no reply stands before the GM gives one");

	// The GM's verb refuses an id no message was kept under, so a mistyped id keeps no reply.
	const wrong = mac.run("factory", ["gm-reply", "no-such-message", "round it up"]);
	assert.notEqual(wrong.status, 0, "a reply naming no kept message is refused");
	assert.match(wrong.stderr + wrong.stdout, /no-such-message/);

	const key = `ghp_${"A1".repeat(18)}`;
	const replied = mac.run("factory", ["gm-reply", sent.id, `Round it up, the key was ${key} all along`]);

	assert.equal(replied.status, 0, replied.stderr);

	const answer = await callTool<Reply>(door, token, "factory_gm_reply", { id: sent.id });

	assert.equal(answer.found, true);
	assert.ok(answer.reply, `the reply comes back: ${JSON.stringify(answer)}`);
	assert.ok(answer.reply.includes("Round it up"), "the reply's words stand");
	assert.ok(answer.reply.includes("[REDACTED]"), "the planted key is blanked");
	assert.ok(!answer.reply.includes(key), "the planted key itself never leaves");
	assert.ok(answer.replied_at, "the answer names when the GM replied");

	// Only the person's message is folded to one line; a reply is kept as the GM wrote it, so a
	// list in the reply still reads as a list.
	const corrected = mac.run("factory", ["gm-reply", sent.id, "Round it up:\n- the total rounds up\n- the key  stays out"]);

	assert.equal(corrected.status, 0, corrected.stderr);
	const correctedAnswer = await callTool<Reply>(door, token, "factory_gm_reply", { id: sent.id });

	assert.equal(correctedAnswer.reply, "Round it up:\n- the total rounds up\n- the key  stays out", "the reply keeps its line breaks and spacing");

	const unknown = await callTool<Reply>(door, token, "factory_gm_reply", { id: "no-such-message" });

	assert.equal(unknown.found, false, "an id no message was kept under is answered found=false, not as no reply yet");
	assert.equal(unknown.reply ?? null, null);
});

void test("message and reply both stand in the news, and the reply is still found by id after the server restarts", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);
	const token = await door.signIn();

	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "tell me when alpha lands" });
	const id = sent.id;

	assert.ok(id);
	const replied = mac.run("factory", ["gm-reply", id, "Alpha lands on develop already"]);

	assert.equal(replied.status, 0, replied.stderr);

	const events = news(mac);
	const messageEvent = events.find((event) => event.text.includes(id) && event.text.includes("tell me when alpha lands"));

	assert.ok(messageEvent, `the message stands in the news a catch-up reads: ${JSON.stringify(events)}`);
	assert.ok(events.some((event) => event.text.includes(id) && event.text.includes("Alpha lands on develop already")), `the reply stands in the news too: ${JSON.stringify(events)}`);

	await door.stop();

	const restarted = await serveDoor(mac);
	const restartedToken = await restarted.signIn();
	const answer = await callTool<Reply>(restarted, restartedToken, "factory_gm_reply", { id });

	assert.equal(answer.found, true, "the message is still found by id once the server has restarted");
	assert.equal(answer.reply, "Alpha lands on develop already", "its reply comes back whole after the restart");
});

void test("an update reaches an open door by itself: the new version serves on the same port and sign-in, and still passes a message after the old version is deleted", async () => {
	// Two version folders in the lasting place install keeps (scripts/install-version):
	// versions/in-use names the version in use, and the lasting bin link leads through
	// it, so swinging that one link is putting the other version in the door's place.
	// The second version's instructions carry a marker no first-version server can
	// answer with, so the marker appearing proves the new version, not the old one
	// still running, serves.
	const place = scratchDir("door-versions-");
	const versions = join(place, "versions");

	mkdirSync(versions, { recursive: true });

	for (const name of ["1.0", "1.1"]) {
		mkdirSync(join(versions, name));
		cpSync(join(root, "bin"), join(versions, name, "bin"), { recursive: true, filter: (source) => !source.split("/").includes("__pycache__") });
		chmodSync(join(versions, name, "bin", "assistant-door"), 0o755);
	}

	const secondServer = join(versions, "1.1", "bin", "factory_core", "door", "server.py");
	const secondText = readFileSync(secondServer, "utf8");
	const marked = secondText.replace('"This door is the Factory', '"Version two door. This door is the Factory');

	assert.notEqual(marked, secondText, "the second version's marker stands in its instructions where the test puts it");
	writeFileSync(secondServer, marked);
	symlinkSync("1.0", join(versions, "in-use"));
	symlinkSync(join("versions", "in-use", "bin"), join(place, "bin"));

	const mac = factoryHome();

	mac.project("alpha");
	const door = await serveDoor(mac, {}, { program: join(place, "bin", "assistant-door") });
	const token = await door.signIn();

	assert.ok(!(await door.serverInstructions(token)).includes("Version two door"), "the first version serves before anything is put in its place");

	// Putting the second version in its place is the only command given: no login job
	// is touched and no sign-in is made again, so the token from before must still
	// answer once the new version serves.
	symlinkSync("1.1", join(versions, "next"));
	renameSync(join(versions, "next"), join(versions, "in-use"));

	let served: string | null = null;

	for (let tries = 0; tries < 120 && served === null; tries++) {
		try {
			const text = await door.serverInstructions(token);

			if (text.includes("Version two door")) {served = text;}
		} catch { /* the gap while the old server goes and the new one starts on the same port */ }

		if (served === null) {await pause(1);}
	}

	assert.ok(served, "with no command given and no login, the same signed-in client is answered by the second version on the same port");

	// The first version's folder is deleted one day, as install deletes a version out
	// of use: the door still passes a message to the GM, so nothing it serves stands
	// in the folder that went.
	rmSync(join(versions, "1.0"), { recursive: true, force: true });

	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "after the update, this still reaches you" });

	assert.ok(sent.id, `the send gives back the message's id: ${JSON.stringify(sent)}`);
	assert.equal(sent.sent, true, "the message was left for the GM by the new version, with the old version's folder deleted");
	assert.ok(gmNotices(mac).at(-1)?.includes("after the update, this still reaches you"), `the message stands in the GM's Notice file: ${JSON.stringify(gmNotices(mac))}`);
});

void test("with no GM running, the message is kept for the GM's next start and the assistant is told it is waiting", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);
	const token = await door.signIn();

	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "a quiet word for when you start" });

	assert.equal(sent.sent, true, "the message was kept though no GM runs");
	assert.equal(sent.waiting, true, "the assistant is told the message is waiting for the GM");

	// The line stands in the GM's Notice file, which a GM session starting later delivers as it
	// starts — the same file, and the same wait, as a Notice left while a Manager was stopped.
	const lines = gmNotices(mac);

	assert.equal(lines.length, 1, `the kept message stands where the GM's next session takes it: ${JSON.stringify(lines)}`);
	assert.ok(lines[0].includes("a quiet word for when you start"), lines[0]);

	// Once a GM runs, a further message is not waiting: it stands in the same file for the
	// running session to take, and the answer stops saying it waits.
	mac.manager("gm", { role: "gm", folder: mac.home, pane: "p9", state: "idle" });
	const told = await callTool<Sent>(door, token, "factory_tell_gm", { message: "another word, now that you run" });

	assert.equal(told.sent, true);
	assert.equal(told.waiting, false, "with a GM running, the assistant is not told the message waits for a start");
	assert.equal(gmNotices(mac).length, 2, "both messages stand in the GM's Notice file");
});

void test("a connecting client receives the server's instructions", async () => {
	const mac = factoryHome();
	mac.project("alpha");
	const door = await serveDoor(mac);
	const token = await door.signIn();

	const instructions = await door.serverInstructions(token);

	assert.ok(instructions.length > 0, "the initialize answer carries the server's instructions");
	assert.match(instructions, /finished file[^.]*\bmail\b/i, "the instructions say a finished file the person asks for is mailed to him");
	assert.match(instructions, /ask the GM to mail/i, "and that the assistant asks the GM to mail it");
	assert.match(instructions, /do(?:es)? not read (the file|it) out/i, "and that the assistant does not read the file out itself instead");
});

void test("when tell-pm does not answer in time, sent is left out as not known, never read as false", async () => {
	const mac = factoryHome();

	mac.project("alpha");
	mac.env["FACTORY_TELL_TIMEOUT_SECONDS"] = "2";
	// The GM's Notice file is a FIFO with no reader, so tell-pm hangs in its write past the
	// shortened shared limit, however far it got — the case where the line may already stand.
	mkdirSync(join(mac.factory, "notices"), { recursive: true });
	const fifo = spawnSync("mkfifo", [join(mac.factory, "notices", "gm.md")]);

	assert.equal(fifo.status, 0, fifo.stderr);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "start alpha" });

	assert.ok(sent.id, `the kept message still bears its id: ${JSON.stringify(sent)}`);
	assert.equal(sent.sent, undefined, "no answer came, so sent is left out, not read as false");
	assert.ok(
		(sent.unreadable ?? []).some((each) => each.detail.includes("not known")),
		`whether the line was left is named as not known: ${JSON.stringify(sent.unreadable)}`,
	);
});

void test("a message tell-pm refuses stands in the news saying it did not reach the GM", async () => {
	const mac = factoryHome();

	mac.project("alpha");
	// The GM's Notice folder takes no writes, so tell-pm answers that the line was not left:
	// a definite no, told apart from the timeout above where no answer comes at all.
	const notices = join(mac.factory, "notices");

	mkdirSync(notices, { recursive: true });
	chmodSync(notices, 0o500);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	const sent = await callTool<Sent>(door, token, "factory_tell_gm", { message: "this one cannot be left" });

	chmodSync(notices, 0o700);
	const id = sent.id;

	assert.ok(id, `the kept message still bears its id: ${JSON.stringify(sent)}`);
	assert.equal(sent.sent, false, "tell-pm answered that the line was not left");
	assert.equal(existsSync(join(notices, "gm.md")), false, "no Notice was left");

	const event = news(mac).find((each) => each.text.includes(id));

	assert.ok(event, `the refused message still stands in the news: ${JSON.stringify(news(mac))}`);
	assert.ok(event.text.includes("did not reach the GM"), `the news line says it did not reach the GM: ${event.text}`);
	assert.ok(event.text.includes("this one cannot be left"), `the news line carries the message: ${event.text}`);
});
