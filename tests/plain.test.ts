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
import { spawnSync } from "node:child_process";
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

/** What the stand-in rewriter was given, one request per line it recorded. */
const received = (mac: Home): Array<{ parts: Record<string, string>; background: string; keep: Array<string> }> => {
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
	assert.match(kept, /Ending: too slow \(no answer within 7 seconds\)/);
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
	const epicPart = background.slice(background.indexOf("## Problem Statement"));
	assert.ok(epicPart.length <= 3500, `the Epic's parts run to ${epicPart.length} characters, over the 3,500 cap`);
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

void test("quoted words spanning lines are handed over whole as passages to keep", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);
	mac.profile("PLAIN_WORDS=record\n");
	const question = 'He wrote: "first line\nsecond line" and the "worktrees" of it. Was that his?';

	const asked = mac.run("factory", ["ask", "app-1", "decision", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	await keptFor(mac, folder, "app-1");

	const [given] = received(mac);
	assert.deepEqual(given?.keep, ["first line\nsecond line", "worktrees"]);
});

void test("a gate question still waiting keeps its file, and plain --of shows it", async () => {
	const mac = factoryHome();
	const folder = project(mac);
	installRewriter(mac);

	// The Bead carried a question before its build, answered: the gate after it is still
	// the latest question, and the one --of and the sixty-day rule must find.
	const earlier = mac.run("factory", ["ask", "app-1", "decision", "Earlier question?"], { cwd: folder });
	assert.equal(earlier.status, 0, earlier.stderr);
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 08:00 (yes): yes");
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

	// An answer standing after the gate ends its wait; a stale background request goes too.
	appendComment(folder, "app-1", "The Human's answer, 2027-01-01 09:00 (yes): approve");
	const staleRequest = join(plainFolder, "stale.request.json");
	writeFileSync(staleRequest, "{}\n");
	utimesSync(staleRequest, new Date("2020-01-01"), new Date("2020-01-01"));

	const third = mac.run("factory", ["ask", "app-3", "decision", "A newer question?"], { cwd: folder });
	assert.equal(third.status, 0, third.stderr);
	await keptFor(mac, folder, "app-3");
	assert.equal(existsSync(gateFile), false, "the gate file went once its question was answered");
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

void test("a slow bd read in the prune cannot hold a rewrite past its one deadline", async () => {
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

	// Every label read now takes five seconds. The prune's read of the old file's Bead
	// runs to the rewrite's own deadline (half a second here), not past it.
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ "label list": 5 }));
	const request = join(plainFolder, "manual.request.json");
	writeFileSync(request, JSON.stringify({ bead: "app-2", kind: "decision", question: "A newer question?", round: null, repo: folder, mode: "on" }));
	const started = Date.now();
	const worked = mac.run("factory", ["plain", "--worker", request], { cwd: folder, env: { FACTORY_PLAIN_TIMEOUT_SECONDS: "0.5" } });
	const elapsed = Date.now() - started;
	assert.equal(worked.status, 0, worked.stderr);
	assert.ok(elapsed < 3000, `the rewrite ended at its deadline, not at the slow read's five seconds (${elapsed}ms)`);

	rmSync(join(folder, ".beads", "slow.json"));
	const kept = mac.run("factory", ["plain", "--of", "app-2"], { cwd: folder });
	assert.match(kept.stdout, /Ending: too slow/);
});
