/**
 * Questions reworded in the background and kept (fac-as77.230.3), and closing replies reworded
 * through the same caller (fac-as77.230.13): with PLAIN_WORDS on record, a
 * question and a round put with the real `factory ask` are kept reworded part by part, with the
 * seconds, the ending and the tokens; a hanging rewriter does not hold `factory ask` and ends
 * too slow in the kept file; everything the person and the agents see stays byte for byte what
 * off shows; off never starts the rewriter, and a missing rewriter package is said by
 * `factory settings`; the background handed over holds the Epic's Problem Statement and
 * Solution parts (at most 3,500 characters for the Epic) and the person's quoted words as
 * passages to keep; and absent, refusing, empty and slow each leave a kept file naming the
 * ending. The seam is the real factory command on a factoryHome, with the stand-in rewriter in
 * tests/fixtures/ answering as the real one does.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised } from './fixtures/factory-home.ts';
import type { Home } from './fixtures/factory-home.ts';

const root = join(import.meta.dirname, "..");

/** The stand-in rewriter standing on this Mac's PATH, under the name the real one carries. */
const installRewriter = (mac: Home): void => {
	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
};

/** A rewriter stand-in that records what it was given, then takes `seconds` to answer, prefixing each part as the stand-in does. */
const slowAnsweringRewriter = (seconds: number): string =>
	[
		"#!/usr/bin/env -S python3 -E -S",
		"import json, os, sys, time",
		"request = json.load(sys.stdin)",
		"stand = os.environ.get('STAND_INS', '')",
		"if stand:",
		"    with open(os.path.join(stand, 'plain-received.jsonl'), 'a', encoding='utf8') as received:",
		String.raw`        received.write(json.dumps({**request, 'pi': None, 'agent_dir': None}) + '\n')`,
		`time.sleep(${seconds})`,
		"parts = {name: f'Plain words: {text}' if text else text for name, text in (request.get('parts') or {}).items()}",
		"print(json.dumps({'parts': parts, 'reason': '', 'tokens': {'input': 17, 'output': 9}, 'model': 'the stand-in model'}))",
	].join("\n") + "\n";

/** A rewriter stand-in whose answer carries a lone surrogate in a part, as the real program passes one through from a model's reply. */
const surrogateRewriter = [
	"#!/usr/bin/env -S python3 -E -S",
	"import json, sys",
	"request = json.load(sys.stdin)",
	String.raw`sys.stdout.buffer.write(b'{"parts": {"question": "bad \ud83d here"}, "reason": "", "tokens": null, "model": "the stand-in model"}\n')`,
].join("\n") + "\n";

/** A rewriter stand-in whose answer is not valid UTF-8 at all. */
const invalidUtf8Rewriter = [
	"#!/usr/bin/env -S python3 -E -S",
	"import sys",
	String.raw`sys.stdout.buffer.write(b'\xff\xfe not an answer\n')`,
].join("\n") + "\n";

/** What the stand-in rewriter was given, one request per line it recorded, with the pi its PATH resolved and the agent folder it ran under. */
const received = (mac: Home): Array<{ parts: Record<string, string>; background: string; keep: Array<string>; pi: string | null; agent_dir: string | null }> => {
	const file = join(dirname(mac.home), "stand-ins", "plain-received.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => promised(line)) : [];
};

/** One project holding an Epic whose Spec names its problem and solution, and a Bead under it. */
const project = (mac: Home, epicDescription?: string) => {
	const folder = mac.project("app", {
		beads: [
			{
				id: "app-epic",
				title: "app epic",
				issue_type: "epic",
				description:
					epicDescription ??
					"## Problem Statement\n\nPROBLEM INSIDE WORDS trouble.\n\n## Solution\n\nSOLUTION INSIDE WORDS help.\n\n## Out of Scope\n\nOUTSIDE INSIDE WORDS never sent.",
			},
			{ id: "app-1", title: "first", parent: "app-epic", description: "CHILD BEAD DESCRIPTION words." },
			{ id: "app-2", title: "second", parent: "app-epic", description: "CHILD BEAD DESCRIPTION words." },
			{ id: "app-3", title: "third", parent: "app-epic", description: "CHILD BEAD DESCRIPTION words." },
			{ id: "app-4", title: "fourth", parent: "app-epic", description: "CHILD BEAD DESCRIPTION words." },
			{ id: "app-5", title: "fifth", parent: "app-epic", description: "CHILD BEAD DESCRIPTION words." },
		],
	});

	return folder;
};

/** Waits until `factory plain --of <bead>` shows a kept file with its ending, and reads it. */
const keptFor = async (mac: Home, cwd: string, bead: string): Promise<string> => {
	for (let waited = 0; waited < 15_000; waited += 50) {
		const shown = mac.run("factory", ["plain", "--of", bead], { cwd });

		if (shown.stdout.includes("Ending:")) {
			return shown.stdout;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	throw new Error(`nothing was kept for ${bead} within 15 seconds`);
};

/** The stand-in rewriter installed as a pi package, in the Managers' folder, on no PATH. */
const installRewriterAsPackage = (mac: Home): void => {
	putProgram(
		join(mac.factory, "pm-agent", "git", "github.com", "bradley-mankoff", "pi-plain-voice", "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
};

/** Every kept file in the plain folder, with what it records. */
const keptFiles = (mac: Home): Array<{ path: string; record: { bead?: string; kind?: string; question?: string; at?: string } }> => {
	const folder = join(mac.factory, "plain");

	if (!existsSync(folder)) {
		return [];
	}

	return readdirSync(folder)
		.filter((name) => name.endsWith(".json") && !name.endsWith(".request.json"))
		.map((name) => ({ path: join(folder, name), record: promised<{ bead?: string; kind?: string; question?: string; at?: string }>(readFileSync(join(folder, name), "utf8")) }));
};

/** The plain text `factory plain --of` prints, set aside from the Original section above it. */
const plainPart = (shown: string): string => shown.slice(shown.indexOf("Plain:\n") + "Plain:\n".length);

/** Sets a kept file's moment long past, as sixty days passing would. */
const ageKeptFile = (path: string): void => {
	writeFileSync(path, JSON.stringify({ ...promised<{ at: string }>(readFileSync(path, "utf8")), at: "2020-01-01T00:00:00+00:00" }));
};

/** Waits until a file is gone, within the milliseconds named. */
const untilGone = async (path: string, within = 10_000): Promise<boolean> => {
	for (let waited = 0; waited < within; waited += 50) {
		if (!existsSync(path)) {
			return true;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	return !existsSync(path);
};

/** Whether a process still runs. */
const processAlive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);

		return true;
	} catch {
		return false;
	}
};

/** Waits until a process is gone, within the milliseconds named. */
const untilDead = async (pid: number, within = 10_000): Promise<boolean> => {
	for (let waited = 0; waited < within; waited += 50) {
		if (!processAlive(pid)) {
			return true;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	return !processAlive(pid);
};

/** Runs one rewrite in the foreground, so the clearing of old files after it is kept has certainly run when this returns. */
const pruneNow = (mac: Home, folder: string, bead: string, question: string): void => {
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "prune-now.request.json");
	writeFileSync(request, JSON.stringify({ bead, kind: "decision", question, round: null, repo: folder, mode: "on" }));
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder });

	assert.equal(worked.status, 0, worked.stderr);
};

/** The latest Ask comment the Bead carries, as bd holds it. */
const askComment = (mac: Home, bead: string): string => {
	const comments = mac.beads("app").find((one) => one.id === bead)?.comments ?? [];
	const asks = comments.map((comment) => comment.text).filter((text) => text.startsWith("Ask: "));

	return asks.at(-1) ?? "";
};

/** A capture with the minute an Ask was asked set aside: the one thing two asks of the
 * same round on two Macs cannot share, so byte-for-byte comparisons hold it equal. */
const asideAskedMinute = (text: string): string => text
	.replaceAll(/Asked: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/g, "Asked: <the minute asked>")
	.replaceAll(/asked \d{4}-\d{2}-\d{2} \d{2}:\d{2}/g, "asked <the minute asked>")
	.replaceAll(/"asked": "[^"]*"/g, '"asked": "<the minute asked>"');

/** Stands an answer comment on a Bead in the stand-in store, as bd would hold it. */
const appendComment = (folder: string, bead: string, text: string): void => {
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; comments?: Array<{ text: string }> }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(beads.map((one) => one.id === bead ? { ...one, comments: [...(one.comments ?? []), { text, created_at: "2027-01-01T09:00:00Z" }] } : one)));
};

void test("with record, a question is kept reworded with its background, the words to keep, seconds, ending and tokens", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	// The quoted words are his recorded answer on this Bead, so they alone are handed over to keep.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive");
	const question = 'Should we call the folder Archive? You said "call it Archive" yesterday.';

	const asked = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);

	const kept = await keptFor(mac, folder, "app-1");
	assert.match(kept, /Ending: reworded/);
	assert.match(kept, /Setting: record/);
	assert.match(kept, /Tokens: input 17, output 9/);
	assert.match(kept, /Model: the stand-in's model/);
	assert.match(kept, /Background: read/);
	assert.match(kept, /Seconds: \d+(\.\d+)?/);
	assert.match(kept, /Original:\nShould we call the folder Archive\? You said "call it Archive" yesterday\./);
	assert.match(kept, /Plain:\nPlain words: Should we call the folder Archive\? You said "call it Archive" yesterday\./);

	const [given] = received(mac);
	assert.deepEqual(Object.keys(given?.parts ?? {}), ["question"]);
	assert.match(given?.background ?? "", /CHILD BEAD DESCRIPTION words\./);
	assert.match(given?.background ?? "", /## Problem Statement\n\nPROBLEM INSIDE WORDS trouble\./);
	assert.match(given?.background ?? "", /## Solution\n\nSOLUTION INSIDE WORDS help\./);
	assert.doesNotMatch(given?.background ?? "", /OUTSIDE INSIDE WORDS/);
	assert.deepEqual(given?.keep, ["call it Archive"]);
});

void test("with record, a round is kept reworded part by part, each part keeping its place", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const round = {
		heading: "Round 2",
		questions: [
			{ number: 4, title: "Folder name", text: "Which folder name?", recommended: "Call it Archive." },
			{ number: 5, title: "Colour", text: "", recommended: "Blue." },
		],
	};

	const asked = mac.run("factory", ["ask", "app-1", "grilling", "--round"], { cwd: folder, input: JSON.stringify(round) });
	assert.equal(asked.status, 0, asked.stderr);

	const kept = await keptFor(mac, folder, "app-1");
	assert.match(kept, /Ending: reworded/);

	const [given] = received(mac);
	assert.deepEqual(Object.keys(given?.parts ?? {}), ["heading", "q4_title", "q4_text", "q4_recommended", "q5_title", "q5_recommended"]);
	assert.match(kept, /Plain:\nPlain words: Round 2/);
	assert.match(kept, /\*\*Plain words: Folder name\*\*/);
	assert.match(kept, /Plain words: Which folder name\?/);
	assert.match(kept, /➡️ Plain words: Call it Archive\./);
	assert.match(kept, /\*\*Plain words: Colour\*\*/);
	assert.match(kept, /➡️ Plain words: Blue\./);
});

void test("with record and a rewriter that hangs, factory ask returns at once and the kept file ends too slow", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.stand("plain-hang", "");
	mac.profile("PLAIN_WORDS=record\n");

	const started = Date.now();

	// The limit is seven seconds, well past the five an ask may take: an ask that waited for
	// the rewrite would be cut off at seven and fail the bound below, and one that waited
	// less would leave its finished kept file standing when it returns, which the next
	// check catches. At a half-second limit either one passes, which proves nothing.
	const asked = mac.run("factory", ["ask", "app-1", "decision", "A slow question?"], {
		cwd: folder,
		env: { FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS: "7" },
	});

	const elapsed = Date.now() - started;
	assert.equal(asked.status, 0, asked.stderr);
	assert.ok(elapsed < 5000, `factory ask returned without waiting for the hanging rewriter (${elapsed}ms)`);
	assert.doesNotMatch(mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout, /Ending:/, "no finished kept file stands when the ask returns: the rewrite is still running in the background");

	const kept = await keptFor(mac, folder, "app-1");
	assert.match(kept, /Ending: too slow \(no answer within the [\d.]+ seconds left to it \(reading the background took [\d.]+ of the 7\)\)/);
	assert.match(kept, /Original:\nA slow question\?/);
});

/** The page's own asks data for a project: bead_asks in page/questions.py, built from the
 * Beads bd exports, exactly as the status page builds what it shows. */
const pageAsks = (mac: Home, folder: string): string => {
	const exported = spawnSync("bd", ["-C", folder, "export"], { cwd: folder, env: mac.env, encoding: "utf8" });
	assert.equal(exported.status, 0, exported.stderr);
	const script = `import json, sys; sys.path.insert(0, ${JSON.stringify(join(root, "bin"))}); from factory_core.page.questions import bead_asks; beads = [json.loads(line) for line in sys.stdin if line.strip()]; found, unread = bead_asks(sys.argv[1], beads); print(json.dumps({"asks": found, "unread": unread}))`;
	const shown = spawnSync("python3", ["-c", script, folder], { cwd: folder, env: mac.env, input: exported.stdout, encoding: "utf8" });
	assert.equal(shown.status, 0, shown.stderr);

	return shown.stdout;
};

void test("on record, the round's comment, factory asks in text and JSON and the page's data are byte for byte what off shows", async () => {
	// One real recorded round, not an invented one: the first round put on fac-as77.230, its
	// `Parts:` line copied as it stands into the fixture. It holds no person's name, private
	// path or employer's matter, so it may stand in this public repo.
	const round = promised(readFileSync(join(root, "tests", "fixtures", "recorded-round-fac-as77-230.json"), "utf8"));

	const scenario = async (record: boolean) => {
		const mac = factoryHome();
		const folder = project(mac);
		installRewriter(mac);

		if (record) {
			mac.profile("PLAIN_WORDS=record\n");
		}

		const asked = mac.run("factory", ["ask", "app-1", "grilling", "--round"], { cwd: folder, input: JSON.stringify(round) });
		assert.equal(asked.status, 0, asked.stderr);

		if (record) {
			await keptFor(mac, folder, "app-1");
		}

		return {
			comment: asideAskedMinute(askComment(mac, "app-1")),
			text: asideAskedMinute(mac.run("factory", ["asks", "--project", folder], { cwd: folder }).stdout),
			json: asideAskedMinute(mac.run("factory", ["asks", "--project", folder, "--json"], { cwd: folder }).stdout),
			page: asideAskedMinute(pageAsks(mac, folder)),
		};
	};

	assert.deepEqual(await scenario(true), await scenario(false), "record changed nothing the person or an agent sees, even once the version is kept");
});

void test("with off the rewriter is never started, and plain --mode prints the setting as JSON", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	assert.deepEqual(promised<{ setting: string }>(mac.run("factory", ["plain", "--mode"], { cwd: folder }).stdout), { setting: "off" });
	const asked = mac.run("factory", ["ask", "app-1", "decision", "A quiet question?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);

	// A background start lands after ask returns, so prove the quiet question was never sent
	// by what a later recorded question brings: exactly one request reaches the rewriter,
	// for the recorded question, and no request file is left standing for the quiet one.
	mac.profile("PLAIN_WORDS=record\n");
	const recorded = mac.run("factory", ["ask", "app-2", "decision", "A recorded question?"], { cwd: folder });
	assert.equal(recorded.status, 0, recorded.stderr);
	await keptFor(mac, folder, "app-2");
	assert.deepEqual(received(mac).map((one) => one.parts), [{ question: "A recorded question?" }], "off sent nothing to the rewriter");
	assert.deepEqual(readdirSync(join(mac.factory, "plain")).filter((name) => name.endsWith(".request.json")), []);
	assert.deepEqual(promised<{ setting: string }>(mac.run("factory", ["plain", "--mode"], { cwd: folder }).stdout), { setting: "record" });
});

void test("with the rewriter package missing, factory settings says so on on and on record, and not on off", () => {
	const mac = factoryHome();
	project(mac);

	for (const setting of ["record", "on"] as const) {
		mac.profile(`PLAIN_WORDS=${setting}\n`);
		const shown = mac.run("factory", ["settings", "PLAIN_WORDS"]);
		assert.equal(shown.status, 0, shown.stderr);
		assert.match(shown.stdout, /plain-voice-reword/);
		assert.match(shown.stdout, /not installed/);
	}

	mac.profile("PLAIN_WORDS=off\n");
	assert.doesNotMatch(mac.run("factory", ["settings", "PLAIN_WORDS"]).stdout, /not installed/);

	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	assert.doesNotMatch(mac.run("factory", ["settings", "PLAIN_WORDS"]).stdout, /not installed/, "an installed rewriter is not reported missing");
});

void test("absent, refusing and empty each leave a kept file naming the ending and the recorded question", async () => {
	for (const ending of ["absent", "refused", "empty"] as const) {
		const mac = factoryHome();
		const folder = project(mac);

		if (ending !== "absent") {
			installRewriter(mac);
		}

		if (ending === "refused") {
			mac.stand("plain-refuse", "");
		}

		if (ending === "empty") {
			mac.stand("plain-empty", "");
		}

		mac.profile("PLAIN_WORDS=record\n");

		const asked = mac.run("factory", ["ask", "app-1", "decision", "Does this stand?"], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
		const kept = await keptFor(mac, folder, "app-1");
		assert.match(kept, new RegExp(`Ending: ${ending}`), `${ending} is named in the kept file`);
		assert.match(kept, /Original:\nDoes this stand\?/, "the recorded question is kept beside the ending");
	}
});

void test("the background handed over holds the Epic's two Spec parts capped at 3,500 characters", async () => {
	const mac = factoryHome();
	const filler = "filler words. ".repeat(400);
	const folder = project(mac, `## Problem Statement\n\nPROBLEM MARKER.\n\n## Solution\n\n${filler}SOLUTION TAIL MARKER`);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Capped?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	const [given] = received(mac);
	const background = given?.background ?? "";
	assert.match(background, /PROBLEM MARKER\./);
	assert.match(background, /## Solution/);
	// The two parts share 3,500 characters between their texts; their headings are the labels on them.
	const epicPart = background.slice(background.indexOf("## Problem Statement"));
	const textsLength = epicPart.replace("## Problem Statement\n\n", "").replace("\n\n## Solution\n\n", "").length;
	assert.ok(textsLength <= 3500, `the Epic's two parts run to ${textsLength} characters, over the 3,500 they share`);
	assert.doesNotMatch(background, /SOLUTION TAIL MARKER/, "what runs past the cap is not handed over");
});

void test("kept files older than 60 days go, except one whose question still waits", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const first = mac.run("factory", ["ask", "app-1", "decision", "An old question?"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	await keptFor(mac, folder, "app-1");

	const plainFolder = join(mac.factory, "plain");

	const keptFile = (bead: string): string => {
		const file = readdirSync(plainFolder)
			.filter((name) => name.endsWith(".json") && !name.endsWith(".request.json"))
			.map((name) => join(plainFolder, name))
			.find((path) => promised<{ bead: string }>(readFileSync(path, "utf8")).bead === bead) ?? "";

		assert.notEqual(file, "", `a kept file stands for ${bead}`);

		return file;
	};

	const oldFile = keptFile("app-1");
	const record = promised<{ at: string }>(readFileSync(oldFile, "utf8"));
	writeFileSync(oldFile, JSON.stringify({ ...record, at: "2020-01-01T00:00:00+00:00" }));

	// A new question kept while app-1's still waits leaves the old file standing.
	const second = mac.run("factory", ["ask", "app-2", "decision", "A new question?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");
	assert.ok(existsSync(oldFile), "the old file whose question still waits stays");

	// Once app-1's question no longer waits, the next kept question takes the old file away.
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; labels?: Array<string> }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(beads.map((bead) => bead.id === "app-1" ? { ...bead, labels: (bead.labels ?? []).filter((label) => label !== "waiting-on-human") } : bead)));
	const third = mac.run("factory", ["ask", "app-3", "decision", "A newer question?"], { cwd: folder });
	assert.equal(third.status, 0, third.stderr);
	await keptFor(mac, folder, "app-3");
	// The worker writes the new kept file before it clears the old ones, so its clearing
	// may still be running when the new file first shows: wait for it to take the old file.
	assert.ok(await untilGone(oldFile), "the old file went once its question stopped waiting");
});

void test("a passage from his recorded answer, quoted over a line break, is handed over to keep, and a quoted word in none of his answers is not", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	// His answers stand on the Bead and on its Epic, spaced and broken differently from the quoting.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): first  line second   line please");
	appendComment(folder, "app-epic", "The Human's answer, 2027-01-01 08:30 (yes): from  the\nepic words");
	const question = 'He wrote: "first line\nsecond line" and "from the epic" and the "worktrees" of it. Was that his?';

	const asked = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	const [given] = received(mac);
	assert.deepEqual(given?.keep, ["first line\nsecond line", "from the epic"], "only passages standing in his recorded answers are kept; the insider word in quotes is reworded like any other");
});

void test("a full stop or comma inside the quotation marks does not make his quoted words somebody else's", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive and keep it blue");
	const question = 'You said "call it Archive.", and he said "keep it blue," yesterday. Was that his?';

	const asked = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	assert.deepEqual(received(mac).at(-1)?.keep, ["call it Archive.", "keep it blue,"], "both passages are his though the agent put a full stop or a comma inside the marks; each is handed over as quoted");
});

void test("a gate question still waiting keeps its file, and plain --of shows it", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	// The Bead carried a question before its build, still unanswered when the gate is
	// asked: the gate after it is still the latest question, and the one --of and the
	// sixty-day rule must find. Answering that earlier question must not answer the gate.
	const earlier = mac.run("factory", ["ask", "app-1", "decision", "Earlier question?"], { cwd: folder });
	assert.equal(earlier.status, 0, earlier.stderr);
	mac.profile("PLAIN_WORDS=record\n");

	const gated = mac.run("factory", ["ask", "app-1", "gate", "Judge this demo?"], { cwd: folder });
	assert.equal(gated.status, 0, gated.stderr);
	const kept = await keptFor(mac, folder, "app-1");
	assert.match(kept, /Ending: reworded/);
	assert.match(kept, /Original:\nJudge this demo\?/);

	const plainFolder = join(mac.factory, "plain");

	const gateFile = readdirSync(plainFolder)
		.filter((name) => name.endsWith(".json") && !name.endsWith(".request.json"))
		.map((name) => join(plainFolder, name))
		.find((path) => promised<{ bead: string }>(readFileSync(path, "utf8")).bead === "app-1") ?? "";

	assert.notEqual(gateFile, "", "a kept file stands for the gate question");
	writeFileSync(gateFile, JSON.stringify({ ...promised<{ at: string }>(readFileSync(gateFile, "utf8")), at: "2020-01-01T00:00:00+00:00" }));

	// A new question kept while the gate still waits leaves the gate's old file standing.
	const second = mac.run("factory", ["ask", "app-2", "decision", "A new question?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");
	assert.ok(existsSync(gateFile), "the old gate file whose question still waits stays");

	// The earlier question is answered now, after the gate was asked. That answer is not
	// the gate's: a gate is answered only in the form the Factory writes for it, so the
	// gate's file still stays at the next clearing.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:30 (yes): the earlier colour");
	pruneNow(mac, folder, "app-3", "Prune trigger?");
	assert.ok(existsSync(gateFile), "the earlier question's answer does not answer the gate");

	// The gate's own recorded answer ends its wait, wherever it stands; a stale
	// background request goes too.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 09:00 (yes): approved gate Run run-1");
	const staleRequest = join(plainFolder, "stale.request.json");
	writeFileSync(staleRequest, "{}\n");
	utimesSync(staleRequest, new Date("2020-01-01"), new Date("2020-01-01"));

	pruneNow(mac, folder, "app-3", "Last prune trigger?");
	assert.equal(existsSync(gateFile), false, "the gate file went once the gate itself was answered");
	assert.equal(existsSync(staleRequest), false, "the stale background request went by age");
});

void test("a background bd could not read is kept as unread, not as none", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	// Put on off so nothing runs yet; then run the background half by hand while bd cannot
	// be read, as a worker that starts after the Beads database broke would meet it.
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Unread background?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	writeFileSync(join(folder, ".beads", "broken"), "");
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: "Unread background?", round: null, repo: folder, mode: "record" }));
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder });
	assert.equal(worked.status, 0, worked.stderr);
	rmSync(join(folder, ".beads", "broken"));

	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.equal(kept.status, 0, kept.stderr);
	assert.match(kept.stdout, /Ending: reworded/);
	assert.match(kept.stdout, /Background: could not be read/);
});

void test("a slow label read in the prune costs a kept rewrite neither its rewording nor its reason, because old files are cleared after it is kept", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const first = mac.run("factory", ["ask", "app-1", "decision", "An old question?"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	await keptFor(mac, folder, "app-1");

	const plainFolder = join(mac.factory, "plain");

	const oldFile = readdirSync(plainFolder)
		.filter((name) => name.endsWith(".json") && !name.endsWith(".request.json"))
		.map((name) => join(plainFolder, name))
		.find((path) => promised<{ bead: string }>(readFileSync(path, "utf8")).bead === "app-1") ?? "";

	assert.notEqual(oldFile, "", "a kept file stands for the old question");
	writeFileSync(oldFile, JSON.stringify({ ...promised<{ at: string }>(readFileSync(oldFile, "utf8")), at: "2020-01-01T00:00:00+00:00" }));

	const second = mac.run("factory", ["ask", "app-2", "decision", "A newer question?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");

	// Every label read now takes five seconds, longer than the three-second limit below:
	// cleared first, that one read would use up the rewrite's whole time before it started.
	// Old files are cleared only after this rewrite is kept, under a fresh deadline of its
	// own, so the slow label read costs the rewrite neither its rewording nor a reason
	// blaming the rewriter: the kept file ends reworded, and the whole call stays within
	// the rewrite's seconds plus the prune's.
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ "label list": 5 }));
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-2", kind: "decision", question: "A newer question?", round: null, repo: folder, mode: "record" }));
	const started = Date.now();
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder, env: { FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS: "3" } });
	const elapsed = Date.now() - started;
	assert.equal(worked.status, 0, worked.stderr);
	assert.ok(elapsed < 10_000, `the call ended within the rewrite's and the prune's deadlines, not held by the slow read (${elapsed}ms)`);

	rmSync(join(folder, ".beads", "slow.json"));
	const kept = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder });
	assert.match(kept.stdout, /Ending: reworded/, "the slow label read cost the new question neither its rewording nor a wrong reason");
});

void test("where reading the background used up the time, the kept reason says so instead of blaming the rewriter", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	// Put on off so nothing runs yet; then run the background half by hand against the
	// written question, with every bd show taking five seconds and the rewrite's limit
	// half a second, so reading the background spends it before the rewriter can start.
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Slow background?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ show: 5 }));
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: "Slow background?", round: null, repo: folder, mode: "on" }));
	const started = Date.now();
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "0.5" } });
	const elapsed = Date.now() - started;
	assert.equal(worked.status, 0, worked.stderr);
	assert.ok(elapsed < 3000, `the call ended at its deadline, not at the slow show's five seconds (${elapsed}ms)`);

	rmSync(join(folder, ".beads", "slow.json"));
	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.equal(kept.status, 0, kept.stderr);
	assert.match(kept.stdout, /Ending: too slow \(reading the background took [\d.]+ seconds and used up the 0\.5, so the rewriter was never started\)/);
	assert.doesNotMatch(kept.stdout, /no answer within/, "the reason does not blame the rewriter for time the background read used");
	assert.deepEqual(received(mac), [], "the rewriter was never started");
});

void test("with a one-word Problem Statement and a Solution of 3,460 characters the whole Solution is handed over", async () => {
	const mac = factoryHome();
	const solution = "working. ".repeat(400).slice(0, 3460);
	assert.equal(solution.length, 3460);
	const folder = project(mac, `## Problem Statement\n\nBrief.\n\n## Solution\n\n${solution}`);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Shared budget?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	const [given] = received(mac);
	assert.match(given?.background ?? "", /## Problem Statement\n\nBrief\./);
	assert.ok((given?.background ?? "").includes(solution), "a short Problem Statement leaves its share of the 3,500 to the Solution, whole");
});

void test("the same words asked on two Beads leave a file each, and each outlives sixty days while its own question waits", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	const words = "Same words asked twice?";

	for (const bead of ["app-1", "app-2"]) {
		const asked = mac.run("factory", ["ask", bead, "decision", words], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
		await keptFor(mac, folder, bead);
	}

	assert.equal(received(mac).length, 2, "the same words are reworded again for the second Bead, sharing nothing with the first");

	const files = keptFiles(mac).filter((one) => one.record.question === words);
	assert.equal(files.length, 2, "a file stands for each Bead that asked the words");
	assert.deepEqual(files.map((one) => one.record.bead).sort((a, b) => String(a).localeCompare(String(b))), ["app-1", "app-2"]);

	for (const bead of ["app-1", "app-2"]) {
		const shown = mac.run("factory", ["plain", "--of", bead], { cwd: folder });
		assert.ok(shown.stdout.startsWith(`${bead} decision asked `), `${bead} is named as the Bead that was asked about`);
		assert.match(shown.stdout, /Ending: reworded/);
		assert.match(shown.stdout, /Plain:\nPlain words: Same words asked twice\?/, `${bead} finds its own file`);
	}

	for (const file of files) {
		ageKeptFile(file.path);
	}

	const removeWaiting = (bead: string): void => {
		const store = join(folder, ".beads", "stand-in.json");
		const beads = promised<Array<{ id: string; labels?: Array<string> }>>(readFileSync(store, "utf8"));
		writeFileSync(store, JSON.stringify(beads.map((one) => one.id === bead ? { ...one, labels: (one.labels ?? []).filter((label) => label !== "waiting-on-human") } : one)));
	};

	const fileFor = (bead: string): string => files.find((one) => one.record.bead === bead)?.path ?? "";

	// app-2 no longer waits; app-1 still does. Clearing old files takes app-2's aged
	// file away and leaves app-1's standing for its own waiting question.
	removeWaiting("app-2");
	pruneNow(mac, folder, "app-3", "Prune trigger?");
	assert.equal(existsSync(fileFor("app-2")), false, "app-2's file went once its own question stopped waiting");
	assert.ok(existsSync(fileFor("app-1")), "app-1's file stayed while its own question still waits");

	// Neither waits now: the next clearing takes app-1's file away too.
	removeWaiting("app-1");
	pruneNow(mac, folder, "app-3", "Last prune trigger?");
	assert.equal(existsSync(fileFor("app-1")), false, "app-1's file went once its question stopped waiting");
});

void test("a gate question waiting behind a later question keeps its file past sixty days", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const gated = mac.run("factory", ["ask", "app-1", "gate", "Judge the demo?"], { cwd: folder });
	assert.equal(gated.status, 0, gated.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Original:\nJudge the demo\?/);

	const gateFile = keptFiles(mac).find((one) => one.record.question === "Judge the demo?");
	assert.ok(gateFile, "a kept file stands for the gate question");
	ageKeptFile(gateFile.path);

	// A later question on the same Bead stands after the gate in its comments; the gate
	// still waits in Archon's queue behind it.
	const later = mac.run("factory", ["ask", "app-1", "decision", "A later question?"], { cwd: folder });
	assert.equal(later.status, 0, later.stderr);
	await keptFor(mac, folder, "app-1");

	const trigger = mac.run("factory", ["ask", "app-2", "decision", "A trigger question?"], { cwd: folder });
	assert.equal(trigger.status, 0, trigger.stderr);
	await keptFor(mac, folder, "app-2");
	pruneNow(mac, folder, "app-2", "Prune trigger?");
	assert.ok(existsSync(gateFile.path), "the gate's file stayed while the gate waits behind the later question");

	// The gate is answered after the later question, as answering it in Archon's queue
	// records it (`approved gate Run ...`, answers.py): that ends the gate's wait, and the
	// later question's own answer standing there does not answer the gate by itself.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 09:30 (yes): the later colour");
	pruneNow(mac, folder, "app-2", "Prune trigger between answers?");
	assert.ok(existsSync(gateFile.path), "the later question's own answer does not answer the gate");
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 10:00 (yes): approved gate Run run-1");

	const last = mac.run("factory", ["ask", "app-3", "decision", "A last trigger question?"], { cwd: folder });
	assert.equal(last.status, 0, last.stderr);
	await keptFor(mac, folder, "app-3");
	pruneNow(mac, folder, "app-3", "Last prune trigger?");
	assert.equal(existsSync(gateFile.path), false, "the gate's file went once the gate was answered behind the later question");
});

void test("a worker killed halfway leaves no request text behind after the next question is put", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.stand("plain-hang", "");
	mac.profile("PLAIN_WORDS=record\n");

	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "killed.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: "Killed halfway question?", round: null, repo: folder, mode: "record" }));

	// The worker starts, hands the question to the hanging rewriter, and is killed. It
	// needs its request file only to read it once, so it takes the file away as soon as it
	// has read it: killed halfway, no copy of the text is left for a finally to miss.
	const worker = spawn(join(root, "bin", "factory"), ["plain", "--worker", request], {
		cwd: folder,
		env: { ...mac.env, FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS: "30" },
	});

	for (let waited = 0; waited < 15_000 && received(mac).length === 0; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.equal(received(mac).length, 1, "the killed worker had handed its question over");
	worker.kill("SIGKILL");
	await new Promise((resolve) => { worker.once("exit", resolve); });

	assert.equal(existsSync(request), false, "the killed worker left no request file standing");

	// The next question is put at once, with the hang lifted: nothing of the killed
	// worker's text is left behind for it, or after it.
	rmSync(join(dirname(mac.home), "stand-ins", "plain-hang"));

	const asked = mac.run("factory", ["ask", "app-2", "decision", "Next question?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	assert.match(await keptFor(mac, folder, "app-2"), /Ending: reworded/);
	assert.ok(await untilGone(request), "no request file stands after the next question was put");

	const folder_text = readdirSync(plainFolder).map((name) => readFileSync(join(plainFolder, name), "utf8")).join("\n");
	assert.doesNotMatch(folder_text, /Killed halfway question\?/, "no copy of the killed worker's text is left behind");
});

void test("the rewriter is found in a package folder, not on PATH, and runs with pi and the Managers' login folder from a bare launchd PATH", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriterAsPackage(mac);
	assert.equal(existsSync(join(dirname(mac.home), "bin", "plain-voice-reword")), false, "the rewriter stands on no PATH folder");

	// pi stands only in a folder the person's login shell names, which a screen started by
	// launchd never sees on its bare PATH.
	const piBin = join(mac.home, "pi-bin");
	putProgram(join(piBin, "pi"), "#!/bin/sh\necho the pi stand-in\n");
	const bin = join(dirname(mac.home), "bin");
	const personPath = `${bin}:${piBin}:${dirname(process.execPath)}:/usr/bin:/bin`;
	const loginShell = join(mac.home, "login-shell");
	writeFileSync(loginShell, `#!/bin/sh\nexport PATH='${personPath}'\nfor last; do :; done\nexec /bin/sh -c "$last"\n`, { mode: 0o755 });

	// The question is written on off first; then the background half runs by hand from the
	// bare environment, as a caller started by launchd would start it.
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Package question?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: "Package question?", round: null, repo: folder, mode: "on" }));

	// Started as launchd starts a job: its bare PATH, no PI_CODING_AGENT_DIR (the pretend
	// Mac's environment carries none), the login shell naming the person's folders.
	const worked = mac.run("factory", ["plain", "--worker", request], {
		cwd: folder,
		env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", SHELL: loginShell },
	});

	assert.equal(worked.status, 0, worked.stderr);

	const given = received(mac).at(-1);
	assert.equal(given?.pi, join(piBin, "pi"), "the rewriter has pi on the PATH it was started with");
	assert.equal(given?.agent_dir, join(mac.factory, "pm-agent"), "the rewriter runs under the Managers' login folder");

	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(kept.stdout, /Ending: reworded/, "the package-folder rewriter was found and ran");
});

/** A rewriter stand-in that starts a child of its own and hangs, recording the stop signal it gets. */
const familyChild = [
	"import os, signal, sys, time",
	"stand, mode = sys.argv[1], sys.argv[2]",
	"def on_term(signum, frame):",
	"    with open(os.path.join(stand, 'plain-family-term-child'), 'a', encoding='utf8') as handle:",
	String.raw`        handle.write('term\n')`,
	"    if mode == 'exit': os._exit(0)",
	"signal.signal(signal.SIGTERM, on_term)",
	"while True: time.sleep(30)",
].join("\n");

const familyRewriter = [
	"#!/usr/bin/env -S python3 -E -S",
	"import json, os, signal, subprocess, sys, time",
	"request = json.load(sys.stdin)",
	"stand = os.environ.get('STAND_INS', '')",
	"mode = open(os.path.join(stand, 'plain-family-mode'), encoding='utf8').read().strip()",
	"def on_term(signum, frame):",
	"    with open(os.path.join(stand, 'plain-family-term-parent'), 'a', encoding='utf8') as handle:",
	String.raw`        handle.write('term\n')`,
	"    if mode == 'exit': os._exit(0)",
	"signal.signal(signal.SIGTERM, on_term)",
	`CHILD = ${JSON.stringify(familyChild)}`,
	"child = subprocess.Popen([sys.executable, '-c', CHILD, stand, mode], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)",
	"with open(os.path.join(stand, 'plain-family-pids.json.tmp'), 'w', encoding='utf8') as handle:",
	"    json.dump({'parent': os.getpid(), 'child': child.pid}, handle)",
	"os.replace(os.path.join(stand, 'plain-family-pids.json.tmp'), os.path.join(stand, 'plain-family-pids.json'))",
	"time.sleep(30)",
].join("\n") + "\n";

void test("a rewriter that starts a child and hangs is ended with a stop signal to its group first, and neither it nor its child runs afterwards, also where both ignore the signal", async () => {
	for (const variant of ["exit", "ignore"] as const) {
		const mac = factoryHome();
		const folder = project(mac);
		putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), familyRewriter);
		const standIns = join(dirname(mac.home), "stand-ins");
		writeFileSync(join(standIns, "plain-family-mode"), variant);
		mac.profile("PLAIN_WORDS=record\n");

		let parent = 0;
		let child = 0;

		try {
			const asked = mac.run("factory", ["ask", "app-1", "decision", "Hang with family?"], {
				cwd: folder,
				env: { FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS: "8" },
			});

			assert.equal(asked.status, 0, asked.stderr);

			const pidsFile = join(standIns, "plain-family-pids.json");

			for (let waited = 0; waited < 15_000 && !existsSync(pidsFile); waited += 50) {
				await new Promise((resolve) => { setTimeout(resolve, 50); });
			}

			assert.ok(existsSync(pidsFile), `the ${variant} rewriter started its child`);
			({ parent, child } = promised<{ parent: number; child: number }>(readFileSync(pidsFile, "utf8")));
			assert.ok(processAlive(parent) && processAlive(child), "both processes run while the rewriter hangs");

			const kept = await keptFor(mac, folder, "app-1");
			assert.match(kept, /Ending: too slow/, `the ${variant} rewriter ended at its limit`);

			assert.match(readFileSync(join(standIns, "plain-family-term-parent"), "utf8"), /term/, "the rewriter was asked to stop with a stop signal first");
			assert.match(readFileSync(join(standIns, "plain-family-term-child"), "utf8"), /term/, "its child was asked to stop with the same signal");
			assert.ok(await untilDead(parent), `the ${variant} rewriter is gone afterwards`);
			assert.ok(await untilDead(child), `the ${variant} rewriter's child is gone afterwards`);
		} finally {
			for (const pid of [parent, child]) {
				if (pid && processAlive(pid)) {
					process.kill(pid, "SIGKILL");
				}
			}
		}
	}
});

void test("where his recorded answers cannot be read, quoted passages are handed over whole rather than guessed at", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	const asked = mac.run("factory", ["ask", "app-1", "decision", 'You said "call it Archive" and the "worktrees" of it?'], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	writeFileSync(join(folder, ".beads", "broken"), "");
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: 'You said "call it Archive" and the "worktrees" of it?', round: null, repo: folder, mode: "record" }));
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder });
	assert.equal(worked.status, 0, worked.stderr);
	rmSync(join(folder, ".beads", "broken"));

	const [given] = received(mac);
	assert.deepEqual(given?.keep, ["call it Archive", "worktrees"], "answers that never arrived are not read as no answers");

	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(kept.stdout, /Background: could not be read/);
});

void test("the rewriter is found in a package folder a local path in settings.json names, relative to that pi folder", async () => {
	const mac = factoryHome();
	const folder = project(mac);

	// The package stands in a plain folder of the Mac's own, named from the Managers'
	// settings.json by a path relative to that folder, as pi records a local package.
	const pkg = join(mac.factory, "plain-voice-local");
	putProgram(
		join(pkg, "bin", "plain-voice-reword"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"),
	);
	mkdirSync(join(mac.factory, "pm-agent"), { recursive: true });
	writeFileSync(join(mac.factory, "pm-agent", "settings.json"), JSON.stringify({ packages: ["../plain-voice-local"] }));
	mac.profile("PLAIN_WORDS=record\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Local package question?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Ending: reworded/, "the locally installed rewriter was found and ran");

	assert.doesNotMatch(mac.run("factory", ["settings", "PLAIN_WORDS"]).stdout, /not installed/, "factory settings no longer reports the rewriter missing");
});

void test("where the Epic cannot be read, his answers on it are not read as none", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	appendComment(folder, "app-epic", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive");

	// Written on off first; then bd show of the Epic is made to refuse (the stand-in's
	// unreadable list), as a locked Beads database refuses it, and the worker runs by hand.
	const asked = mac.run("factory", ["ask", "app-1", "decision", 'You said "call it Archive" and the "worktrees" of it?'], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify({ beads, unreadable: ["app-epic"] }));

	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: 'You said "call it Archive" and the "worktrees" of it?', round: null, repo: folder, mode: "record" }));
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder });
	assert.equal(worked.status, 0, worked.stderr);

	const [given] = received(mac);
	assert.deepEqual(given?.keep, ["call it Archive", "worktrees"], "answers that never arrived are handed over whole, never read as no answers");

	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(kept.stdout, /Ending: reworded/);
	assert.match(kept.stdout, /Background: could not be read/);
});

void test("where reading the background took most of the time, the kept reason says how long the rewriter had", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.stand("plain-hang", "");

	// Written on off first; then every bd show takes two seconds and the hanging rewriter
	// runs by hand under the eight-second limit: the background reads take most of it.
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Mostly background?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ show: 2 }));
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-1", kind: "decision", question: "Mostly background?", round: null, repo: folder, mode: "on" }));
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder });
	assert.equal(worked.status, 0, worked.stderr);
	rmSync(join(folder, ".beads", "slow.json"));
	rmSync(join(dirname(mac.home), "stand-ins", "plain-hang"));

	const kept = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.equal(kept.status, 0, kept.stderr);
	assert.match(kept.stdout, /Ending: too slow \(no answer within the [\d.]+ seconds left to it \(reading the background took [\d.]+ of the 8\)\)/, "the reason says how long the background took and how long the rewriter had");
	assert.doesNotMatch(kept.stdout, /no answer within 8 seconds/, "the reason does not blame the rewriter for seconds it never had");
});

void test("a failed asking on a second Bead leaves the first Bead's version standing in its own file", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	const words = "Same words, second asking fails?";

	const first = mac.run("factory", ["ask", "app-1", "decision", words], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Ending: reworded/);

	// The model would now give nothing. The same words on a second Bead are reworded
	// again for that Bead and end empty there; the first Bead's file is untouched.
	mac.stand("plain-empty", "");
	const second = mac.run("factory", ["ask", "app-2", "decision", words], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");

	assert.equal(received(mac).length, 2, "each Bead's asking was sent; no version was reused from the other Bead");
	assert.equal(keptFiles(mac).filter((one) => one.record.question === words).length, 2, "a file stands for each Bead");

	const firstShown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(firstShown.stdout, /Ending: reworded/, "the good version stands for the first Bead");
	assert.match(firstShown.stdout, /Plain:\nPlain words: Same words, second asking fails\?/);
	const secondShown = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder });
	assert.match(secondShown.stdout, /Ending: empty/, "the second Bead's own file kept its own ending");
	assert.match(secondShown.stdout, /Plain:\nSame words, second asking fails\?/, "the second Bead shows its original, there being no rewording for it");
});

/** A rewriter stand-in that rewords a quoted passage unless it was handed over to keep. */
const quoteChangingRewriter = [
	"#!/usr/bin/env -S python3 -E -S",
	"import json, os, re, sys",
	"request = json.load(sys.stdin)",
	"stand = os.environ.get('STAND_INS', '')",
	"if stand:",
	"    with open(os.path.join(stand, 'plain-received.jsonl'), 'a', encoding='utf8') as received:",
	String.raw`        received.write(json.dumps({**request, 'pi': None, 'agent_dir': None}) + '\n')`,
	"keep = request.get('keep') or []",
	"parts = {}",
	"for name, text in (request.get('parts') or {}).items():",
	"    changed = text",
	"    for passage in re.findall(r'\"([^\"]+)\"', text):",
	"        if passage not in keep:",
	"            changed = changed.replace(passage, 'name it Storage')",
	"    parts[name] = changed",
	"print(json.dumps({'parts': parts, 'reason': '', 'tokens': {'input': 17, 'output': 9}, 'model': 'the stand-in model'}))",
].join("\n") + "\n";

void test("the same words on two Beads keep each Bead's own words, whichever asking comes later", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), quoteChangingRewriter);
	mac.profile("PLAIN_WORDS=record\n");
	// His recorded answers differ by Bead: "call it Archive" is his on app-1, and
	// "keep it blue" is his on app-2. One question quotes both.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive");
	appendComment(folder, "app-2", "The Human's answer, 2027-01-01 08:05 (yes): keep it blue");
	const question = 'You said "call it Archive" and "keep it blue". The same here?';

	const first = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Plain:\nYou said "call it Archive" and "name it Storage"\./, "on app-1 only his Archive words were kept");

	const second = mac.run("factory", ["ask", "app-2", "decision", question], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");

	assert.equal(received(mac).length, 2, "the words were sent again for app-2, judging his words there");
	assert.deepEqual(received(mac)[0]?.keep, ["call it Archive"], "app-1 handed over its own passage");
	assert.deepEqual(received(mac)[1]?.keep, ["keep it blue"], "app-2 handed over its own passage");
	assert.equal(keptFiles(mac).filter((one) => one.record.question === question).length, 2, "a file stands for each Bead");

	const firstShown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(firstShown.stdout, /Plain:\nYou said "call it Archive" and "name it Storage"\./, "app-2's later asking did not touch app-1's file");
	const secondShown = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder });
	assert.match(secondShown.stdout, /Plain:\nYou said "name it Storage" and "keep it blue"\./, "app-2's file keeps its own words whole");
});

void test("his words are protected when the same question is asked again after he answered it", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), quoteChangingRewriter);
	mac.profile("PLAIN_WORDS=record\n");
	const question = 'Shall we "call it Archive"?';

	const first = mac.run("factory", ["ask", "app-2", "decision", question], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	assert.match(await keptFor(mac, folder, "app-2"), /Plain:\nShall we "name it Storage"\?/, "before his answer the quote was reworded");

	// He answers, the waiting label comes off, and the same question is asked again.
	appendComment(folder, "app-2", "The Human's answer, 2027-01-01 09:00 (yes): call it Archive");
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; labels?: Array<string> }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(beads.map((one) => one.id === "app-2" ? { ...one, labels: (one.labels ?? []).filter((label) => label !== "waiting-on-human") } : one)));

	const second = mac.run("factory", ["ask", "app-2", "decision", question], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);

	// The kept file already shows an ending from the first asking, so wait for the second
	// worker to hand the question to the rewriter again.
	for (let waited = 0; waited < 10_000 && received(mac).length < 2; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.equal(received(mac).length, 2, "the question was sent again once the quote was his");
	assert.deepEqual(received(mac).at(-1)?.keep, ["call it Archive"], "second time round his passage is handed over to keep");

	let shown = "";

	for (let waited = 0; waited < 10_000; waited += 50) {
		shown = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder }).stdout;

		if (shown.includes('Plain:\nShall we "call it Archive"?')) {
			break;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.match(shown, /Plain:\nShall we "call it Archive"\?/, "his words stand now");
});

void test("the same words differing only in Markdown marks are reworded again for the second Bead", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");

	const first = mac.run("factory", ["ask", "app-1", "decision", "Ship the **new** page?"], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Plain:\nPlain words: Ship the \*\*new\*\* page\?/);

	const second = mac.run("factory", ["ask", "app-2", "decision", "Ship the new page?"], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);
	await keptFor(mac, folder, "app-2");

	assert.equal(received(mac).length, 2, "marks alone do not share a version between Beads: each asking is reworded");
	assert.equal(keptFiles(mac).filter((one) => one.record.question?.includes("Ship the")).length, 2, "a file stands for each Bead");

	const firstShown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.match(firstShown.stdout, /Plain:\nPlain words: Ship the \*\*new\*\* page\?/, "app-1's file holds its own rewording");
	const secondShown = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder });
	assert.match(secondShown.stdout, /Plain:\nPlain words: Ship the new page\?/, "app-2's file holds its own rewording");
});

void test("the same words asked on two Beads at once leave each Bead its own words whole", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	// Slow enough that the second asking starts while the first rewrite is still running.
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), quoteChangingRewriter.replace("keep = request.get('keep') or []", "import time\ntime.sleep(2)\nkeep = request.get('keep') or []"));
	mac.profile("PLAIN_WORDS=record\n");
	// The words are his on app-1 only, so nothing is handed over to keep on app-2.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive");
	const question = 'You said "call it Archive". The same here?';

	const first = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);

	for (let waited = 0; waited < 10_000 && received(mac).length < 1; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.equal(received(mac).length, 1, "the first rewrite is running");
	const second = mac.run("factory", ["ask", "app-2", "decision", question], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);

	assert.match(await keptFor(mac, folder, "app-1"), /Plain:\nYou said "call it Archive"\./, "his words stand where they are his");
	assert.match(await keptFor(mac, folder, "app-2"), /Plain:\nYou said "name it Storage"\./, "where they are not his, the quote is reworded");
	assert.equal(received(mac).length, 2, "each Bead's asking was reworded, at once");
	assert.equal(keptFiles(mac).filter((one) => one.record.question === question).length, 2, "a file stands for each Bead");
});

void test("a question put again while its first background rewrite still runs keeps the second asking's version, whichever ends last", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.stand("plain-wait-first-release", "");
	mac.profile("PLAIN_WORDS=record\n");
	const question = "Which version stands?";

	const first = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(first.status, 0, first.stderr);

	for (let waited = 0; waited < 10_000 && received(mac).length < 1; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.equal(received(mac).length, 1, "the first rewrite is still running");
	const second = mac.run("factory", ["ask", "app-1", "decision", "--replace", question], { cwd: folder });
	assert.equal(second.status, 0, second.stderr);

	let shown = "";

	for (let waited = 0; waited < 15_000; waited += 50) {
		shown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout;

		if (shown.includes("Second version:")) {
			break;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.match(shown, /Second version: Which version stands\?/, "the second asking's version is kept first");
	writeFileSync(join(dirname(mac.home), "stand-ins", "plain-release-first"), "");

	const firstDone = join(dirname(mac.home), "stand-ins", "plain-first-done");

	for (let waited = 0; waited < 15_000 && !existsSync(firstDone); waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.ok(existsSync(firstDone), "the first rewrite has ended");

	// Give the first worker its moment to keep its version over the second's, then look once.
	await new Promise((resolve) => { setTimeout(resolve, 1000); });
	shown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout;
	assert.match(shown, /Second version: Which version stands\?/, "the later asking's version still stands after the first rewrite ended");

	assert.doesNotMatch(shown, /First version:/, "the first asking did not overwrite the second");
	assert.equal(received(mac).length, 2, "each asking was reworded");
});

void test("his passage standing in two parts of a round comes back unchanged in both, also when the round is put again after he answered it", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), quoteChangingRewriter);
	mac.profile("PLAIN_WORDS=record\n");

	const round = {
		heading: "Folder round",
		questions: [
			{ number: 1, title: 'You said "call it Archive"', text: 'Which name stands, as you said "call it\nArchive" before?', recommended: "Archive." },
		],
	};

	const askRound = () => mac.run("factory", ["ask", "app-1", "grilling", "--round"], { cwd: folder, input: JSON.stringify(round) });

	const first = askRound();
	assert.equal(first.status, 0, first.stderr);
	const firstPlain = plainPart(await keptFor(mac, folder, "app-1"));
	assert.doesNotMatch(firstPlain, /call it/, "before his answer the quote was reworded in every part, at either spelling");
	assert.equal(firstPlain.split("name it Storage").length - 1, 2, "it was reworded in the title and in the text alike");

	// He answers, the waiting label comes off, and the same round is asked again.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 09:00 (yes): call it Archive");
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; labels?: Array<string> }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(beads.map((one) => one.id === "app-1" ? { ...one, labels: (one.labels ?? []).filter((label) => label !== "waiting-on-human") } : one)));

	const second = askRound();
	assert.equal(second.status, 0, second.stderr);

	for (let waited = 0; waited < 10_000 && received(mac).length < 2; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.equal(received(mac).length, 2, "the round was sent again once the quote was his");
	assert.deepEqual(received(mac).at(-1)?.keep, ["call it Archive", "call it\nArchive"], "each exact spelling is handed over, though the passage stands in two parts with different line ends");

	let shown = "";

	for (let waited = 0; waited < 10_000; waited += 50) {
		shown = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout;

		if (plainPart(shown).includes('as you said "call it\nArchive" before?')) {
			break;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	const secondPlain = plainPart(shown);
	assert.match(secondPlain, /\*\*You said "call it Archive"\*\*/, "his words stand in the title");
	assert.match(secondPlain, /as you said "call it\nArchive" before\?/, "and in the text, with the line break it carries there");
	assert.doesNotMatch(secondPlain, /name it Storage/, "neither part was reworded");
});

/** Runs `factory plain --reply` on one whole closing reply, as the sister package's drawing does. */
const replyThrough = (mac: Home, folder: string, text: string, pane?: string, more: Array<string> = [], env?: Record<string, string>) => mac.run("factory", ["plain", "--reply", ...(pane ? ["--pane", pane] : []), ...more], { cwd: folder, input: text, env });

/** The kept record of one closing reply, read whole from its file. */
const replyKept = (mac: Home): { pane?: string; ending?: string; reason?: string; mode?: string; model?: string | null; question?: string; plain_question?: string } | undefined => {
	const found = keptFiles(mac).find((one) => one.record.kind === "reply");

	return found ? promised(readFileSync(found.path, "utf8")) : undefined;
};

/** Every file in the plain folder, its path and contents, so a call can be judged by whether it wrote any. */
const keptSnapshot = (mac: Home): Array<{ path: string; contents: string }> => {
	const folder = join(mac.factory, "plain");

	if (!existsSync(folder)) {
		return [];
	}

	return readdirSync(folder)
		.filter((name) => name.endsWith(".json"))
		.sort()
		.map((name) => ({ path: join(folder, name), contents: readFileSync(join(folder, name), "utf8") }));
};

/** Waits until a closing reply's kept file stands with the ending named. */
const untilReplyKept = async (mac: Home, ending: string): Promise<NonNullable<ReturnType<typeof replyKept>>> => {
	for (let waited = 0; waited < 15_000; waited += 50) {
		const kept = replyKept(mac);

		if (kept?.ending === ending) {
			return kept;
		}

		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	throw new Error(`no kept reply ending ${ending} within 15 seconds`);
};

/** Runs `factory plain --reply` and resolves when it exits, naming when its answer was printed: the drawing reads the printed answer, so a rewriter slow to stop may hold the command after the answer without holding him. */
const replyThroughPrinted = (mac: Home, folder: string, text: string, pane: string) => new Promise<{ printedMs: number; status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
	const started = Date.now();
	let printedMs = 0, stdout = "", stderr = "";
	const child = spawn(join(root, "bin", "factory"), ["plain", "--reply", "--pane", pane], { cwd: folder, env: mac.env });
	child.stdout.on("data", (chunk: Buffer) => {
		stdout += chunk;

		if (!printedMs && stdout.includes("\n")) {
			printedMs = Date.now() - started;
		}
	});
	child.stderr.on("data", (chunk: Buffer) => { stderr += chunk; });
	child.on("error", reject);
	child.on("close", (status) => resolve({ printedMs, status, stdout, stderr }));
	child.stdin.end(text);
});

/** Sets one Bead's description in the stand-in store, as bd would hold it. */
const setBeadDescription = (folder: string, bead: string, description: string): void => {
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string; description?: string }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(beads.map((one) => one.id === bead ? { ...one, description } : one)));
};

/** One Ask as `factory asks --json` lists it on and off, for the fields plain words adds. */
type ShownAsk = {
	bead: string;
	kind: string;
	status: string;
	question: string;
	original?: string;
	round?: { heading: string; questions: Array<{ number: number; title: string; text: string; recommended: string }> };
	original_round?: { heading: string; questions: Array<{ number: number; title: string; text: string; recommended: string }> };
	not_reworded?: boolean;
};

/** `factory asks --project <folder> --json`, as a screen reads it. */
const asksJson = (mac: Home, folder: string): Array<ShownAsk> =>
	promised<Array<ShownAsk>>(mac.run("factory", ["asks", "--project", folder, "--json"], { cwd: folder }).stdout);

/** Runs one command timed, asserting it succeeded, and gives how many milliseconds it took. */
const timedRun = (run: () => { status: number | null; stderr: string }): number => {
	const started = Date.now();
	const done = run();
	assert.equal(done.status, 0, done.stderr);

	return Date.now() - started;
};

/** One Bead's Ask in that JSON list. */
const shownAsk = (mac: Home, folder: string, bead: string): ShownAsk => {
	const found = asksJson(mac, folder).find((one) => one.bead === bead);
	assert.ok(found, `${bead} is listed`);

	return found;
};

void test("on on, factory asks JSON gives the reworded question and round with the original beside them, and the text form and the Bead's comment are byte for byte what off shows", async () => {
	const round = {
		heading: "Round 2",
		questions: [
			{ number: 4, title: "Folder name", text: "Which folder name?", recommended: "Call it Archive." },
			{ number: 5, title: "Colour", text: "", recommended: "Blue." },
		],
	};

	const scenario = async (on: boolean) => {
		const mac = factoryHome();
		const folder = project(mac);
		installRewriter(mac);

		if (on) {
			mac.profile("PLAIN_WORDS=on\n");
		}

		const askedRound = mac.run("factory", ["ask", "app-1", "grilling", "--round"], { cwd: folder, input: JSON.stringify(round) });
		assert.equal(askedRound.status, 0, askedRound.stderr);
		const askedPlain = mac.run("factory", ["ask", "app-2", "decision", "Which folder name should stand?"], { cwd: folder });
		assert.equal(askedPlain.status, 0, askedPlain.stderr);

		return {
			commentRound: asideAskedMinute(askComment(mac, "app-1")),
			commentPlain: asideAskedMinute(askComment(mac, "app-2")),
			text: asideAskedMinute(mac.run("factory", ["asks", "--project", folder], { cwd: folder }).stdout),
			json: asksJson(mac, folder),
		};
	};

	const off = await scenario(false);
	const on = await scenario(true);

	assert.equal(on.commentRound, off.commentRound, "the round's Bead comment is byte for byte what off wrote");
	assert.equal(on.commentPlain, off.commentPlain, "the plain question's Bead comment is byte for byte what off wrote");
	assert.equal(on.text, off.text, "the text form agents read is byte for byte what off shows");

	const offRound = off.json.find((one) => one.bead === "app-1");
	const onRound = on.json.find((one) => one.bead === "app-1");
	assert.ok(offRound && onRound, "both listings carry the round");
	assert.equal(onRound.original, offRound.question, "the round's original field is the written readable question");
	assert.deepEqual(onRound.original_round, offRound.round, "the round's original_round is the written parts");
	assert.equal(onRound.question.startsWith("Plain words: Round 2"), true, "the round's question in JSON is his version");
	assert.deepEqual(onRound.round?.questions.map((one) => one.title), ["Plain words: Folder name", "Plain words: Colour"], "each card's title in JSON is his version, keeping its place");
	assert.deepEqual(onRound.round?.questions.map((one) => one.number), [4, 5], "the cards keep their numbers");
	assert.equal(onRound.not_reworded, undefined, "a reworded round carries no Not reworded mark");

	const offPlain = off.json.find((one) => one.bead === "app-2");
	const onPlain = on.json.find((one) => one.bead === "app-2");
	assert.ok(offPlain && onPlain, "both listings carry the plain question");
	assert.equal(onPlain.question, "Plain words: Which folder name should stand?", "the question in JSON is his version");
	assert.equal(onPlain.original, "Which folder name should stand?", "the original field is what was written");
	assert.equal(onPlain.original_round, undefined, "a plain question carries no original_round");
	assert.equal(offPlain.original, undefined, "off carries no original field");
	assert.equal(offPlain.question, "Which folder name should stand?", "off shows the question as written");
});

void test("on on, an absent, slow, refusing or empty rewriter ends with the original shown and marked Not reworded, and the question recorded", async () => {
	for (const ending of ["absent", "slow", "refused", "empty"] as const) {
		const mac = factoryHome();
		const folder = project(mac);

		if (ending !== "absent") {
			installRewriter(mac);
		}

		if (ending === "slow") {
			mac.stand("plain-hang", "");
		}

		if (ending === "refused") {
			mac.stand("plain-refuse", "");
		}

		if (ending === "empty") {
			mac.stand("plain-empty", "");
		}

		mac.profile("PLAIN_WORDS=on\n");

		const asked = mac.run("factory", ["ask", "app-1", "decision", "Does this stand?"], {
			cwd: folder,
			env: ending === "slow" ? { FACTORY_PLAIN_TIMEOUT_SECONDS: "3" } : {},
		});

		assert.equal(asked.status, 0, asked.stderr);

		const shown = shownAsk(mac, folder, "app-1");
		assert.equal(shown.question, "Does this stand?", `${ending} shows the original`);
		assert.equal(shown.original, "Does this stand?", `${ending} names the original beside it`);
		assert.equal(shown.not_reworded, true, `${ending} is marked Not reworded`);
		assert.match(askComment(mac, "app-1"), /Question: Does this stand\?/, `${ending} still records the question on the Bead`);
		assert.match(mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout, new RegExp(`Ending: ${ending === "slow" ? "too slow" : ending}`), `${ending} is kept with its ending`);
	}
});

void test("on on, a rewriter answer that cannot be decoded or saved ends unreadable with the original shown, and the question is still recorded", async () => {
	for (const [name, rewriter] of [["a lone surrogate in a part", surrogateRewriter], ["bytes that are not UTF-8", invalidUtf8Rewriter]] as const) {
		const mac = factoryHome();
		const folder = project(mac);
		putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), rewriter);
		mac.profile("PLAIN_WORDS=on\n");

		const asked = mac.run("factory", ["ask", "app-1", "decision", "Does this stand?"], { cwd: folder });
		assert.equal(asked.status, 0, `${name}: factory ask ends well, without a traceback: ${asked.stderr}`);
		assert.match(askComment(mac, "app-1"), /Question: Does this stand\?/, `${name}: the question is recorded on the Bead`);

		const shown = shownAsk(mac, folder, "app-1");
		assert.equal(shown.question, "Does this stand?", `${name}: the original is shown`);
		assert.equal(shown.original, "Does this stand?", `${name}: the original field names what was written`);
		assert.equal(shown.not_reworded, true, `${name}: and is marked Not reworded`);
		assert.match(mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout, /Ending: unreadable/, `${name}: the kept ending names it unreadable`);
	}
});

void test("on record, a rewriter answer that cannot be decoded or saved is kept unreadable in the background, and later readings start no second rewrite", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), surrogateRewriter);
	mac.profile("PLAIN_WORDS=record\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Does this stand?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);

	const kept = await keptFor(mac, folder, "app-1");
	assert.match(kept, /Ending: unreadable/, "the background rewrite keeps its unreadable ending instead of keeping nothing");

	mac.profile("PLAIN_WORDS=on\n");
	const shown = shownAsk(mac, folder, "app-1");
	assert.equal(shown.question, "Does this stand?");
	assert.equal(shown.not_reworded, true, "the kept unreadable ending stands as Not reworded, with no fresh rewrite started for it");
});

void test("a question still waiting when PLAIN_WORDS is turned on gets a version in the background, with no restart, and is reworded once however often it is read while the rewrite runs", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), slowAnsweringRewriter(4));

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Waiting before the switch?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	assert.deepEqual(received(mac), [], "off sent nothing");

	mac.profile("PLAIN_WORDS=on\n");

	// Reads landing inside the four-second rewrite: the original stands with no Not reworded
	// mark (it has not failed; it is being reworded), and no read starts another rewrite.
	const during = Date.now();

	while (Date.now() - during < 2500) {
		const shown = shownAsk(mac, folder, "app-1");
		assert.equal(shown.question, "Waiting before the switch?", "the original stands while its rewrite runs");
		assert.equal(shown.not_reworded, undefined, "a question still being reworded is not marked as failed");
		assert.ok(received(mac).length <= 1, `reads during the rewrite started no second rewrite (the rewriter saw ${received(mac).length})`);
		await new Promise((resolve) => { setTimeout(resolve, 200); });
	}

	let shown: ShownAsk | undefined;

	for (let waited = 0; waited < 15_000 && !shown?.question.startsWith("Plain words:"); waited += 100) {
		shown = shownAsk(mac, folder, "app-1");
		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	assert.equal(shown?.question, "Plain words: Waiting before the switch?", "the waiting question gets its version without a restart");
	assert.equal(shown?.original, "Waiting before the switch?");
	assert.equal(shown?.not_reworded, undefined);
	assert.equal(received(mac).length, 1, "the waiting question was reworded once, however often it was read");
});

void test("on on, no read shows a new question unreworded and marked while factory ask is still rewording it, and no read starts another rewrite", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), slowAnsweringRewriter(4));
	mac.profile("PLAIN_WORDS=on\n");

	const asking = spawn(join(root, "bin", "factory"), ["ask", "app-1", "decision", "Slow new question?"], { cwd: folder, env: mac.env });
	const exited = new Promise<number | null>((resolve) => { asking.on("close", (code) => { resolve(code); }); });

	const during = Date.now();

	while (Date.now() - during < 2500) {
		const found = asksJson(mac, folder).find((one) => one.bead === "app-1");
		assert.equal(found?.not_reworded, undefined, "no read during the rewrite presents the question as failed");
		assert.ok(found === undefined || found.question.startsWith("Plain words:"), "a read during the rewrite either cannot see the question yet or sees his version");
		assert.ok(received(mac).length <= 1, `reads during the rewrite started no second rewrite (the rewriter saw ${received(mac).length})`);
		await new Promise((resolve) => { setTimeout(resolve, 200); });
	}

	assert.equal(await exited, 0, "factory ask ends well once its version is kept");
	const shown = shownAsk(mac, folder, "app-1");
	assert.equal(shown.question, "Plain words: Slow new question?", "the question he first sees is his version");
	assert.equal(shown.original, "Slow new question?");
	assert.equal(received(mac).length, 1, "the new question was reworded once");
});

void test("on on, a rewriter answering inside the eight seconds is kept, not thrown away for the seconds it took", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	// Four and a half seconds: inside the limit below, past the limit minus the stopping grace.
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), slowAnsweringRewriter(4.5));
	mac.profile("PLAIN_WORDS=on\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Slow but inside?"], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "6" } });
	assert.equal(asked.status, 0, asked.stderr);

	const shown = shownAsk(mac, folder, "app-1");
	assert.equal(shown.question, "Plain words: Slow but inside?", "a rewrite answering inside the limit is shown");
	assert.equal(shown.not_reworded, undefined);
	assert.match(mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder }).stdout, /Ending: reworded/);
});

void test("on on, factory ask takes at most the limit longer than on off whatever is slow: the PATH, reading bd, the rewriter or clearing old files", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	// The off baseline, asked the same way, so this machine's own startup time is not counted against the limit.
	const baseline = timedRun(() => mac.run("factory", ["ask", "app-1", "decision", "Baseline question?"], { cwd: folder }));
	mac.profile("PLAIN_WORDS=on\n");

	// The allowance beside the limit is a second and a half for starting the command and ending a rewrite's process group.
	const withinLimitLonger = (elapsed: number, limitSeconds: number, why: string): void => {
		assert.ok(elapsed - baseline <= limitSeconds * 1000 + 1500, `${why}: on took ${elapsed}ms against off's ${baseline}ms, more than the ${limitSeconds} second limit longer`);
	};

	// Finding the PATH: the login shell the rewriter's PATH is adopted from sleeps past the limit.
	const slowShell = join(mac.home, "slow-shell");
	writeFileSync(slowShell, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
	withinLimitLonger(timedRun(() => mac.run("factory", ["ask", "app-2", "decision", "Slow PATH question?"], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "2", SHELL: slowShell } })), 2, "a slow PATH");

	// Reading bd: every bd show the background is read from takes five seconds.
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ show: 5 }));
	withinLimitLonger(timedRun(() => mac.run("factory", ["ask", "app-3", "decision", "Slow bd question?"], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "2" } })), 2, "a slow bd");
	rmSync(join(folder, ".beads", "slow.json"));

	// The rewriter itself hangs past the limit.
	mac.stand("plain-hang", "");
	withinLimitLonger(timedRun(() => mac.run("factory", ["ask", "app-4", "decision", "Slow rewriter question?"], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "3" } })), 3, "a slow rewriter");

	// Clearing old files: an old gate version stands in another project whose comments read takes five seconds,
	// so the clear after the rewrite is kept would wait on it past the rewrite's own seconds unless the same deadline bounds both.
	const oldFolder = mac.project("old", { beads: [
		{ id: "old-epic", title: "old epic", issue_type: "epic", parent: "old-root" },
		{ id: "old-1", title: "old gate", parent: "old-epic" },
	] });

	writeFileSync(join(oldFolder, ".beads", "slow.json"), JSON.stringify({ comments: 5 }));
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	writeFileSync(join(plainFolder, "old-1-oldgate.json"), JSON.stringify({
		bead: "old-1", kind: "gate", repo: oldFolder, at: "2020-01-01T00:00:00+00:00", mode: "on", seconds: 0.1,
		ending: "reworded", reason: "", tokens: null, model: null, background_read: true,
		original: { question: "Old gate?" }, plain: { question: "Plain words: Old gate?" },
		question: "Old gate?", plain_question: "Plain words: Old gate?", round: null, plain_round: null,
	}));
	withinLimitLonger(timedRun(() => mac.run("factory", ["ask", "app-5", "decision", "Slow clearing question?"], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "3" } })), 3, "a slow clearing of old files");
	rmSync(join(dirname(mac.home), "stand-ins", "plain-hang"));
});

void test("on on, the line bringing an agent his answer names the command that prints what he was shown", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("pm-app", { role: "pm", folder, state: "idle" });
	mac.profile("PLAIN_WORDS=on\n");

	const asked = mac.run("factory", ["ask", "app-1", "decision", "Shown question?"], { cwd: folder, env: { FACTORY_PM_AGENT: "pm-app" } });
	assert.equal(asked.status, 0, asked.stderr);

	const answered = mac.run("factory", ["answer", "app-1", "Ship it"], { cwd: folder });
	assert.ok(answered.status === 0 || answered.status === 3, answered.stderr);
	const notice = readFileSync(join(mac.factory, "notices", "pm-app.md"), "utf8");
	assert.match(notice, /The Human answered Ask app-1 in app: Ship it/, "the Notice brings his answer");
	assert.match(notice, /factory plain --of app-1/, "and names the command that prints what he was shown");
	const feed = readFileSync(join(mac.factory, "news.jsonl"), "utf8");
	assert.match(feed, /The Human answered Ask app-1 in app: Ship it/, "the answer is news as it always was");
	assert.doesNotMatch(feed, /factory plain --of/, "the news feed does not carry the shown-command sentence; only the line to the agent does");
});

void test("a closing reply reuses the kept question inside it in other bold type and spacing, sends only the rest, and keeps the reply with its model", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");

	const question = "Should we ship the new page?";
	const asked = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	assert.match(await keptFor(mac, folder, "app-1"), /Model: the stand-in's model/, "the model is kept with the question's version");

	mac.profile("PLAIN_WORDS=on\n");
	const reply = "Here is the choice.\n\nShould we **ship**   the new\npage?\n\nTell me yes or no.";
	const shown = replyThrough(mac, folder, reply, "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);
	const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
	assert.deepEqual(Object.keys(answered), ["setting", "text", "reason"]);
	assert.equal(answered.setting, "on");
	assert.equal(answered.reason, "");
	assert.match(answered.text ?? "", /Plain words: Here is the choice\./, "the rest before the question was reworded");
	assert.match(answered.text ?? "", /Plain words: Should we ship the new page\?/, "the kept version of the question stands in the reply");
	assert.match(answered.text ?? "", /Tell me yes or no\./);

	const given = received(mac).at(-1);
	assert.equal(received(mac).length, 2, "the question and the rest were sent, each once");
	assert.doesNotMatch(Object.values(given?.parts ?? {}).join("\n"), /Should we/, "the rewriter was given only the rest, not the question it already has a version for");
	assert.match(Object.values(given?.parts ?? {}).join("\n"), /Here is the choice\./);
	assert.match(Object.values(given?.parts ?? {}).join("\n"), /Tell me yes or no\./);
	assert.match(given?.background ?? "", /## Problem Statement\n\nPROBLEM INSIDE WORDS trouble\./, "an Epic agent's background is its Epic's Problem Statement");
	assert.match(given?.background ?? "", /## Solution\n\nSOLUTION INSIDE WORDS help\./, "and its Solution");
	assert.doesNotMatch(given?.background ?? "", /CHILD BEAD DESCRIPTION/, "not the Bead's description");

	const kept = replyKept(mac);
	assert.equal(kept?.ending, "reworded");
	assert.equal(kept?.model, "the stand-in's model", "the model the rewriter names is kept with the reply's version");
	assert.equal(kept?.question, reply);
	assert.equal(kept?.plain_question, answered.text);
});

void test("a Project Manager's closing reply is reworded with its project's root Bead description as background", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	setBeadDescription(folder, "app-root", "ROOT DESCRIPTION for the whole project.");
	mac.manager("pm-app", { role: "pm", folder });
	mac.profile("PLAIN_WORDS=on\n");

	const shown = replyThrough(mac, folder, 'The "folder token" trouble is fixed.', "pm-app");
	assert.equal(shown.status, 0, shown.stderr);
	const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
	assert.equal(answered.text, 'Plain words: The "folder token" trouble is fixed.');

	const [given] = received(mac);
	assert.match(given?.background ?? "", /ROOT DESCRIPTION for the whole project\./);
	assert.doesNotMatch(given?.background ?? "", /PROBLEM INSIDE WORDS/, "an agent with no Epic gets no Epic's Spec parts");
	assert.deepEqual(given?.keep, [], "an insider word an agent put in quotes is his in no recorded answer in the project, so it is not handed over to keep");
});

void test("on record a closing reply returns at once with nothing to draw while a slow rewriter runs, and its version is kept", async () => {
	const mac = factoryHome();
	const folder = project(mac);

	const slow = readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8")
		.replace('parts = request.get("parts") or {}', "import time\ntime.sleep(4)\nparts = request.get(\"parts\") or {}");

	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), slow);

	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");

	const started = Date.now();
	const shown = replyThrough(mac, folder, "A slow closing reply.", "em-app-app-epic");
	const elapsed = Date.now() - started;
	assert.equal(shown.status, 0, shown.stderr);
	assert.ok(elapsed < 3000, `the reply returned without waiting for the slow rewriter (${elapsed}ms)`);
	const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
	assert.deepEqual(answered, { setting: "record", text: null, reason: "" });

	const kept = await untilReplyKept(mac, "reworded");
	assert.equal(kept.mode, "record");
	assert.equal(kept.question, "A slow closing reply.");
	assert.equal(kept.plain_question, "Plain words: A slow closing reply.", "the version was kept when the background rewrite ended");
	assert.equal(kept.model, "the stand-in's model");
});

void test("on on, absent, slow, refusing and empty each give the original with its reason within eight seconds, at the real limit", async () => {
	const endings = { absent: "absent", slow: "too slow", refused: "refused", empty: "empty" } as const;
	const reasons = { absent: /could not be found or started/, slow: /took too long to answer/, refused: /would not reword this/, empty: /gave no version/ } as const;
	const keptReasons = { absent: /not installed on this Mac/, slow: /no answer within/, refused: /the stand-in refused/, empty: /the model gave nothing/ } as const;

	for (const ending of ["absent", "slow", "refused", "empty"] as const) {
		const mac = factoryHome();
		const folder = project(mac);

		if (ending !== "absent") {
			installRewriter(mac);
		}

		if (ending === "refused") {
			mac.stand("plain-refuse", "");
		}

		if (ending === "empty") {
			mac.stand("plain-empty", "");
		}

		if (ending === "slow") {
			mac.stand("plain-hang-deaf", "");
		}

		mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
		mac.profile("PLAIN_WORDS=on\n");
		const original = "A closing reply in insider words.";
		let status: number | null, stdout: string, stderr: string, elapsed: number;

		if (ending === "slow") {
			// No shortened limit here: the answer must be printed inside the real eight
			// seconds, before the rewriter that ignores the stop signal is ended afterwards.
			const printed = await replyThroughPrinted(mac, folder, original, "em-app-app-epic");
			({ status, stdout, stderr, printedMs: elapsed } = printed);
			const pidFile = join(dirname(mac.home), "stand-ins", "plain-hang-deaf.pid");
			assert.ok(existsSync(pidFile), "slow: the deaf rewriter recorded its process number");
			const pid = Number(readFileSync(pidFile, "utf8"));

			try {
				assert.ok(await untilDead(pid), "slow: the rewriter ignoring the stop signal was ended after the answer was printed");
			} finally {
				if (processAlive(pid)) {
					process.kill(pid, "SIGKILL");
				}
			}
		} else {
			const started = Date.now();
			const shown = replyThrough(mac, folder, original, "em-app-app-epic");
			elapsed = Date.now() - started;
			({ status, stdout, stderr } = shown);
		}

		assert.equal(status, 0, stderr);
		assert.ok(elapsed < 8000, `${ending}: the reply came back within eight seconds (${elapsed}ms)`);
		const answered = promised<{ setting: string; text: string | null; reason: string }>(stdout);
		assert.deepEqual(Object.keys(answered), ["setting", "text", "reason"]);
		assert.equal(answered.setting, "on");
		assert.equal(answered.text, original, `${ending}: the original is what is drawn`);
		assert.match(answered.reason, reasons[ending], `${ending}: the reason he reads says why in plain words`);
		assert.doesNotMatch(answered.reason, /\d/, `${ending}: the reason he reads carries no seconds or counts`);
		assert.equal(replyKept(mac)?.ending, endings[ending], `${ending}: the kept file names the ending`);
		assert.match(replyKept(mac)?.reason ?? "", keptReasons[ending], `${ending}: the kept file keeps the detailed reason for the study`);
	}
});

void test("every reason a closing reply gives reads well after both pane lines, and none says the text is shown as written", async () => {
	const cases = [
		{ ending: "absent", setup: (_mac: Home, _folder: string) => {}, env: undefined, reason: "The plain-words tool could not be found or started on this Mac." },
		{ ending: "slow", setup: (mac: Home) => { installRewriter(mac); mac.stand("plain-hang", ""); }, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "1" }, reason: "The plain-words tool took too long to answer." },
		{ ending: "refused", setup: (mac: Home) => { installRewriter(mac); mac.stand("plain-refuse", ""); }, env: undefined, reason: "The plain-words tool would not reword this." },
		{ ending: "empty", setup: (mac: Home) => { installRewriter(mac); mac.stand("plain-empty", ""); }, env: undefined, reason: "The plain-words tool gave no version." },
		{ ending: "unreadable", setup: (mac: Home) => { installRewriter(mac); mac.stand("plain-unreadable", ""); }, env: undefined, reason: "The plain-words tool gave an answer that could not be read." },
	] as const;

	for (const one of cases) {
		const mac = factoryHome();
		const folder = project(mac);
		one.setup(mac, folder);
		mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
		mac.profile("PLAIN_WORDS=on\n");
		const original = "A closing reply in insider words.";
		const shown = replyThrough(mac, folder, original, "em-app-app-epic", [], one.env);
		assert.equal(shown.status, 0, shown.stderr);
		const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
		assert.equal(answered.text, original, `${one.ending}: the original is drawn`);
		assert.equal(answered.reason, one.reason, `${one.ending}: the reason is the one plain sentence for this ending`);

		for (const line of [`Not reworded: ${answered.reason}`, `Partly reworded: ${answered.reason}`]) {
			assert.doesNotMatch(line, /shown as written/, `${one.ending}: neither pane line says the text is shown as written`);
			assert.match(line, /^(Not|Partly) reworded: [A-Z][^.!?]*\.$/, `${one.ending}: the line reads as one plain sentence after its prefix`);
		}
	}

	// The one reason no ending gives: a --kept reply holding a kept question beside other
	// words, with no kept file of its own, whose rest was never sent on that drawing.
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");
	mac.profile("PLAIN_WORDS=on\n");
	const sent = received(mac).length;
	const shown = replyThrough(mac, folder, "Here is the choice.\n\nShould we ship the new page?\n\nTell me yes or no.", "em-app-app-epic", ["--kept"]);
	assert.equal(shown.status, 0, shown.stderr);
	const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
	assert.equal(answered.text, "Here is the choice.\n\nPlain words: Should we ship the new page?\n\nTell me yes or no.", "kept mix: the kept question stands in its version and the rest as written");
	assert.equal(answered.reason, "The rest of this reply was not put into plain words.", "kept mix: the reason is its own one plain sentence");
	assert.equal(received(mac).length, sent, "kept mix: --kept never called the rewriter");

	for (const line of [`Not reworded: ${answered.reason}`, `Partly reworded: ${answered.reason}`]) {
		assert.doesNotMatch(line, /shown as written/, "kept mix: neither pane line says the text is shown as written");
		assert.match(line, /^(Not|Partly) reworded: [A-Z][^.!?]*\.$/, "kept mix: the line reads as one plain sentence after its prefix");
	}
});

void test("on off a closing reply draws nothing and the rewriter is never started", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });

	const shown = replyThrough(mac, folder, "A quiet closing reply.", "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), { setting: "off", text: null, reason: "" });
	assert.deepEqual(received(mac), [], "off sent nothing to the rewriter");
	assert.equal(replyKept(mac), undefined, "nothing was kept");
});

void test("plain --mode prints on, record and off as JSON and starts nothing", () => {
	const mac = factoryHome();
	project(mac);
	installRewriter(mac);

	for (const setting of ["on", "record", "off"] as const) {
		mac.profile(`PLAIN_WORDS=${setting}\n`);
		const shown = mac.run("factory", ["plain", "--mode"]);
		assert.equal(shown.status, 0, shown.stderr);
		assert.deepEqual(promised(shown.stdout), { setting });
	}

	assert.deepEqual(received(mac), [], "--mode started nothing");
});

void test("an empty reply and a wrong argument end at 2 with nothing printed, on on and on off", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	for (const input of ["", "  \n\n"]) {
		const shown = replyThrough(mac, folder, input, "em-app-app-epic");
		assert.equal(shown.status, 2, "an empty reply ends at 2");
		assert.equal(shown.stdout, "", "nothing printed");
		assert.equal(shown.stderr, "", "nothing printed");
	}

	for (const args of [["plain", "--reply", "--pane"], ["plain", "--reply", "--bogus"]]) {
		const shown = mac.run("factory", args, { cwd: folder, input: "Some words." });
		assert.equal(shown.status, 2, `${args.join(" ")} ends at 2`);
		assert.equal(shown.stdout, "", "nothing printed");
		assert.equal(shown.stderr, "", "nothing printed");
	}

	mac.profile("PLAIN_WORDS=off\n");
	const off = replyThrough(mac, folder, "", "em-app-app-epic");
	assert.equal(off.status, 2, "an empty reply ends at 2 on off too");
	assert.equal(off.stdout, "");
	assert.deepEqual(received(mac), [], "the rewriter was never started");
});

void test("--kept answers from kept versions only, never calls the rewriter, and draws nothing on record and off", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	const reply = "Here is the choice.\n\nShould we ship the new page?";

	const drawn = promised<{ text: string }>(
		replyThrough(mac, folder, reply, "em-app-app-epic").stdout,
	);

	assert.equal(received(mac).length, 2);

	const again = replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]);
	assert.equal(again.status, 0, again.stderr);
	assert.deepEqual(promised(again.stdout), { setting: "on", text: drawn.text, reason: "" }, "the kept reply comes back as it was kept");

	const fresh = replyThrough(mac, folder, "Words never sent anywhere.", "em-app-app-epic", ["--kept"]);
	assert.deepEqual(promised(fresh.stdout), { setting: "on", text: "Words never sent anywhere.", reason: "" }, "a reply with no kept version comes back as the original with an empty reason");
	assert.equal(received(mac).length, 2, "--kept never called the rewriter");

	mac.profile("PLAIN_WORDS=record\n");
	assert.deepEqual(promised(replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]).stdout), { setting: "record", text: null, reason: "" });
	mac.profile("PLAIN_WORDS=off\n");
	assert.deepEqual(promised(replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]).stdout), { setting: "off", text: null, reason: "" });
	assert.equal(received(mac).length, 2, "still nothing was sent");
});

void test("with --kept, a partly reworded reply whose rewrite failed gives the same text and reason as its first drawing, and sends and writes nothing", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	mac.stand("plain-refuse", "");
	const reply = "Here is the choice.\n\nShould we ship the new page?\n\nTell me yes or no.";
	const first = replyThrough(mac, folder, reply, "em-app-app-epic");
	assert.equal(first.status, 0, first.stderr);
	const drawn = promised<{ setting: string; text: string | null; reason: string }>(first.stdout);
	assert.equal(drawn.text, "Here is the choice.\n\nPlain words: Should we ship the new page?\n\nTell me yes or no.", "the first drawing stands the kept question in its version beside the rest as written");
	assert.equal(drawn.reason, "The plain-words tool would not reword this.", "the first drawing gives the refusing ending's sentence");
	assert.equal(replyKept(mac)?.ending, "refused", "the reply's kept file says its rewrite failed");

	const sent = received(mac).length;
	const files = keptSnapshot(mac);
	const again = replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]);
	assert.equal(again.status, 0, again.stderr);
	assert.deepEqual(promised(again.stdout), drawn, "--kept gives the same text and the same reason as the first drawing");
	assert.equal(received(mac).length, sent, "--kept never started the rewriter");
	assert.deepEqual(keptSnapshot(mac), files, "--kept wrote no file");
});

void test("with --kept, a partly reworded reply with no kept file of its own says the rest was not put into plain words, and sends and writes nothing", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	const reply = "Here is the choice.\n\nShould we ship the new page?\n\nTell me yes or no.";
	assert.equal(replyKept(mac), undefined, "no kept file stands for this reply: it was never drawn whole");
	const sent = received(mac).length;
	const files = keptSnapshot(mac);
	const shown = replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]);
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), {
		setting: "on",
		text: "Here is the choice.\n\nPlain words: Should we ship the new page?\n\nTell me yes or no.",
		reason: "The rest of this reply was not put into plain words.",
	}, "the mix reads well after Partly reworded: and says the rest was not put into plain words");
	assert.equal(received(mac).length, sent, "--kept never started the rewriter");
	assert.deepEqual(keptSnapshot(mac), files, "--kept wrote no file");
});

void test("with --kept, a reply made only of a kept question gives its kept version with an empty reason, and sends and writes nothing", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	const sent = received(mac).length;
	const files = keptSnapshot(mac);
	const shown = replyThrough(mac, folder, "Should we ship the new page?", "em-app-app-epic", ["--kept"]);
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), { setting: "on", text: "Plain words: Should we ship the new page?", reason: "" }, "wholly in his version: the kept version and an empty reason");
	assert.equal(received(mac).length, sent, "--kept never started the rewriter");
	assert.deepEqual(keptSnapshot(mac), files, "--kept wrote no file");
});

void test("with --kept, a reply with nothing in his version gives an empty reason even where its kept file says its rewrite failed, and sends and writes nothing", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=on\n");
	mac.stand("plain-refuse", "");
	const reply = "A closing reply in insider words.";
	const first = replyThrough(mac, folder, reply, "em-app-app-epic");
	assert.equal(first.status, 0, first.stderr);
	assert.equal(promised<{ text: string; reason: string }>(first.stdout).reason, "The plain-words tool would not reword this.", "the first drawing gives the refusing ending's sentence");
	assert.equal(replyKept(mac)?.ending, "refused", "the reply's kept file says its rewrite failed");

	const sent = received(mac).length;
	const files = keptSnapshot(mac);
	const shown = replyThrough(mac, folder, reply, "em-app-app-epic", ["--kept"]);
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), { setting: "on", text: reply, reason: "" }, "nothing in his version: the original and an empty reason, the failed kept file notwithstanding");
	assert.equal(received(mac).length, sent, "--kept never started the rewriter");
	assert.deepEqual(keptSnapshot(mac), files, "--kept wrote no file");
});

void test("without a pane name a closing reply is reworded with no background, as one of his own sessions", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	const shown = replyThrough(mac, folder, "My own closing words.");
	assert.equal(shown.status, 0, shown.stderr);
	assert.equal(promised<{ text: string }>(shown.stdout).text, "Plain words: My own closing words.");
	assert.equal(received(mac)[0]?.background, "", "no background was added");
});

void test("without a pane name, a reply from his own session hands over its code span, code block and file path to keep, with an empty background", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	const reply = "Run `make check` and open bin/factory_core/plain.py today.\n\n```\npython3 bin/factory_core/plain.py --mode\n```\n\nTell me when they finish.";
	const shown = replyThrough(mac, folder, reply);
	assert.equal(shown.status, 0, shown.stderr);
	const answered = promised<{ setting: string; text: string | null; reason: string }>(shown.stdout);
	assert.equal(answered.setting, "on");
	assert.match(answered.text ?? "", /Plain words: Run `make check`/, "his own session's reply was reworded");

	const [given] = received(mac);
	assert.equal(given?.background, "", "no background was added for his own session");
	assert.deepEqual(given?.keep, ["make check", "bin/factory_core/plain.py", "python3 bin/factory_core/plain.py --mode"], "the code span, the file path outside code and the code block are each handed over to keep, in the order they stand");
});

void test("without a pane name, each path form hands over its whole path and nothing else, and ordinary words hand over nothing", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");
	// The session's folder holds tests and docs, as this repo and most others do, and one
	// standing file with no ending: a single word is still never a path, and a slashed
	// name joins the kept paths only where it stands there.
	mkdirSync(join(folder, "tests"), { recursive: true });
	mkdirSync(join(folder, "docs"), { recursive: true });
	mkdirSync(join(folder, "bin"), { recursive: true });
	writeFileSync(join(folder, "bin", "factory"), "");

	const cases: Array<[string, Array<string>]> = [
		["The fix is in src/a.py:main today.", ["src/a.py"]],
		["src/a.py::test_x passes today.", ["src/a.py"]],
		["src/a.py#L12 is the line.", ["src/a.py"]],
		["src/a.py:12-14 covers it.", ["src/a.py"]],
		["|src/a.py|x| shows it.", ["src/a.py"]],
		["src/a.py->src/b.py moved it.", ["src/a.py", "src/b.py"]],
		["src/(group)/page.tsx renders it.", ["src/(group)/page.tsx"]],
		["See [docs/plan.md](docs/plan.md) today.", ["docs/plan.md"]],
		["Tests pass. Docs are updated.", []],
		["Choose and/or today.", []],
		["The read/write/execute bits are set.", []],
		["It costs $5/month now.", []],
		["Use e.g. this one.", []],
		["Open node_modules/@scope/pkg/index.js today.", ["node_modules/@scope/pkg/index.js"]],
		["Open src/app/[id]/page.tsx today.", ["src/app/[id]/page.tsx"]],
		["Open ~/.local/share/x@1.2/bin/a today.", ["~/.local/share/x@1.2/bin/a"]],
		["Open src/café/x.py today.", ["src/café/x.py"]],
		["Open $HOME/foo/bar today.", ["$HOME/foo/bar"]],
		["See README.md and settings.json today.", ["README.md", "settings.json"]],
		["See main.c and foo.h today.", ["main.c", "foo.h"]],
		["See [the plan](docs/plan.md) today.", ["docs/plan.md"]],
		["See src/a.py,src/b.py today.", ["src/a.py", "src/b.py"]],
		["See src/a.py—then today.", ["src/a.py"]],
		["See src/a.py’s owner today.", ["src/a.py"]],
		["Choose yes/no, 24/7, 12/31/2026 and TCP/IP today.", []],
		["Run bin/factory today.", ["bin/factory"]],
		["Run bin/newthing today.", []],
	];

	for (const [reply, keep] of cases) {
		const shown = replyThrough(mac, folder, reply);
		assert.equal(shown.status, 0, shown.stderr);
		const given = received(mac).at(-1);
		assert.equal(given?.background, "", "no background was added for his own session");
		assert.deepEqual(given?.keep, keep, `${reply}: hands over exactly these passages to keep`);
	}
});

void test("without a pane name, code spans and blocks in the forms agents write are handed over to keep", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	const reply = [
		"Use ```npm run x``` now.",
		"",
		"````",
		"```sh",
		"ls a",
		"```",
		"make y",
		"````",
		"",
		"```",
		"```",
		"",
		"Some prose between blocks.",
		"",
		"```",
		"second block",
		"```",
		"",
		"- The gate landed.",
		"",
		"    It now fails closed on a stale lease.",
		"",
		"Run `make a` after.",
		"",
		"```",
		"unclosed command",
	].join("\n");

	const shown = replyThrough(mac, folder, reply);
	assert.equal(shown.status, 0, shown.stderr);

	const [given] = received(mac);
	assert.deepEqual(given?.keep, ["npm run x", "```sh\nls a\n```\nmake y", "second block", "make a", "unclosed command"], "a one-line triple-backtick span, a four-backtick block holding a three-backtick block, the block after an empty block and prose, an ordinary span and a fence never closed read to the end are each handed over; the prose between blocks and a list item's indented second paragraph are not code");
});

void test("a closing reply does not reuse a question kept for another Epic's Bead", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	const store = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<{ id: string }>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify([...beads, { id: "app-other", title: "other epic", issue_type: "epic", description: "## Problem Statement\n\nOTHER PROBLEM.\n\n## Solution\n\nOTHER SOLUTION." }]));
	mac.manager("em-app-app-other", { role: "em", folder, epic: "app-other" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	const shown = replyThrough(mac, folder, "Before.\n\nShould we ship the new page?\n\nAfter.", "em-app-app-other");
	assert.equal(shown.status, 0, shown.stderr);
	assert.match(Object.values(received(mac).at(-1)?.parts ?? {}).join("\n"), /Should we ship the new page\?/, "the question was sent again: its kept version is another Epic's");
});

void test("a closing reply hands the rewriter his quoted words recorded on a Bead of the agent's Epic, and no other quote", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=on\n");
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): call it Archive");

	const shown = replyThrough(mac, folder, 'You said "call it Archive" yesterday, not the insider "folder token" words.', "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(received(mac)[0]?.keep, ["call it Archive"], "his words standing in his answer on a Bead of this Epic are handed over to keep; an agent's own quote is not");
});

void test("a closing reply that is only a kept question comes back in its kept version and the rewriter is not called again", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	mac.profile("PLAIN_WORDS=on\n");
	const shown = replyThrough(mac, folder, "Should we **ship** the new page?", "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), { setting: "on", text: "Plain words: Should we ship the new page?", reason: "" });
	assert.equal(received(mac).length, 1, "only the asking was sent to the rewriter");
});

void test("a kept question standing as whole blocks in other marks comes back in its kept version, and a block holding it beside other words is sent whole", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");
	mac.profile("PLAIN_WORDS=on\n");

	for (const reply of ["**Should we ship the new page?**", "## Should we ship the new page?", "> Should we ship the new page?", "**Should we** ship the new page?", "Should we ship **the new page?**", "**Should we ship the new page**?"]) {
		const shown = replyThrough(mac, folder, reply, "em-app-app-epic");
		assert.equal(shown.status, 0, shown.stderr);
		assert.deepEqual(promised(shown.stdout), { setting: "on", text: "Plain words: Should we ship the new page?", reason: "" }, `${reply}: the block is the kept question however its marks stand, so its kept version stands and the marks go with the block`);
	}

	assert.equal(received(mac).length, 1, "only the asking was sent: a whole block that is the kept question is never sent again, in whatever marks");

	for (const reply of ["1. Should we ship the new page?", "**Question: Should we ship the new page?**", "**Should we ship the new page? I need it today.**", "Here is the choice.\nShould we ship the new page?"]) {
		const shown = replyThrough(mac, folder, reply, "em-app-app-epic");
		assert.equal(shown.status, 0, shown.stderr);
		assert.deepEqual(promised(shown.stdout), { setting: "on", text: `Plain words: ${reply}`, reason: "" }, `${reply}: a block holding the question beside other words is reworded like the rest`);
		assert.deepEqual(received(mac).at(-1)?.parts, { part1: reply }, `${reply}: the rewriter was given the whole block, nothing taken out of it and nothing added`);
	}

	assert.equal(received(mac).length, 5, "the asking and the four whole blocks holding the question beside other words were sent, each once");

	const surrounded = replyThrough(mac, folder, "Here is the choice.\n\n**Should we ship the new page?**\n\nTell me.", "em-app-app-epic");
	assert.equal(surrounded.status, 0, surrounded.stderr);
	const answered = promised<{ text: string }>(surrounded.stdout);
	assert.match(answered.text ?? "", /Plain words: Here is the choice\./);
	assert.match(answered.text ?? "", /Plain words: Should we ship the new page\?/);
	assert.match(answered.text ?? "", /Plain words: Tell me\./);
	assert.equal(received(mac).length, 6, "the asking, the four whole blocks beside other words, and the surrounded rest were sent: the whole-block replies sent nothing");
	assert.doesNotMatch(Object.values(received(mac).at(-1)?.parts ?? {}).join("\n"), /Should we/, "the rest was sent without the kept question");
	assert.doesNotMatch(Object.values(received(mac).at(-1)?.parts ?? {}).join("\n"), /\*\*/, "no bare bold marks were sent as parts");
});

void test("a kept question over several whole blocks is reused as those blocks, and only the other blocks are sent", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?\n\nAnd tell me why today?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");
	mac.profile("PLAIN_WORDS=on\n");

	const shown = replyThrough(mac, folder, "Here is the choice.\n\nShould we ship the new page?\n\nAnd tell me why today?\n\nTell me yes.", "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);
	assert.deepEqual(promised(shown.stdout), { setting: "on", text: "Plain words: Here is the choice.\n\nPlain words: Should we ship the new page?\n\nAnd tell me why today?\n\nPlain words: Tell me yes.", reason: "" }, "the two blocks together stand in the kept version of the whole question");
	assert.deepEqual(received(mac).at(-1)?.parts, { part1: "Here is the choice.", part2: "Tell me yes." }, "the rewriter was given only the other blocks, whole");
	assert.equal(received(mac).length, 2, "the asking and the rest were sent, each once");
});

void test("one question out of a kept round is reused in a closing reply, and only the rest is sent", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");

	const round = {
		heading: "Round 2",
		questions: [
			{ number: 1, title: "Page name", text: "Pick the name of the page.", recommended: "Call it Archive." },
			{ number: 2, title: "Colour", text: "Pick a colour for the page.", recommended: "Blue." },
		],
	};

	const asked = mac.run("factory", ["ask", "app-1", "grilling", "--round"], { cwd: folder, input: JSON.stringify(round) });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");
	mac.profile("PLAIN_WORDS=on\n");

	const shown = replyThrough(mac, folder, "Here it is.\n\nPick the name of the page.\n\nSay yes.", "em-app-app-epic");
	assert.equal(shown.status, 0, shown.stderr);

	const answered = promised<{ text: string }>(shown.stdout);
	assert.match(answered.text ?? "", /Plain words: Pick the name of the page\./, "the round question stands in its kept version");
	assert.doesNotMatch(Object.values(received(mac).at(-1)?.parts ?? {}).join("\n"), /Pick the name/, "that question was not sent again");
});

void test("when the one Beads export does not answer, every quoted passage is handed over to keep and the rest is still reworded", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=on\n");
	writeFileSync(join(folder, ".beads", "broken"), "");

	const started = Date.now();
	const shown = replyThrough(mac, folder, 'You said "call it Archive" yesterday.', "em-app-app-epic");
	const elapsed = Date.now() - started;
	assert.equal(shown.status, 0, shown.stderr);
	assert.ok(elapsed < 8000, `the reply came back within eight seconds (${elapsed}ms)`);
	assert.equal(promised<{ text: string }>(shown.stdout).text, 'Plain words: You said "call it Archive" yesterday.', "the rest was still reworded, with no background");
	assert.deepEqual(received(mac)[0]?.keep, ["call it Archive"], "answers unread fall back to keeping every quoted passage");
});

void test("with Beads reads taking realistic seconds, a four-second rewriter still rewords a plain reply and the rest of a reply holding a kept question", async () => {
	const mac = factoryHome();
	const folder = project(mac);

	const slowRewriter = readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8")
		.replace('parts = request.get("parts") or {}', "import time\ntime.sleep(4)\nparts = request.get(\"parts\") or {}");

	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), slowRewriter);

	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=record\n");
	const asked = mac.run("factory", ["ask", "app-1", "decision", "Should we ship the new page?"], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ export: 2, show: 1 }));
	mac.profile("PLAIN_WORDS=on\n");

	const plainStarted = Date.now();
	const plain = replyThrough(mac, folder, "A plain closing reply.", "em-app-app-epic");
	assert.ok(Date.now() - plainStarted < 8000, "the plain reply came back within eight seconds");
	assert.equal(plain.status, 0, plain.stderr);
	assert.equal(promised<{ text: string }>(plain.stdout).text, "Plain words: A plain closing reply.", "a four-second rewrite fit after a two-second Beads read");
	assert.match(received(mac).at(-1)?.background ?? "", /SOLUTION INSIDE WORDS help\./, "the background came from the one export");

	const heldStarted = Date.now();
	const held = replyThrough(mac, folder, "Here is the choice.\n\nShould we ship the new page?\n\nTell me yes.", "em-app-app-epic");
	assert.ok(Date.now() - heldStarted < 8000, "the reply holding a kept question came back within eight seconds");
	assert.equal(held.status, 0, held.stderr);
	const heldText = promised<{ text: string }>(held.stdout).text ?? "";
	assert.match(heldText, /Plain words: Here is the choice\./, "the rest before the kept question was reworded");
	assert.match(heldText, /Plain words: Should we ship the new page\?/, "the kept question stands in its kept version");
	assert.match(heldText, /Plain words: Tell me yes\./, "and the rest after it");
	assert.doesNotMatch(Object.values(received(mac).at(-1)?.parts ?? {}).join("\n"), /Should we/, "the kept question was not sent again");
});

void test("on on, a kept file that cannot be written still draws the reworded reply and warns", () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.manager("em-app-app-epic", { role: "em", folder, epic: "app-epic" });
	mac.profile("PLAIN_WORDS=on\n");
	const plainFolder = join(mac.factory, "plain");
	mkdirSync(plainFolder, { recursive: true });
	chmodSync(plainFolder, 0o500);
	const shown = replyThrough(mac, folder, "A closing reply in insider words.", "em-app-app-epic");
	chmodSync(plainFolder, 0o700);
	assert.equal(shown.status, 0, shown.stderr);
	assert.equal(promised<{ text: string }>(shown.stdout).text, "Plain words: A closing reply in insider words.");
	assert.match(shown.stderr, /could not be kept/, "the keeping failure is warned, not a traceback");
});

const PLAN = "## Problem Statement\n\nPlans are hard to read.\n\n## Solution\n\nHe gets a plain one.";

/** One Epic holding a plan, and a way to ask him to approve it and to read its reworded version. */
const planned = (mac: Home) => {
	const folder = mac.project("app", { beads: [{ id: "app-1", title: "plan", issue_type: "epic", description: PLAN }] });
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");

	return {
		folder,
		ask: (env: NodeJS.ProcessEnv = {}) => mac.run("factory", ["ask", "app-1", "spec-review", "--replace", "May I build it?"], { cwd: folder, env }),
		reworded: () => mac.run("factory", ["plain", "--plan", "app-1"], { cwd: folder }),
	};
};

/** Waits until `factory plain --plan` prints a plan holding these words. */
const planHolding = async (reworded: () => { stdout: string }, words: string): Promise<string> => {
	for (let waited = 0; waited < 20_000; waited += 100) {
		const { stdout } = reworded();

		if (stdout.includes(words)) {return stdout;}

		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	throw new Error(`no reworded plan holding "${words}" was kept within 20 seconds`);
};

void test("a plan question is put while the plan's rewriter still hangs", (t) => {
	const mac = factoryHome();
	const plan = planned(mac);
	mac.stand("plain-wait-plan", "");
	t.after(() => { mac.stand("plain-release-plan", ""); });

	const started = Date.now();
	const asked = plan.ask();

	assert.equal(asked.status, 0, asked.stderr);
	assert.ok(Date.now() - started < 15_000, "asking did not wait out the rewriter, which hangs for 30 seconds");
	assert.equal(plan.reworded().status, 1, "no reworded plan stands while its rewriter hangs");
});

void test("a plan changed and asked about again gets a new reworded version", async () => {
	const mac = factoryHome();
	const plan = planned(mac);
	plan.ask();
	const first = await planHolding(plan.reworded, "Plain words: He gets a plain one.");
	assert.equal(first, [
		"## What is wrong today", "Plain words: Plans are hard to read.",
		"## What you get", "Plain words: He gets a plain one.",
		"## What was decided", "Nothing is listed.",
		"## What is left out", "Nothing is listed.",
	].join("\n\n") + "\n");

	assert.equal(spawnSync("bd", ["update", "app-1", "--description", PLAN.replace("a plain one", "a plainer one")], { cwd: plan.folder, env: mac.env }).status, 0);
	assert.equal(plan.reworded().status, 1, "the old version does not stand for the changed plan");
	plan.ask();

	await planHolding(plan.reworded, "Plain words: He gets a plainer one.");
});

void test("a closing reply quoting a plan whole is reworded, not swapped for the plan's four parts", async () => {
	const mac = factoryHome();
	const plan = planned(mac);
	plan.ask();
	await planHolding(plan.reworded, "Plain words:");

	const reply = mac.run("factory", ["plain", "--reply"], { cwd: plan.folder, input: PLAN });

	assert.equal(promised<{ text: string }>(reply.stdout).text, `Plain words: ${PLAN}`);
});

void test("the reworded plan holds the decisions written in the plan and in one-line comments, and its parts whatever the case of their headings", async () => {
	const mac = factoryHome();
	const description = "## Problem Statement\n\nPlans are hard to read.\n\n## Implementation Decisions\n\nDecided without being asked: the limit is a minute.\n\n## Out of scope\n\nThe menu bar app.";
	const comments = ["Decided without asking, second plan (2026-12-27): a look every 20 seconds.", "Decided without asking: one Bead."].map((text) => ({ text, created_at: "2026-12-25T00:00:00Z" }));
	const folder = mac.project("app", { beads: [{ id: "app-1", title: "plan", issue_type: "epic", description, comments }] });
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=on\n");
	mac.run("factory", ["ask", "app-1", "spec-review", "May I build it?"], { cwd: folder });

	const reworded = await planHolding(() => mac.run("factory", ["plain", "--plan", "app-1"], { cwd: folder }), "Plain words:");

	assert.equal(reworded, [
		"## What is wrong today", "Plain words: Plans are hard to read.",
		"## What you get", "Nothing is listed.",
		"## What was decided",
		"In the plan, your decisions and the planner's:", "Plain words: Decided without being asked: the limit is a minute.",
		"Decided without asking you:", "Plain words: a look every 20 seconds.", "one Bead.",
		"## What is left out", "Plain words: The menu bar app.",
	].join("\n\n") + "\n");
});
