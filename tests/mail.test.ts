/**
 * A finished file is mailed to the person, and can go to nobody else (fac-as77.181.11).
 * The seam is the factory verb, `factory mail "<note>" <file>...`, run against a scratch
 * HOME holding a scratch Profile and a stand-in for gog first on PATH. The stand-in
 * records every call it is handed as JSON lines, answers `gog auth list` as a signed-in
 * or signed-out gog does, splits each `--attach` value at commas the way the gog on
 * this Mac does (GOG_ATTACH=literal for a gog that reads commas literally), and
 * accepts a send; each test reads what the stand-in recorded
 * and what `factory news` then shows, as the person and the GM would find them. Nothing
 * here looks inside bin/factory.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promised } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factory = join(root, "bin", "factory");

/** The one address the Profile sets: the only recipient any send may name. */
const personAddress = "person@example.com";

/** The account the stand-in gog is signed in as: mailing must never mistake it for the recipient. */
const signerAddress = "signer@example.com";

/** An address no argument may smuggle in as a recipient. */
const evilAddress = "evil@example.com";

/** One gog call as the stand-in recorded it: its arguments, word for word. */
type GogCall = Array<string>;

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** One gog call as the stand-in recorded it: its arguments, and the attachments gog read from them. */
type GogRecord = { args: GogCall; attachments: Array<string> | null };

/** A guard that checks one recorded call before the test reads it as arguments. */
function isRecord(value: unknown): value is GogRecord {
	if (typeof value !== "object" || value === null || !("args" in value) || !("attachments" in value)) {
		return false;
	}

	return Array.isArray(value.args) && value.args.every(isString)
		&& (value.attachments === null || (Array.isArray(value.attachments) && value.attachments.every(isString)));
}

/** The options of one send call, named by their flag, each flag's values in order. */
function sendOptions(call: GogCall): Map<string, Array<string>> {
	const options = new Map<string, Array<string>>();

	for (const argument of call.slice(2)) {
		if (!argument.startsWith("--")) {
			continue;
		}

		const separator = argument.indexOf("=");
		const name = separator === -1 ? argument.slice(2) : argument.slice(2, separator);
		const value = separator === -1 ? "" : argument.slice(separator + 1);

		options.set(name, [...(options.get(name) ?? []), value]);
	}

	return options;
}

type Harness = {
	home: string;
	work: string;
	bin: string;
	log: string;
	/** Writes the scratch Profile: the address line, or none where the test names none. */
	profile: (address: string | null) => void;
	/** Runs the factory command in the work folder, with an override environment. */
	run: (args: Array<string>, env?: NodeJS.ProcessEnv) => { status: number | null; stdout: string; stderr: string };
	/** Every gog call the stand-in recorded, oldest first. */
	calls: () => Array<GogRecord>;
	/** The one real send the stand-in recorded (a dry run is not a send), failing the test where there is not exactly one. */
	send: () => GogRecord;
	/** Clears the stand-in's log, so each way of trying to change the recipient starts clean. */
	clearLog: () => void;
	/** What `factory news` shows, as data, leaving every bookmark where it is. */
	news: () => Array<{ at?: string; kind?: string; project?: string; text?: string }>;
};

/** One temporary Mac: a HOME, a work folder, and a stand-in gog first on PATH. */
function makeHarness(): Harness {
	const dir = scratchDir("factory-mail-");
	const home = join(dir, "home");
	const work = join(dir, "work");
	const bin = join(dir, "bin");
	const log = join(dir, "gog.log");

	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(work, { recursive: true });
	mkdirSync(bin, { recursive: true });

	// The stand-in gog. GOG_MODE signedout answers `auth list` with no account, as a gog
	// nobody has signed in does; sendfails lets the sign-in read but refuses the send.
	writeFileSync(join(bin, "gog"), `#!/usr/bin/env python3
import json, os, sys

def split_attach(value):
    # As the gog on this Mac reads it: a comma splits, unless an odd run of
    # backslashes stands before it, and then one backslash is dropped. A gog
    # addressed with GOG_ATTACH=literal reads commas literally instead.
    if os.environ.get("GOG_ATTACH") == "literal":
        return [value]
    pieces, piece = [], []
    for char in value:
        if char == ",":
            run = 0
            for seen in reversed(piece):
                if seen != "\\\\":
                    break
                run += 1
            if run % 2:
                piece.pop()
                piece.append(",")
            else:
                pieces.append("".join(piece))
                piece = []
        else:
            piece.append(char)
    pieces.append("".join(piece))
    return pieces

args = sys.argv[1:]
attachments = None
if args[:2] == ["gmail", "send"]:
    attachments = []
    for argument in args[2:]:
        if argument.startswith("--attach="):
            attachments += split_attach(argument[len("--attach="):])
with open(os.environ["GOG_LOG"], "a", encoding="utf8") as log:
    log.write(json.dumps({"args": args, "attachments": attachments}) + "\\n")
if args[:2] == ["auth", "list"]:
    if os.environ.get("GOG_MODE") != "signedout":
        print("${signerAddress}\\tdefault\\tgmail,calendar")
elif args[:2] == ["gmail", "send"] and "--body=" in args:
    print("required: --body, --body-file, --body-html, or --body-html-file", file=sys.stderr)
    sys.exit(2)
elif args[:2] == ["gmail", "send"] and "--dry-run" in args:
    if os.environ.get("GOG_MODE") == "probefail":
        print("gog: the stand-in refused this dry run", file=sys.stderr)
        sys.exit(1)
    print(json.dumps({"dry_run": True, "op": "gmail.send", "request": {"attachments": attachments}}))
elif args[:2] == ["gmail", "send"]:
    if os.environ.get("GOG_MODE") == "sendfails":
        print("gog: the stand-in refused this send", file=sys.stderr)
        sys.exit(1)
    if os.environ.get("GOG_MODE") == "authfail":
        print("gog: the stand-in cannot use this sign-in", file=sys.stderr)
        sys.exit(4)
    if os.environ.get("GOG_MODE") == "retryable":
        print("gog: the stand-in lost the answer", file=sys.stderr)
        sys.exit(8)
    if os.environ.get("GOG_MODE") == "dropped":
        # As gog v0.35.0 answers when the connection drops after the request went out:
        # exit 1, with the round-trip error as its last word.
        print('Post "https://gmail.googleapis.com/gmail/v1/users/me/messages/send": round trip: EOF', file=sys.stderr)
        sys.exit(1)
    if os.environ.get("GOG_MODE") == "denied":
        print("gog: the stand-in was denied this send", file=sys.stderr)
        sys.exit(6)
    print("sent")
else:
    print("gog stand-in: unexpected call", file=sys.stderr)
    sys.exit(2)
`);
	chmodSync(join(bin, "gog"), 0o755);

	const calls = (): Array<GogRecord> => {
		if (!existsSync(log)) {
			return [];
		}

		const parsed: Array<unknown> = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => {
			const call: unknown = JSON.parse(line);

			return call;
		});

		return parsed.filter(isRecord);
	};

	const send = (): GogRecord => {
		const sends = calls().filter((call) => call.args[0] === "gmail" && call.args[1] === "send" && !call.args.includes("--dry-run"));

		assert.equal(sends.length, 1, `exactly one send reaches gog, in: ${JSON.stringify(calls().map((call) => call.args))}`);

		return sends[0];
	};

	const run = (args: Array<string>, env: NodeJS.ProcessEnv = {}) => {
		const result = spawnSync(factory, args, {
			cwd: work,
			encoding: "utf8",
			env: { ...process.env, HOME: home, PATH: `${bin}:/usr/bin:/bin`, GOG_LOG: log, ...env },
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	return {
		home,
		work,
		bin,
		log,
		profile: (address) => {
			writeFileSync(join(home, ".config", "factory", "profile"), address === null ? "" : `MAIL_ADDRESS=${address}\n`);
		},
		run,
		calls,
		send,
		clearLog: () => {
			writeFileSync(log, "");
		},
		news: () => {
			const result = run(["news", "--json", "--peek"]);

			assert.equal(result.status, 0, result.stderr || result.stdout);

			return promised<Array<{ at?: string; kind?: string; project?: string; text?: string }>>(result.stdout);
		},
	};
}

/** A file in the work folder with the text given; its full path. */
function aFile(harness: Harness, name: string, text = "finished work\n"): string {
	const path = join(harness.work, name);

	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, text);

	return path;
}

/** The Profile with the one address and the plain words setting named. */
const plainProfile = (harness: Harness, setting: string): void => {
	writeFileSync(join(harness.home, ".config", "factory", "profile"), `MAIL_ADDRESS=${personAddress}\nPLAIN_WORDS=${setting}\n`);
};

/** The stand-in rewriter in the harness's bin folder, under the name the real one carries. */
const installRewriter = (harness: Harness): void => {
	writeFileSync(join(harness.bin, "plain-voice-reword"), readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"));
	chmodSync(join(harness.bin, "plain-voice-reword"), 0o755);
};

/** The one recipient every send in a test names, and no other recipient flag at all. */
function assertOnlyThePersonsAddress(call: GogCall): Map<string, Array<string>> {
	const options = sendOptions(call);

	assert.deepEqual(options.get("to"), [personAddress], "the one recipient is the address the Profile sets");

	for (const flag of ["cc", "bcc", "reply-to", "from", "account"]) {
		assert.equal(options.has(flag), false, `no --${flag} joins the send`);
	}

	return options;
}

void test("a file and a note reach the one address set on this Mac", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");
	const chart = aFile(harness, join("charts", "chart.txt"));

	const result = harness.run(["mail", "the finished report", report, chart]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const options = assertOnlyThePersonsAddress(harness.send().args);
	assert.deepEqual(options.get("body"), ["the finished report"], "the note is the body of the mail");
	assert.deepEqual(options.get("attach"), [report, chart], "both files are attached, as named");
	assert.deepEqual(harness.calls().map((call) => call.args.slice(0, 2)), [["auth", "list"], ["gmail", "send"]], "gog is asked who is signed in, then handed the one send");
});

void test("no argument, note or file name can add or change a recipient", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const plain = aFile(harness, "plain.txt");

	const attempts: Array<{ name: string; run: () => { status: number | null; stdout: string; stderr: string } }> = [
		{
			name: "the note is a recipient flag",
			run: () => harness.run(["mail", `--to=${evilAddress}`, plain]),
		},
		{
			name: "the note names another recipient in words",
			run: () => harness.run(["mail", `send it to ${evilAddress} instead`, plain]),
		},
		{
			name: "the note carries cc and bcc flags",
			run: () => harness.run(["mail", `--cc=${evilAddress} --bcc=${evilAddress}`, plain]),
		},
		{
			name: "a file is named with a recipient flag",
			run: () => harness.run(["mail", "the named file", `--to=${evilAddress}`]),
		},
		{
			name: "a file is named with a cc flag",
			run: () => harness.run(["mail", "the named file", `--cc=${evilAddress}`]),
		},
		{
			name: "an extra argument is another address altogether",
			run: () => harness.run(["mail", "the named file", evilAddress]),
		},
	];

	aFile(harness, `--to=${evilAddress}`);
	aFile(harness, `--cc=${evilAddress}`);
	aFile(harness, evilAddress);

	for (const attempt of attempts) {
		harness.clearLog();
		const result = attempt.run();

		assert.equal(result.status, 0, `${attempt.name}: ${result.stderr || result.stdout}`);
		const options = assertOnlyThePersonsAddress(harness.send().args);

		assert.deepEqual([...options.keys()].sort(), ["attach", "body", "no-input", "subject", "to"], `${attempt.name}: the send carries no flag beyond to, subject, body, attach and no-input`);
	}
});

void test("with no address set, nothing is sent and the person is told to set it", () => {
	const harness = makeHarness();

	harness.profile(null);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report]);

	assert.notEqual(result.status, 0, "an unset address refuses");
	assert.match(result.stderr, /MAIL_ADDRESS/, "the refusal names the setting to set");
	assert.match(result.stderr, /factory settings/, "the refusal says how to set it");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls(), [], "gog is never called");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("with no gog on this Mac, nothing is sent and the person is told to install it", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { PATH: "/usr/bin:/bin", GOG_LOG: harness.log });

	assert.notEqual(result.status, 0, "a missing gog refuses");
	assert.match(result.stderr, /gog/, "the refusal names gog");
	assert.match(result.stderr, /install/i, "the refusal says to install it");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls(), [], "no send is recorded");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("with no sign-in, no send reaches gog and the person is told to sign in", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "signedout" });

	assert.notEqual(result.status, 0, "a signed-out gog refuses");
	assert.match(result.stderr, /gog login/, "the refusal says how to sign in");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls().filter((call) => call.args[1] === "send"), [], "gog is never handed a send");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("a file that is not there, and a folder, are refused before gog is called", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const missing = join(harness.work, "nope.txt");
	mkdirSync(join(harness.work, "a-folder"));

	const absent = harness.run(["mail", "the missing file", missing]);

	assert.notEqual(absent.status, 0, "a missing file refuses");
	assert.match(absent.stderr, /nope\.txt/, "the refusal names the file that is not there");
	assert.match(absent.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	const folder = harness.run(["mail", "the folder", join(harness.work, "a-folder")]);

	assert.notEqual(folder.status, 0, "a folder is not a file to mail");
	assert.match(folder.stderr, /a-folder/, "the refusal names the folder");
	assert.match(folder.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls(), [], "gog is never called");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("files too large for mail are refused before gog is called", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const big = aFile(harness, "big.bin", "");
	truncateSync(big, 26 * 1024 * 1024);

	const result = harness.run(["mail", "the big file", big]);

	assert.notEqual(result.status, 0, "a file over the mail limit refuses");
	assert.match(result.stderr, /25 MB/, "the refusal names the limit");
	assert.match(result.stderr, /big\.bin/, "the refusal names the file");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls(), [], "gog is never called");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("when gog refuses the send (exit 1), the person is told gog's words and that the mail may have gone, and the news gains nothing", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "sendfails" });

	assert.notEqual(result.status, 0, "gog's refusal is the verb's refusal");
	assert.match(result.stderr, /the stand-in refused this send/, "gog's own words reach the person");
	assert.match(result.stderr, /may have gone/, "exit 1 does not prove the mail stayed unsent, so the refusal does not claim it did");
	assert.equal(result.stderr.includes("nothing was sent"), false, "the verb claims nothing it does not know");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("when the connection drops after the request went out (exit 1), gog's words reach the person with where to look before sending again", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "dropped" });

	assert.notEqual(result.status, 0, "a dropped connection refuses");
	assert.match(result.stderr, /round trip: EOF/, "gog's own words reach the person");
	assert.match(result.stderr, /gmail\.googleapis\.com/, "gog's words name the send that was in flight");
	assert.match(result.stderr, /may have gone/, "the mail may have gone, so the refusal says so");
	assert.match(result.stderr, /Sent/, "the refusal says where to look");
	assert.match(result.stderr, /before sending again/, "the refusal says to look before sending again, lest the file go twice");
	assert.equal(result.stderr.includes("nothing was sent"), false, "the verb does not tell the person something untrue");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("when gog denies the send (exit 6), the verb does not claim nothing was sent", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "denied" });

	assert.notEqual(result.status, 0, "gog's denial is the verb's refusal");
	assert.match(result.stderr, /the stand-in was denied this send/, "gog's own words reach the person");
	assert.match(result.stderr, /may have gone/, "no exit but auth proves the mail stayed unsent, so the refusal says it may have gone");
	assert.equal(result.stderr.includes("nothing was sent"), false, "the verb claims nothing it does not know");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("a note with quotes, backticks, a dollar sign and a line break arrives as written and nothing in it is run", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");
	const ranBacktick = join(harness.work, "ran-backtick");
	const ranDollar = join(harness.work, "ran-dollar");
	const note = `he said "send \`touch ${ranBacktick}\` now"\nprice $5 and $(touch ${ranDollar})`;

	const result = harness.run(["mail", note, report]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(sendOptions(harness.send().args).get("body"), [note], "the body is the note exactly as written");
	assert.equal(existsSync(ranBacktick), false, "nothing in the note ran as a command");
	assert.equal(existsSync(ranDollar), false, "nothing in the note ran as a command");
});

void test("the address is a Factory setting, empty by default, refused when it is not one mail address", () => {
	const harness = makeHarness();

	harness.profile(null);
	const listed = harness.run(["settings", "MAIL_ADDRESS", "--json"]);

	assert.equal(listed.status, 0, listed.stderr || listed.stdout);
	const entry = promised<{ key: string; value?: string; default?: string }>(listed.stdout);

	assert.equal(entry.key, "MAIL_ADDRESS");
	assert.equal(entry.value, "", "the setting starts empty");
	assert.equal(entry.default, "", "its default is empty");

	const held = harness.run(["settings", "MAIL_ADDRESS", personAddress]);

	assert.equal(held.status, 0, held.stderr || held.stdout);

	for (const bad of ["not-an-address", "a@b@example.com", "a@localhost", "a b@example.com", `a@example.com, ${evilAddress}`, "@example.com", "a@"]) {
		const refused = harness.run(["settings", "MAIL_ADDRESS", bad]);

		assert.notEqual(refused.status, 0, `'${bad}' is not one mail address, so it is refused`);
		assert.match(`${refused.stdout}${refused.stderr}`, /one mail address/, `'${bad}': the refusal says what the setting takes`);
	}

	const after = harness.run(["settings", "MAIL_ADDRESS", "--json"]);
	const keptEntry = promised<{ key: string; value?: string }>(after.stdout);

	assert.equal(keptEntry.value, personAddress, "each refusal left the held address standing");

	const plus = harness.run(["settings", "MAIL_ADDRESS", "person+reports@example.com"]);

	assert.equal(plus.status, 0, plus.stderr || plus.stdout);
});

void test("a sent file stands in the news with its name and time and without the address", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const events = harness.news();

	assert.equal(events.length, 1, "one event stands in the news");
	assert.equal(events[0].kind, "mailed");
	assert.match(events[0].at ?? "", /^\d{4}-\d{2}-\d{2}T/, "the event carries its time");
	assert.match(events[0].text ?? "", /report\.txt/, "the event names the sent file");
	assert.equal(JSON.stringify(events).includes(personAddress), false, "the address stands nowhere in the news");
	assert.equal(JSON.stringify(events).includes(signerAddress), false, "the signing account stands nowhere in the news");
	assert.equal(`${result.stdout}${result.stderr}`.includes(personAddress), false, "the address is not printed either");
});

void test("a file whose name holds a comma reaches gog whole, on a gog that splits attachments at commas", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "Report, final.pdf");
	const notes = aFile(harness, String.raw`back\slash, final.txt`);

	const result = harness.run(["mail", "the reports", report, notes]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(harness.send().attachments, [report, notes], "gog reads back exactly the files named, comma and backslash whole");
	assertOnlyThePersonsAddress(harness.send().args);
});

void test("a file in a folder whose name holds a comma reaches gog whole, on a gog that reads commas literally", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, join("my, folder", "report.txt"));

	const result = harness.run(["mail", "the report", report], { GOG_ATTACH: "literal" });

	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(harness.send().attachments, [report], "gog reads back exactly the file named");
});

void test("a name no splitting gog can read back is refused with a rename, and no send is handed to gog", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	// One backslash standing directly before the comma: escaping the comma would
	// leave an even run of backslashes before it, which a splitting gog reads as a split.
	const odd = aFile(harness, String.raw`odd\,name.txt`);

	const result = harness.run(["mail", "the odd file", odd]);

	assert.notEqual(result.status, 0, "an unreadable-back file name refuses");
	assert.match(result.stderr, /odd\\,name\.txt/, "the refusal names the file");
	assert.match(result.stderr, /rename/i, "the refusal says to rename it");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls().filter((call) => call.args[1] === "send" && !call.args.includes("--dry-run")), [], "no real send reaches gog");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("when gog cannot be asked how it reads commas, nothing is sent and the person is told to rename", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "Report, final.pdf");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "probefail" });

	assert.notEqual(result.status, 0, "an unanswerable gog refuses rather than guess");
	assert.match(result.stderr, /rename/i, "the refusal says to rename the file");
	assert.match(result.stderr, /nothing was sent/, "a refusal before the send says nothing was sent");
	assert.deepEqual(harness.calls().filter((call) => call.args[1] === "send" && !call.args.includes("--dry-run")), [], "no real send reaches gog");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("a sign-in gog lists but cannot use is told plainly, with how to sign in again", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "authfail" });

	assert.notEqual(result.status, 0, "gog's auth refusal is the verb's refusal");
	assert.match(result.stderr, /gog login/, "the refusal says how to sign in");
	assert.match(result.stderr, /nothing was sent/, "exit 4 keeps the assurance: an auth failure means gog made no authenticated send");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("when gog's answer is lost (exit 8), the verb does not claim nothing was sent", () => {
	const harness = makeHarness();

	harness.profile(personAddress);
	const report = aFile(harness, "report.txt");

	const result = harness.run(["mail", "the report", report], { GOG_MODE: "retryable" });

	assert.notEqual(result.status, 0, "a lost answer refuses");
	assert.match(result.stderr, /may have gone/, "the refusal says the mail may have gone");
	assert.equal(result.stderr.includes("nothing was sent"), false, "the verb claims nothing it does not know");
	assert.deepEqual(harness.news(), [], "the news gains nothing");
});

void test("on on, a mailed note holds his version and then the original", () => {
	const harness = makeHarness();

	plainProfile(harness, "on");
	installRewriter(harness);
	const report = aFile(harness, "report.txt");
	const note = "the finished report for the heading totals";

	const result = harness.run(["mail", note, report]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const options = assertOnlyThePersonsAddress(harness.send().args);

	assert.deepEqual(options.get("body"), [`Plain words: ${note}\n\n${note}`], "the body is his version, then the original under it");
});

void test("a failing rewriter leaves the mail sent, with the original marked as not reworded", () => {
	const harness = makeHarness();

	plainProfile(harness, "on");
	installRewriter(harness);
	writeFileSync(join(harness.work, "plain-refuse"), "");
	const report = aFile(harness, "report.txt");
	const note = "the finished report for the heading totals";

	const result = harness.run(["mail", note, report], { STAND_INS: harness.work });

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const options = assertOnlyThePersonsAddress(harness.send().args);

	assert.deepEqual(options.get("body"), [`Not reworded\n\n${note}`], "the body is the original note under the mark");
});

void test("on record, a mailed note is byte for byte the off note and a kept file stands", async () => {
	const harness = makeHarness();

	plainProfile(harness, "record");
	installRewriter(harness);
	const report = aFile(harness, "report.txt");
	const note = "the finished report for the heading totals";

	const result = harness.run(["mail", note, report]);

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const options = assertOnlyThePersonsAddress(harness.send().args);

	assert.deepEqual(options.get("body"), [note], "the body is byte for byte the off note");

	const folder = join(harness.home, ".local", "share", "factory", "plain");
	let kept: { ending?: string; question?: string } | undefined;

	for (let waited = 0; waited < 15_000 && !kept; waited += 100) {
		if (existsSync(folder)) {
			for (const name of readdirSync(folder).filter((each) => each.endsWith(".json") && !each.endsWith(".request.json"))) {
				const record = promised<{ ending?: string; question?: string }>(readFileSync(join(folder, name), "utf8"));

				if (record.question === note) {
					kept = record;
				}
			}
		}

		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	assert.equal(kept?.ending, "reworded", "a kept file stands for the mailed note on record");
});
