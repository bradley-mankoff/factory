/**
 * The insider words and the person's marks on them (fac-as77.230.10), through the real
 * `factory words` on a factoryHome: the list stands most often reworded first, beside
 * whether the Factory glossary defines the word and the mark the record holds (no mark
 * reads as explained), as text and as JSON with --json; --know and --explain set the mark
 * through the package's own plain-voice-words command and print the one item, the rewriter
 * reading the mark from that same record; an unreadable record ends with its reason and
 * an error, never as an empty list. With the package missing the command says so and ends
 * with an error. The seam is the real factory command, with the stand-in for the package's
 * record in tests/fixtures/ answering as the real program does and showing every call.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

const root = join(import.meta.dirname, "..");

type WordItem = {
	word: string;
	reworded: number;
	kept: number;
	mark: "known" | "explain" | null;
	last: string | null;
	examples: Array<string>;
};

/** The stand-in for plain-voice-words standing on this Mac's PATH, under the real name. */
const installWords = (mac: Home): void => {
	putProgram(
		join(dirname(mac.home), "bin", "plain-voice-words"),
		readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-words.py"), "utf8"),
	);
};

/** The folder the stand-ins keep their files in on this Mac. */
const standIns = (mac: Home): string => join(dirname(mac.home), "stand-ins");

/** The record the stand-in package keeps, seeded as the real record stands. */
const seedRecord = (mac: Home, words: Array<WordItem>): void => {
	writeFileSync(join(standIns(mac), "plain-words-record.json"), JSON.stringify({ words }));
};

/** What the stand-in was called with, one argument list per call. */
const calls = (mac: Home): Array<Array<string>> => {
	const file = join(standIns(mac), "plain-words-calls.jsonl");

	return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => promised<{ args: Array<string> }>(line).args) : [];
};

/** The words in the record the stand-in package keeps now, after any marks it set. */
const recorded = (mac: Home): Array<WordItem> => promised<{ words: Array<WordItem> }>(readFileSync(join(standIns(mac), "plain-words-record.json"), "utf8")).words;

/** Words seeded out of order, as a record file may stand: the package answers most first. */
const sampleWords = (): Array<WordItem> => [
	{ word: "frobnicate", reworded: 1, kept: 0, mark: "explain", last: null, examples: [] },
	{ word: "quadrant", reworded: 7, kept: 2, mark: null, last: "2027-01-01T09:00:00Z", examples: ["The quadrant was redrawn."] },
	{ word: "Bead", reworded: 12, kept: 3, mark: "known", last: "2027-01-01T10:00:00Z", examples: ["The Bead was closed."] },
];

void test("the list stands most often reworded first, with the glossary state and the mark, as text and as JSON", () => {
	const mac = factoryHome();
	installWords(mac);
	seedRecord(mac, sampleWords());

	const text = mac.run("factory", ["words"]);
	assert.equal(text.status, 0, text.stderr);
	assert.equal(
		text.stdout,
		"Bead: reworded 12 times (kept 3), in the glossary, mark: known\n" +
			"quadrant: reworded 7 times (kept 2), not in the glossary, not marked (explained)\n" +
			"frobnicate: reworded 1 time (kept 0), not in the glossary, mark: explain\n",
	);

	const json = mac.run("factory", ["words", "--json"]);
	assert.equal(json.status, 0, json.stderr);
	assert.deepEqual(promised(json.stdout), {
		words: [
			{ word: "Bead", reworded: 12, kept: 3, mark: "known", last: "2027-01-01T10:00:00Z", examples: ["The Bead was closed."], in_glossary: true },
			{ word: "quadrant", reworded: 7, kept: 2, mark: null, last: "2027-01-01T09:00:00Z", examples: ["The quadrant was redrawn."], in_glossary: false },
			{ word: "frobnicate", reworded: 1, kept: 0, mark: "explain", last: null, examples: [], in_glossary: false },
		],
	});
	assert.deepEqual(calls(mac), [[], []], "factory words reads the record through the package's command, with no argument");
});

void test("--know and --explain set the mark through the package's command and print the item", () => {
	const mac = factoryHome();
	installWords(mac);
	seedRecord(mac, sampleWords());

	const known = mac.run("factory", ["words", "--know", "QUADRANT"]);
	assert.equal(known.status, 0, known.stderr);
	assert.equal(known.stdout, "quadrant: reworded 7 times (kept 2), not in the glossary, mark: known\n");

	const explained = mac.run("factory", ["words", "--explain", "bead"]);
	assert.equal(explained.status, 0, explained.stderr);
	assert.equal(explained.stdout, "Bead: reworded 12 times (kept 3), in the glossary, mark: explain\n");

	const knownJson = mac.run("factory", ["words", "--know", "Bead", "--json"]);
	assert.equal(knownJson.status, 0, knownJson.stderr);
	assert.deepEqual(promised(knownJson.stdout), {
		word: "Bead",
		reworded: 12,
		kept: 3,
		mark: "known",
		last: "2027-01-01T10:00:00Z",
		examples: ["The Bead was closed."],
		in_glossary: true,
	});

	const added = mac.run("factory", ["words", "--know", "sprocket"]);
	assert.equal(added.status, 0, added.stderr);
	assert.equal(added.stdout, "sprocket: reworded 0 times (kept 0), not in the glossary, mark: known\n");
	assert.deepEqual(
		recorded(mac).find((one) => one.word === "sprocket"),
		{ word: "sprocket", reworded: 0, kept: 0, mark: "known", last: null, examples: [] },
		"a word not yet recorded is added by the package's record, with counts 0",
	);
	assert.equal(recorded(mac).find((one) => one.word === "quadrant")?.mark, "known", "the mark stands in the package's own record, where the rewriter reads it");

	const listed = mac.run("factory", ["words"]);
	assert.equal(listed.status, 0, listed.stderr);
	assert.match(listed.stdout, /quadrant: reworded 7 times \(kept 2\), not in the glossary, mark: known\n/);
	assert.deepEqual(calls(mac), [
		["--know", "QUADRANT"],
		["--explain", "bead"],
		["--know", "Bead"],
		["--know", "sprocket"],
		[],
	]);
});

void test("an unreadable record ends with its reason and an error, and prints no list in its place", () => {
	const mac = factoryHome();
	installWords(mac);
	writeFileSync(join(standIns(mac), "plain-words-record.json"), "not json\n");

	for (const args of [["words"], ["words", "--know", "frobnicate"]] as const) {
		const shown = mac.run("factory", [...args]);
		assert.notEqual(shown.status, 0, `${args.join(" ")} ends with an error`);
		assert.equal(shown.stdout, "");
		assert.match(shown.stderr, /plain-voice-words/);
		assert.match(shown.stderr, /the words record could not be read/);
	}

	assert.deepEqual(calls(mac), [[], ["--know", "frobnicate"]]);
});

void test("with the package missing the command says so and ends with an error", () => {
	const mac = factoryHome();

	for (const args of [["words"], ["words", "--explain", "frobnicate"]] as const) {
		const shown = mac.run("factory", [...args]);
		assert.notEqual(shown.status, 0, `${args.join(" ")} ends with an error`);
		assert.equal(shown.stdout, "");
		assert.match(shown.stderr, /plain-voice-words is not installed on this Mac/);
	}

	assert.equal(existsSync(join(standIns(mac), "plain-words-calls.jsonl")), false, "nothing was called in the package's place");
});

void test("no words recorded yet is an empty list, and a wrong argument never reaches the package", () => {
	const mac = factoryHome();
	installWords(mac);

	const text = mac.run("factory", ["words"]);
	assert.equal(text.status, 0, text.stderr);
	assert.equal(text.stdout, "No insider words have been recorded yet.\n");

	const json = mac.run("factory", ["words", "--json"]);
	assert.equal(json.status, 0, json.stderr);
	assert.deepEqual(promised(json.stdout), { words: [] });

	for (const args of [["words", "--know"], ["words", "--bogus"], ["words", "--know", "a", "--explain", "b"], ["words", "--know", "--json"], ["words", "--explain", "--know"]] as const) {
		const shown = mac.run("factory", [...args]);
		assert.notEqual(shown.status, 0, `${args.join(" ")} ends with an error`);
		assert.equal(shown.stdout, "");
		assert.match(shown.stderr, /usage: factory words/);
	}

	assert.deepEqual(calls(mac), [[], []], "only the two reads reached the package");
});

void test("a listed word that starts with -- but is not one of this command's own options can be marked", () => {
	const mac = factoryHome();
	installWords(mac);
	seedRecord(mac, [
		{ word: "--reach", reworded: 1, kept: 0, mark: null, last: "2027-01-01T09:00:00Z", examples: ["The builder ran scripts/check --reach before the landing."] },
	]);

	const known = mac.run("factory", ["words", "--know", "--reach"]);
	assert.equal(known.status, 0, known.stderr);
	assert.equal(known.stdout, "--reach: reworded 1 time (kept 0), not in the glossary, mark: known\n");

	const explained = mac.run("factory", ["words", "--explain", "--reach"]);
	assert.equal(explained.status, 0, explained.stderr);
	assert.equal(explained.stdout, "--reach: reworded 1 time (kept 0), not in the glossary, mark: explain\n");
	assert.deepEqual(calls(mac), [["--know", "--reach"], ["--explain", "--reach"]]);
});

void test("an answer silent past the limit ends with an error saying what is not known, for a read and for a mark", () => {
	const mac = factoryHome();
	installWords(mac);
	mac.stand("plain-words-hang", "");
	const env = { FACTORY_PLAIN_TIMEOUT_SECONDS: "0.5" };

	const listed = mac.run("factory", ["words"], { env });
	assert.notEqual(listed.status, 0);
	assert.equal(listed.stdout, "");
	assert.match(listed.stderr, /no answer within 0\.5 seconds, so the insider words are not known/);

	const marked = mac.run("factory", ["words", "--know", "frobnicate"], { env });
	assert.notEqual(marked.status, 0);
	assert.equal(marked.stdout, "");
	assert.match(marked.stderr, /no answer within 0\.5 seconds, so whether the mark was set is not known/);
});

void test("an answer that is not UTF-8 ends with an error saying what is not known, never a traceback", () => {
	const mac = factoryHome();
	installWords(mac);
	mac.stand("plain-words-bytes", "");

	const listed = mac.run("factory", ["words"]);
	assert.notEqual(listed.status, 0);
	assert.equal(listed.stdout, "");
	assert.match(listed.stderr, /could not be read, so the insider words are not known/);
	assert.doesNotMatch(listed.stderr, /Traceback/);

	const marked = mac.run("factory", ["words", "--know", "frobnicate"]);
	assert.notEqual(marked.status, 0);
	assert.equal(marked.stdout, "");
	assert.match(marked.stderr, /could not be read, so whether the mark was set is not known/);
	assert.doesNotMatch(marked.stderr, /Traceback/);
});
