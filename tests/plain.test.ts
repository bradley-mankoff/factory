/**
 * Questions reworded in the background and kept (fac-as77.230.3): with PLAIN_WORDS on record, a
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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
	assert.equal(existsSync(oldFile), false, "the old file went once its question stopped waiting");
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
