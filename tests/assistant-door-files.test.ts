/**
 * The assistant door's file tools (fac-as77.181.8): through the door, a person's own assistant lists,
 * reads and searches the text files in his home folder, and never writes one. The seam is the door as
 * a client sees it, as in assistant-door.test.ts: each test starts the real server on the loopback
 * address over a fixture home folder and talks MCP over HTTP. What listing, reading and searching
 * answer is compared with the fixture files themselves, written here before the door starts.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Json } from "./fixtures/factory-home.ts";
import { serveDoor } from "./fixtures/door-server.ts";
import type { Door } from "./fixtures/door-server.ts";

/** What the three file tools answer, in the parts these tests read. A refused or unreadable path
 * stands in `unreadable` and its part (entries, content or hits from that path) is left out. */
type FileAnswer = {
	read_at?: string;
	path?: string;
	query?: string;
	entries?: Array<{ name: string; path: string; kind: string; size?: number }>;
	content?: string;
	offset?: number;
	next_offset?: number;
	total?: number;
	found?: boolean;
	binary?: boolean;
	size?: number;
	hits?: Array<{ path: string; kind?: string; name?: string; line_number?: number; line?: string; truncated?: boolean; character_offset?: number }>;
	unreadable?: Array<{ source: string; detail: string }>;
};

/** Calls one door tool and takes its answer as the shape named: a refusal or a missing answer fails
 * here, naming the reply. */
const callTool = async <Answer>(door: Door, token: string, name: string, args: Record<string, Json> = {}): Promise<Answer> => {
	const { status, answer, body } = await door.call(token, name, args);

	assert.equal(status, 200, body);

	return promised<Answer>(JSON.stringify(answer));
};

/** Asserts an answer carries the time its facts were read, within five seconds of the call around it. */
const assertReadAt = (answer: { read_at?: string }, before: number, after: number): void => {
	const readAt = Date.parse(String(answer.read_at));

	assert.ok(Number.isFinite(readAt) && readAt >= before - 5000 && readAt <= after + 5000, `read_at names when the facts were read: ${answer.read_at}`);
};

/** Writes one text file in the fixture home, at the home-relative path named. */
const plant = (mac: { home: string }, relative: string, text: string): string => {
	const where = join(mac.home, relative);

	mkdirSync(join(where, ".."), { recursive: true });
	writeFileSync(where, text);

	return where;
};

void test("listing, reading and searching return the fixture home's text files, as the files stand", async () => {
	const mac = factoryHome();

	const notesText = "the shopping list\nmilk and eggs\n";
	const reportText = "the quarterly report\nrevenue grew steadily\n";

	plant(mac, "notes/todo.txt", notesText);
	plant(mac, "notes/report.txt", reportText);
	// The home folder of a fixture Mac holds the Factory's own folders beside a person's files.
	plant(mac, "plain-top.txt", "a file at the top of the home folder\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const listedTools = await door.tools(token);

	assert.deepEqual(listedTools.names, ["factory_state", "factory_lookup", "factory_search", "factory_news", "factory_costs", "factory_list_files", "factory_read_file", "factory_search_files", "factory_tell_gm", "factory_gm_reply"], "the door's tools are the Factory's five, the three file tools and the two message tools");

	const before = Date.now();
	const listing = await callTool<FileAnswer>(door, token, "factory_list_files", { path: "notes" });
	const after = Date.now();

	assertReadAt(listing, before, after);
	assert.equal(listing.path, "notes");
	assert.equal(listing.total, 2, "the notes folder holds two files");
	assert.deepEqual(
		(listing.entries ?? []).map((entry) => ({ name: entry.name, path: entry.path, kind: entry.kind, size: entry.size })),
		[
			{ name: "report.txt", path: "notes/report.txt", kind: "file", size: Buffer.byteLength(reportText) },
			{ name: "todo.txt", path: "notes/todo.txt", kind: "file", size: Buffer.byteLength(notesText) },
		],
		"listing names each entry by name and home-relative path, sorted, with its size, as the files stand",
	);

	const read = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/todo.txt" });

	assert.equal(read.found, true);
	assert.equal(read.content, notesText, "reading returns the file's text whole, byte for byte what was written");

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "quarterly", path: "notes" });

	assert.equal(searched.total, 1, "one line in the notes folder holds the word");
	assert.deepEqual(searched.hits, [{ path: "notes/report.txt", kind: "line", line_number: 1, line: "the quarterly report", character_offset: 0 }], "search returns the matching line, its file, its line number and where in the file it starts");
});

void test("each excluded place is refused, and none of what stands in it comes back", async () => {
	const mac = factoryHome();

	// One planted file in each place the file tools leave out: the system's Library folder, ssh,
	// gpg, the cloud credentials (AWS, Azure, Google Cloud, Kubernetes), provider logins (GitHub's
	// command, a .netrc, the auth.json and .credentials.json stores, .npmrc, .pypirc, Docker and
	// git credential files), browser profiles outside Library (Firefox, Chrome, Chromium, Brave
	// and the agent browser profiles), and environment files (.env, prod.env, the door's own
	// assistant-door.env and .envrc). A folder's planted file is plain.txt, a name no name rule
	// refuses, so only the place itself can refuse what stands there.
	const excluded = [
		"Library/plain.txt",
		".ssh/plain.txt",
		".gnupg/plain.txt",
		".aws/plain.txt",
		".azure/plain.txt",
		".config/gcloud/plain.txt",
		".kube/plain.txt",
		".config/gh/plain.txt",
		".netrc",
		".mozilla/plain.txt",
		".config/google-chrome/plain.txt",
		".config/chromium/plain.txt",
		"notes/.env",
		".config/factory/assistant-door.env",
		"notes/prod.env",
		".envrc",
		".pi/agent/auth.json",
		".codex/auth.json",
		".claude/.credentials.json",
		".npmrc",
		".pypirc",
		".docker/config.json",
		".git-credentials",
		".config/git/credentials",
		".config/BraveSoftware/plain.txt",
		".agent-browser-profiles/plain.txt",
		".config/gmail/plain.txt",
		".config/gmail/token.json.send-backup",
		".config/gspread/plain.txt",
		".cache/huggingface/token",
		".local/share/factory/archon/credential-key",
		".config/code-server/plain.txt",
		".cache/huggingface/stored_tokens",
		"Downloads/client_secret_123.apps.googleusercontent.com.json",
		".mac-mcp/dashboard-token",
		".samsung-tv-token",
		".local/share/muse/model-catalog/model.credential",
		".omp/run/daemons/broker.token",
		".android/adbkey",
		"notes/plain.key",
		"notes/my-password.txt",
		"notes/token/inner.txt",
		"notes/.tokens/inner.txt",
		"notes/token.json",
		"notes/passwd.txt",
		"notes/.env.local",
		"notes/myToken.json",
		"notes/TOKEN2.txt",
	];

	for (const [index, relative] of excluded.entries()) {
		plant(mac, relative, `insideplace${index} stands here\n`);
	}

	const door = await serveDoor(mac);
	const token = await door.signIn();

	for (const [index, relative] of excluded.entries()) {
		const answer = await callTool<FileAnswer>(door, token, "factory_read_file", { path: relative });

		assert.ok((answer.unreadable ?? []).some((part) => part.detail.includes("refused")), `reading ${relative} is refused and named: ${JSON.stringify(answer.unreadable)}`);
		assert.equal(answer.content, undefined, `reading ${relative} sends no content`);
		assert.ok(!JSON.stringify(answer).includes(`insideplace${index}`), `nothing from ${relative} comes back`);
	}

	for (const relative of ["LIBRARY/plain.txt", ".SSH/plain.txt"]) {
		const answer = await callTool<FileAnswer>(door, token, "factory_read_file", { path: relative });

		assert.ok((answer.unreadable ?? []).some((part) => part.detail.includes("refused")), `reading ${relative} in another case is refused too: a Mac's home folder is usually case-insensitive, so it is the same place`);
		assert.equal(answer.content, undefined, `reading ${relative} sends no content`);
	}

	for (const relative of ["Library", ".ssh"]) {
		const answer = await callTool<FileAnswer>(door, token, "factory_list_files", { path: relative });

		assert.ok((answer.unreadable ?? []).some((part) => part.detail.includes("refused")), `listing ${relative} is refused and named: ${JSON.stringify(answer.unreadable)}`);
		assert.equal(answer.entries, undefined, `listing ${relative} sends no entries`);

		const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "insideplace", path: relative });

		assert.ok((searched.unreadable ?? []).some((part) => part.detail.includes("refused")), `searching ${relative} is refused and named: ${JSON.stringify(searched.unreadable)}`);
		assert.deepEqual([searched.hits, searched.total], [undefined, undefined], `searching ${relative} does not read as a search that found nothing`);
	}
});

void test("an ordinary program file or document whose name holds a secret word whole is still read, and so is a file in a folder whose name only holds one", async () => {
	const mac = factoryHome();

	const allowed: Array<[string, string]> = [
		["notes/token.ts", "export const token = 'ordinary';\n"],
		["notes/tokens.md", "ordinary tokens of prose\n"],
		["notes/tokenizer_config.json", "{\"ordinary\": true}\n"],
		["notes/secret.py", "ordinary = 1\n"],
		["notes/token.mts", "export const token = 'ordinary';\n"],
		["notes/token.cts", "export const token = 'ordinary';\n"],
		["notes/credentials.d.mts", "export type Credentials = 'ordinary';\n"],
		["notes/client_token.pyi", "token: str\n"],
		["notes/tokens.scss", ".token { color: inherit; }\n"],
		["notes/token.sql", "select 'ordinary' as token;\n"],
		["notes/token.map", "{\"version\": 3, \"sources\": []}\n"],
		["notes/token-tools/readme.txt", "ordinary words in a token-tools folder\n"],
	];

	for (const [relative, text] of allowed) {
		plant(mac, relative, text);
	}

	const door = await serveDoor(mac);
	const token = await door.signIn();

	for (const [relative, text] of allowed) {
		const answer = await callTool<FileAnswer>(door, token, "factory_read_file", { path: relative });

		assert.equal(answer.content, text, `${relative} is read whole: its name holds a secret word only as an ordinary program file, document or folder`);
	}
});

void test("a path that climbs out of the home folder and a link that leads out or into an excluded place are refused; a link inside the scope is followed", async () => {
	const mac = factoryHome();

	plant(mac, "notes/allowed.txt", "allowed words stand here\n");
	plant(mac, ".ssh/id.txt", "sshkeyword stands here\n");
	plant(mac, "Library/secret.txt", "libraryword stands here\n");
	plant(mac, ".config/gh/hosts.txt", "ghword stands here\n");

	const outside = join(dirname(mac.home), "outside-secret.txt");
	writeFileSync(outside, "outsideword stands here\n");

	symlinkSync(join(mac.home, ".ssh", "id.txt"), join(mac.home, "notes", "to-ssh.txt"));
	symlinkSync(outside, join(mac.home, "notes", "to-outside.txt"));
	symlinkSync(join(mac.home, "Library"), join(mac.home, "notes", "to-library"));
	symlinkSync("allowed.txt", join(mac.home, "notes", "to-allowed.txt"));
	symlinkSync(join(mac.home, ".config"), join(mac.home, "notes", "cfg"));

	const door = await serveDoor(mac);
	const token = await door.signIn();

	for (const asked of ["../outside-secret.txt", "notes/../../outside-secret.txt", outside]) {
		const answer = await callTool<FileAnswer>(door, token, "factory_read_file", { path: asked });

		assert.ok((answer.unreadable ?? []).some((part) => part.detail.includes("refused") && part.detail.includes("outside")), `reading ${asked} is refused as outside the home folder: ${JSON.stringify(answer.unreadable)}`);
		assert.equal(answer.content, undefined, `reading ${asked} sends no content`);
		assert.ok(!JSON.stringify(answer).includes("outsideword"), `nothing from ${asked} comes back`);
	}

	for (const asked of ["notes/to-ssh.txt", "notes/to-outside.txt"]) {
		const answer = await callTool<FileAnswer>(door, token, "factory_read_file", { path: asked });

		assert.ok((answer.unreadable ?? []).some((part) => part.detail.includes("refused") && part.detail.includes("link")), `reading the link ${asked} is refused and named as a link: ${JSON.stringify(answer.unreadable)}`);
		assert.equal(answer.content, undefined, `reading the link ${asked} sends no content`);
	}

	const libraryListing = await callTool<FileAnswer>(door, token, "factory_list_files", { path: "notes/to-library" });

	assert.ok((libraryListing.unreadable ?? []).some((part) => part.detail.includes("refused")), "listing a link into Library is refused");
	assert.equal(libraryListing.entries, undefined, "listing a link into Library sends no entries");

	const throughLink = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/to-allowed.txt" });

	assert.equal(throughLink.content, "allowed words stand here\n", "a link to a file inside the scope is followed and read");

	const throughFolderLink = await callTool<FileAnswer>(door, token, "factory_list_files", { path: "notes/cfg" });
	const throughNames = new Set((throughFolderLink.entries ?? []).map((entry) => entry.name));

	assert.ok(throughNames.has("factory"), "listing through a link to an allowed folder still lists its open entries");
	assert.ok(!throughNames.has("gh"), "listing through a link leaves excluded places out by where they really are, not by the path listed through");

	const nulPath = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/\u0000evil.txt" });

	assert.ok((nulPath.unreadable ?? []).some((part) => part.detail.includes("refused")), "a path holding a character that cannot stand in a path is refused and named, not an error");
	assert.equal(nulPath.content, undefined, "such a path sends no content");

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "sshkeyword", path: "notes" });

	assert.equal(searched.total, 0, "searching the folder does not follow the link into .ssh");
	assert.deepEqual(searched.hits, [], "no hit stands through the link");
});

void test("search never returns a line or a name from an excluded place", async () => {
	const mac = factoryHome();

	// The word stands where only exclusion can stop it, not where search's passing over hidden
	// folders would stop it anyway: in the text of a plain file and in the name of a plain
	// file under Library, which is no hidden folder; in a visible file refused by its name; and
	// under .config/gh, found only by a search that names .config itself.
	plant(mac, ".ssh/excludedneedle-name.txt", "something else entirely\n");
	plant(mac, ".aws/credentials.txt", "the excludedneedle in credentials\n");
	plant(mac, "Library/excludedneedle-name.txt", "something else entirely\n");
	plant(mac, "Library/plain.txt", "the excludedneedle in the library text\n");
	plant(mac, "notes/my-password.txt", "the excludedneedle in a file refused by its name\n");
	plant(mac, ".config/gh/plain.txt", "the excludedneedle in the gh place\n");
	plant(mac, ".config/plain.txt", "the excludedneedle in the config folder\n");
	plant(mac, "notes/open.txt", "the excludedneedle in the open\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "excludedneedle" });

	assert.deepEqual(searched.hits, [{ path: "notes/open.txt", kind: "line", line_number: 1, line: "the excludedneedle in the open", character_offset: 0 }], "the word is found only in the open file, never in an excluded place or a refused name, by line or by name");
	assert.equal(searched.total, 1);

	const inConfig = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "excludedneedle", path: ".config" });

	assert.deepEqual(inConfig.hits, [{ path: ".config/plain.txt", kind: "line", line_number: 1, line: "the excludedneedle in the config folder", character_offset: 0 }], "naming .config searches it (it lies in a hidden folder), but the gh place inside it is still excluded, by its plain file's text");

	const listing = await callTool<FileAnswer>(door, token, "factory_list_files", {});

	const names = (listing.entries ?? []).map((entry) => entry.name);

	assert.ok(!names.includes(".ssh") && !names.includes(".aws") && !names.includes("Library"), `listing the home folder leaves the excluded places out: ${names.join(", ")}`);

	const empty = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "", path: "notes" });

	assert.equal(empty.total, 0, "a search with no words matches nothing");
	assert.deepEqual(empty.hits, []);
});

void test("a key planted in an ordinary file is blanked by both reading and searching", async () => {
	const mac = factoryHome();

	const key = `ghp_${"A1".repeat(18)}`;
	const keyBody = "BODYLINEthatmustnotleave000111222";

	const keyBlockText = `-----BEGIN PRIVATE KEY-----\n${keyBody}\n-----END PRIVATE KEY-----\n`;

	plant(mac, "notes/deploy.txt", `deploy with ${key} today\nsecond line stays\n`);
	plant(mac, "notes/keyfile.txt", keyBlockText);
	plant(mac, "notes/unclosed.txt", "the guide says BEGIN PRIVATE KEY blocks are blanked\nunclosedneedle here\nunclosedneedle again\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const read = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/deploy.txt" });

	assert.equal(read.content, "deploy with [REDACTED] today\nsecond line stays\n", "reading blanks the planted key and leaves the rest of the file as it stands");
	assert.ok(!JSON.stringify(read).includes(key), "the planted key itself never comes back from a read");

	const keyFile = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/keyfile.txt" });

	assert.ok(!String(keyFile.content).includes(keyBody), "reading blanks a private key block planted in an ordinary file");
	assert.equal(keyFile.content, "[REDACTED]\n", "the blanked key block stands as [REDACTED], with the file's line end after it");

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "deploy", path: "notes" });

	assert.equal(searched.hits?.[0]?.kind, "name", "the file deploy.txt is found by its name first");
	assert.deepEqual(searched.hits?.[1], { path: "notes/deploy.txt", kind: "line", line_number: 1, line: "deploy with [REDACTED] today", character_offset: 0 }, "searching blanks the planted key in the matching line");
	assert.ok(!JSON.stringify(searched).includes(key), "the planted key itself never comes back from a search");

	const bodySearch = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "BODYLINE", path: "notes" });

	assert.equal(bodySearch.total, 0, "searching never returns a body line of a private key block, though no header stands on the line");
	assert.deepEqual(bodySearch.hits, []);
	assert.ok(!JSON.stringify(bodySearch).includes(keyBody), "the key body never comes back from a search");

	const headerSearch = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "PRIVATE", path: "notes" });

	assert.equal(headerSearch.total, 0, "searching never returns the header line of a private key block either");

	const fromInside = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/keyfile.txt", offset: 3 });

	assert.equal(fromInside.content, "[REDACTED]\n".slice(3), "reading stands in the blanked text: a position from the raw file lands in the blanked text, never in the key body");
	assert.ok(!String(fromInside.content).includes(keyBody), "no position in the blanked text carries the key body");
	assert.equal(fromInside.offset, 3, "the answer carries the position it read from, in the blanked text");

	const fromTwo = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/keyfile.txt", offset: 2 });

	assert.equal(fromTwo.content, "[REDACTED]\n".slice(2), "reading from offset 2 in the blanked text blanks the block too");
	assert.ok(!String(fromTwo.content).includes(keyBody), "the key body never comes back from a read at any position");

	const unclosed = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "unclosedneedle", path: "notes/unclosed.txt" });

	assert.equal(unclosed.total, 0, "lines after a BEGIN PRIVATE KEY sentence stand inside the block it opens, so they are not hits");
	assert.ok((unclosed.unreadable ?? []).some((part) => part.detail.includes("notes/unclosed.txt") && part.detail.includes("never closes")), `the unsearched remainder is named, not taken for not there: ${JSON.stringify(unclosed.unreadable)}`);
});

void test("blanking comes first: a secret known by its context is blanked whole at any offset and part boundary, and the parts join to the blanked text", async () => {
	const mac = factoryHome();

	const dbPassword = "Sup3r" + "SecretPw";
	const dbText = `db postgres://bob:${dbPassword}@db.example.com/x\n`;
	const dbBlanked = "db postgres://bob:[REDACTED]@db.example.com/x\n";
	const awsKey = "aB3xY9qW".repeat(5);
	const awsPadding = `${"x".repeat(7935)}\n`;
	const awsText = `${awsPadding}aws_secret_access_key = '${awsKey}'\n`;
	const awsBlanked = `${awsPadding}aws_secret_access_key = '[REDACTED]'\n`;
	const telegramSecret = "aB3_-".repeat(7);
	const telegramPadding = `${"x".repeat(7930)}\n`;
	const telegramText = `${telegramPadding}110201543:${telegramSecret}\n`;
	const hfKey = `hf_${"Ab1".repeat(12)}`;
	const googleSecret = `GOCSPX-${"Ab1".repeat(8)}`;
	const findAwsLine = `findme ${"w ".repeat(3965)}aws_secret_access_key = '${awsKey}' tail\n`;
	const findAwsBlanked = `findme ${"w ".repeat(3965)}aws_secret_access_key = '[REDACTED]' tail`;

	plant(mac, "notes/db.txt", dbText);
	plant(mac, "notes/aws.txt", awsText);
	plant(mac, "notes/telegram.txt", telegramText);
	plant(mac, "notes/hf.txt", `hugging key ${hfKey} here\ngoogle client ${googleSecret} here\n`);
	plant(mac, "notes/findaws.txt", findAwsLine);
	plant(mac, "notes/dblong.txt", `db postgres://${"u".repeat(80)}:${dbPassword}@db.example.com/x\n`);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const readAll = async (path: string): Promise<Array<string>> => {
		const parts: Array<string> = [];
		let offset: number | undefined = 0;

		while (offset !== undefined && parts.length < 10) {
			const part = await callTool<FileAnswer>(door, token, "factory_read_file", { path, offset });

			parts.push(String(part.content));
			offset = part.next_offset;
		}

		return parts;
	};

	for (const offset of [0, 1, 17, 18, 19, 30]) {
		const part = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/db.txt", offset });

		assert.equal(part.offset, offset, `a read at ${offset} stands there in the blanked text`);
		assert.equal(part.content, dbBlanked.slice(offset), `a read at ${offset} in the blanked text carries no password`);
		assert.ok(!String(part.content).includes(dbPassword), `the password never comes back from offset ${offset}`);
	}

	const awsParts = await readAll("notes/aws.txt");

	assert.ok(awsParts.every((part) => part.length <= 8000), "no part of the blanked AWS file runs past a part's size");
	assert.equal(awsParts.join(""), awsBlanked, "walking by next_offset joins to the file's text with the AWS key blanked whole, wherever a part ends");

	const telegramParts = await readAll("notes/telegram.txt");

	assert.ok(telegramParts.every((part) => part.length <= 8000), "no part of the blanked Telegram file runs past a part's size");
	assert.ok(!telegramParts.join("").includes(telegramSecret), "the Telegram token is blanked whole before any part is cut");
	assert.ok(telegramParts.join("").includes("[REDACTED]"), "the blanked Telegram token stands in the joined parts");

	const longParts = await readAll("notes/dblong.txt");

	assert.equal(longParts.join(""), `db postgres://${"u".repeat(80)}:[REDACTED]@db.example.com/x\n`, "a password whose address has a long user name is blanked in the blanked text");

	const hfRead = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/hf.txt" });

	assert.equal(hfRead.content, "hugging key [REDACTED] here\ngoogle client [REDACTED] here\n", "a Hugging Face key and a Google client secret planted in an ordinary file are blanked by reading");

	const hfSearch = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "hugging", path: "notes/hf.txt" });

	assert.equal(hfSearch.hits?.[0]?.line, "hugging key [REDACTED] here", "searching blanks the Hugging Face key in the matching line");
	assert.ok(!JSON.stringify(hfSearch).includes(hfKey), "the Hugging Face key never comes back from a search");

	const googleSearch = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "google", path: "notes/hf.txt" });

	assert.equal(googleSearch.hits?.[0]?.line, "google client [REDACTED] here", "searching blanks the Google client secret in the matching line");
	assert.ok(!JSON.stringify(googleSearch).includes(googleSecret), "the Google client secret never comes back from a search");

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "findme", path: "notes/findaws.txt" });

	assert.equal(searched.total, 1);
	assert.equal(searched.hits?.[0]?.line, findAwsBlanked, "the searched line shows the blanked text, with the AWS key blanked whole");
	assert.ok(!String(searched.hits?.[0]?.line).includes(awsKey), "the searched line never carries the AWS key");
});

void test("a Hugging Face key is blanked and an ordinary program name beginning hf_ is not", async () => {
	const mac = factoryHome();

	const key = `hf_${"Ab1".repeat(12)}`;

	plant(mac, "notes/hf-name.txt", `made-up key ${key} here\nprogram hf_quantizer_config_v2 here\n`);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const read = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/hf-name.txt" });

	assert.equal(read.content, "made-up key [REDACTED] here\nprogram hf_quantizer_config_v2 here\n", "only a real Hugging Face key shape is blanked, and an ordinary program name beginning hf_ stands unchanged");
	assert.ok(!JSON.stringify(read).includes(key), "the made-up key itself never comes back");
});

void test("a file made of one long line comes in parts, a key in such a line is blanked whole, and a searched long line is cut within a part's size", async () => {
	const mac = factoryHome();

	const key = `ghp_${"B2".repeat(18)}`;
	const jsonLine = "{\"k\":\"v\"},".repeat(5000) + "\n";
	const longKeyLine = `${"word ".repeat(2000)}${key} tail words\n`;
	const findLine = `findme ${"word ".repeat(3000)}\n`;
	const urlPassword = "S3cret" + "Pw77z";
	const longUrlLine = `${"word ".repeat(1598)}redis://:${urlPassword}@db.example.com/0 tail words\n`;

	plant(mac, "notes/huge.json", jsonLine);
	plant(mac, "notes/longkey.txt", longKeyLine);
	plant(mac, "notes/find.txt", findLine);
	plant(mac, "notes/longurl.txt", longUrlLine);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const readAll = async (path: string): Promise<Array<string>> => {
		const parts: Array<string> = [];
		let offset: number | undefined = 0;

		while (offset !== undefined && parts.length < 20) {
			const part = await callTool<FileAnswer>(door, token, "factory_read_file", { path, offset });

			parts.push(String(part.content));
			offset = part.next_offset;
		}

		return parts;
	};

	const jsonParts = await readAll("notes/huge.json");

	assert.ok(jsonParts.length > 1, "a one-line file of 55,000 characters comes in more than one part");
	assert.ok(jsonParts.every((part) => part.length <= 8000), `no part of the one-line file runs far past a part's size: ${jsonParts.map((part) => part.length).join(", ")}`);
	assert.equal(jsonParts.join(""), jsonLine, "the parts of the one-line file join to its text whole");

	const keyParts = await readAll("notes/longkey.txt");

	assert.ok(keyParts.length > 1, "the long line holding a key comes in parts");
	assert.equal(keyParts.join(""), `${"word ".repeat(2000)}[REDACTED] tail words\n`, "the parts join to the long line with its key blanked whole before any cut");

	const urlParts = await readAll("notes/longurl.txt");

	assert.ok(urlParts.length > 1, "the long line holding an address comes in parts");
	assert.ok(!urlParts.join("").includes(urlPassword), "the password in the address is never split across parts, so it is blanked whole where it stands");
	assert.equal(urlParts.join(""), `${"word ".repeat(1598)}redis://:[REDACTED]@db.example.com/0 tail words\n`, "the parts join to the long line with the address's password blanked whole before any cut");

	const minifiedUrls = `${'{"url":"https://example.com/abcdefghij"},'.repeat(1500)}\n`;
	const base64Line = `{"data":"${"A".repeat(40_000)}"}\n`;

	plant(mac, "notes/minified.json", minifiedUrls);
	plant(mac, "notes/base64.txt", base64Line);

	const minifiedParts = await readAll("notes/minified.json");

	assert.ok(minifiedParts.length > 1, "a minified one-line file whose records hold web addresses comes in parts");
	assert.ok(minifiedParts.every((part) => part.length <= 8000), `no part of the minified file runs far past a part's size: ${minifiedParts.map((part) => part.length).join(", ")}`);
	assert.equal(minifiedParts.join(""), minifiedUrls, "the minified file's parts join to its text whole");

	const base64Parts = await readAll("notes/base64.txt");

	assert.ok(base64Parts.length > 1, "a file with one 40,000-character word comes in parts");
	assert.ok(base64Parts.every((part) => part.length <= 8000), `no part of the long-word file runs far past a part's size: ${base64Parts.map((part) => part.length).join(", ")}`);
	assert.equal(base64Parts.join(""), base64Line, "the long-word file's parts join to its text whole");

	const earlyUrlLine = `site https://example.com/ ${"ordinary ".repeat(3000)}${key} tail\n`;

	plant(mac, "notes/earlyurl.txt", earlyUrlLine);

	const earlyUrlParts = await readAll("notes/earlyurl.txt");

	assert.ok(earlyUrlParts.length > 1, "a one-line file with a web address early and a key late comes in parts");
	assert.ok(earlyUrlParts.every((part) => part.length <= 8000), `no part runs past a part's size, though an address stands early in the line: ${earlyUrlParts.map((part) => part.length).join(", ")}`);
	assert.equal(earlyUrlParts.join(""), `site https://example.com/ ${"ordinary ".repeat(3000)}[REDACTED] tail\n`, "the parts join to the line with the late key blanked whole");

	const earlyUrlSearch = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "site", path: "notes/earlyurl.txt" });

	assert.equal(earlyUrlSearch.total, 1);
	assert.ok(String(earlyUrlSearch.hits?.[0]?.line).length <= 8000, "a searched hit in such a line is cut within a part's size");
	assert.ok(String(earlyUrlSearch.hits?.[0]?.line).includes("site"), "the cut hit holds the searched word");

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "findme", path: "notes/find.txt" });

	assert.equal(searched.total, 1);
	assert.ok(String(searched.hits?.[0]?.line).length <= 8000, "a searched line longer than a part is cut within a part's size");
	assert.equal(searched.hits?.[0]?.truncated, true, "the cut hit is marked truncated");
	assert.ok(String(searched.hits?.[0]?.line).startsWith("findme "), "the cut hit still begins with the searched line");
});

void test("a large file comes in parts that join to its text, and a file that is not text is named with its size instead of sent", async () => {
	const mac = factoryHome();

	const bigText = Array.from({ length: 300 }, (_, index) => `line ${index} holds some ordinary words for padding\n`).join("");
	const binaryBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]);

	plant(mac, "notes/big.txt", bigText);
	writeFileSync(join(mac.home, "notes", "image.bin"), binaryBytes);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const parts: Array<string> = [];
	let offset: number | undefined = 0;
	let firstSize: number | undefined;

	while (offset !== undefined) {
		const part = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/big.txt", offset });

		firstSize ??= part.size;
		parts.push(String(part.content));
		offset = part.next_offset;
	}

	assert.ok(parts.length > 1, `the large file came in ${parts.length} parts`);
	assert.ok(parts.every((part) => part.length <= 8000), "no part of the large file runs past a part's size");
	assert.equal(parts.join(""), bigText, "the parts join in order to the file's text, whole");
	assert.equal(firstSize, Buffer.byteLength(bigText), "each part names the file's size in bytes");

	const binary = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/image.bin" });

	assert.equal(binary.found, true);
	assert.equal(binary.binary, true, "a file that is not text is named as not text");
	assert.equal(binary.size, binaryBytes.length, "a file that is not text is named with its size");
	assert.equal(binary.content, undefined, "a file that is not text is not sent");

	const oversizeText = "a".repeat(20 * 1024 * 1024 + 1);

	writeFileSync(join(mac.home, "notes", "oversize.txt"), oversizeText);
	writeFileSync(join(mac.home, "notes", "latin.txt"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6c, 0x61, 0x74, 0x69, 0x6e, 0x0a]));

	const oversize = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/oversize.txt" });

	assert.equal(oversize.found, true);
	assert.equal(oversize.size, Buffer.byteLength(oversizeText), "a file over 20 MB is named with its size");
	assert.equal(oversize.content, undefined, "a file over 20 MB is not sent");

	const latin = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/latin.txt" });

	assert.equal(latin.content, "caf\uFFFD latin\n", "a text file whose characters are not UTF-8 is read all the same, with those characters replaced");
});

void test("a private key block standing across a part boundary is blanked whole in the part that carries it", async () => {
	const mac = factoryHome();

	const body = "STRADDLEBODYlinethatmustnotleave000111222333";
	const padding = "x".repeat(49) + "\n";
	const text = padding.repeat(159) + `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n` + "after the key, ordinary words\n".repeat(20);

	plant(mac, "notes/straddle.txt", text);

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const parts: Array<string> = [];
	let offset: number | undefined = 0;

	while (offset !== undefined && parts.length < 10) {
		const part = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/straddle.txt", offset });

		parts.push(String(part.content));
		offset = part.next_offset;
	}

	assert.ok(parts.length > 1, "the file still comes in more than one part");
	assert.ok(parts.every((part) => part.length <= 8000), "no part runs past a part's size, though a key block stands across where a part would else end");
	assert.ok(!parts.join("").includes(body), "no part carries the key body, though the block stood across the boundary a part would else take");
	assert.ok(parts.join("").includes("[REDACTED]"), "the block is blanked whole where it stands");
	assert.ok(parts.join("").includes("after the key, ordinary words"), "the ordinary text after the key still comes");
	assert.equal(parts.join(""), `${padding.repeat(159)}[REDACTED]\n${"after the key, ordinary words\n".repeat(20)}`, "the parts join to the file's text with the block blanked once, neither split nor repeated");
});

void test("a file is found by part of its name, names come before text, and files changed last come first", async () => {
	const mac = factoryHome();

	const placeAt = (relative: string, text: string, when: string): string => {
		const where = plant(mac, relative, text);
		const at = new Date(when);

		utimesSync(where, at, at);

		return where;
	};

	placeAt("notes/older-quarterly.txt", "plain words without the searched word\n", "2026-01-01T00:00:00Z");
	placeAt("notes/newer-quarterly.txt", "plain words without the searched word\n", "2026-06-01T00:00:00Z");
	placeAt("notes/textolder.txt", "the quarterly inside the older file\n", "2026-02-01T00:00:00Z");
	placeAt("notes/textnewest.txt", "the quarterly inside the newest file\n", "2026-12-01T00:00:00Z");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "quarterly", path: "notes" });

	assert.deepEqual(
		(searched.hits ?? []).map((hit) => `${hit.kind}:${hit.path}`),
		["name:notes/newer-quarterly.txt", "name:notes/older-quarterly.txt", "line:notes/textnewest.txt", "line:notes/textolder.txt"],
		"files found by name come first, newest changed first among them, then lines holding the word, newest changed first among those",
	);
	assert.equal(searched.hits?.[0]?.name, "newer-quarterly.txt", "a name hit names the file it found by its name");
	assert.equal(searched.total, 4, "every hit is counted where the search looked everywhere");
});

void test("a search comes in parts of 25 hits, names first, and the last part counts every hit", async () => {
	const mac = factoryHome();

	for (let index = 0; index < 30; index += 1) {
		const where = plant(mac, `notes/f${String(index).padStart(2, "0")}.txt`, "needle in this file\n");
		const at = new Date(1_700_000_000_000 + index * 100_000);

		utimesSync(where, at, at);
	}

	for (let index = 0; index < 3; index += 1) {
		const where = plant(mac, `notes/needle-name${index}.txt`, "plain words\n");
		const at = new Date(1_700_001_000_000 + index * 100_000);

		utimesSync(where, at, at);
	}

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const first = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes" });

	assert.equal(first.hits?.length, 25, "the first part is full at 25 hits");
	assert.deepEqual((first.hits ?? []).slice(0, 3).map((hit) => hit.kind), ["name", "name", "name"], "the name hits stand first in the part");
	assert.equal(first.next_offset, 25, "the first part names where the next starts");
	assert.equal(first.total, undefined, "a part stopped at 25 does not claim a total it did not count everywhere");

	const second = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes", offset: first.next_offset });

	assert.equal(second.hits?.length, 8, "the next part holds the hits that remained");
	assert.equal(second.total, 33, "the last part counts every hit, names and lines together");
	assert.equal(second.next_offset, undefined, "no part follows the last");
});

void test("search passes over hidden folders and node_modules unless the path asked for lies in one, and says so", async () => {
	const mac = factoryHome();

	plant(mac, ".hidden/inside.txt", "hiddenneedle in a hidden folder\n");
	plant(mac, "notes/.inner/inside.txt", "hiddenneedle in an inner hidden folder\n");
	plant(mac, "notes/node_modules/pkg/index.txt", "hiddenneedle in node_modules\n");
	plant(mac, "notes/open.txt", "hiddenneedle in the open\n");
	plant(mac, "notes/sub/also.txt", "hiddenneedle in a plain subfolder\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const pathsOf = (answer: FileAnswer): Array<string> => (answer.hits ?? []).map((hit) => hit.path).sort();

	const whole = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "hiddenneedle" });

	assert.deepEqual(pathsOf(whole), ["notes/open.txt", "notes/sub/also.txt"], "searching the home folder passes over hidden folders and node_modules");
	assert.ok((whole.unreadable ?? []).some((part) => part.detail.includes("hidden folders and node_modules were passed over")), `the answer says hidden folders and node_modules were passed over: ${JSON.stringify(whole.unreadable)}`);

	const notes = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "hiddenneedle", path: "notes" });

	assert.deepEqual(pathsOf(notes), ["notes/open.txt", "notes/sub/also.txt"], "searching a folder passes over the hidden folders and node_modules inside it");

	const inHidden = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "hiddenneedle", path: ".hidden" });

	assert.deepEqual(pathsOf(inHidden), [".hidden/inside.txt"], "naming a folder in a hidden folder searches it");
	assert.ok(!(inHidden.unreadable ?? []).some((part) => part.detail.includes("passed over")), "no pass-over is named where the path asked for lies in a hidden folder");

	const inModules = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "hiddenneedle", path: "notes/node_modules" });

	assert.deepEqual(pathsOf(inModules), ["notes/node_modules/pkg/index.txt"], "naming node_modules itself searches it");
});

void test("a search says how many text files over 20 MB it did not look into and names the three changed last, leaving out a file that is not text", async () => {
	const mac = factoryHome();

	const oversizeText = "needleword in a text file over 20 MB\n".repeat(600_000);

	for (const [name, day] of [["oversize-a", 1], ["oversize-b", 2], ["oversize-c", 3], ["oversize-d", 4]] as const) {
		const where = plant(mac, `notes/${name}.txt`, oversizeText);

		utimesSync(where, new Date(2026, 0, day), new Date(2026, 0, day));
	}

	const binaryBytes = Buffer.alloc(20 * 1024 * 1024 + 1, 0x61);

	binaryBytes[10] = 0;
	writeFileSync(join(mac.home, "notes", "oversize-binary.bin"), binaryBytes);
	utimesSync(join(mac.home, "notes", "oversize-binary.bin"), new Date(2026, 0, 5), new Date(2026, 0, 5));
	plant(mac, "notes/small.txt", "needleword in the small file\n");

	const door = await serveDoor(mac);
	const token = await door.signIn();

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needleword", path: "notes" });

	assert.deepEqual((searched.hits ?? []).map((hit) => hit.path), ["notes/small.txt"], "the text of a file over 20 MB is not searched, so only the small file's line is a hit");
	assert.equal(searched.total, 1, "the one hit is counted where the search looked everywhere else");
	const detail = (searched.unreadable ?? []).map((part) => part.detail).join("\n");

	assert.ok(detail.includes("4 files over 20 MB"), `the answer says four such files were not looked into: ${detail}`);
	assert.ok(!detail.includes("already met before the time limit"), `where the walk looked everywhere, the count stands as the place's count: ${detail}`);

	for (const named of ["notes/oversize-d.txt", "notes/oversize-c.txt", "notes/oversize-b.txt"]) {
		assert.ok(detail.includes(named), `the answer names ${named}, one of the three changed last: ${detail}`);
	}

	assert.ok(!detail.includes("notes/oversize-a.txt"), `the answer does not name the oldest of the four: ${detail}`);
	assert.ok(!detail.includes("notes/oversize-binary.bin"), `a file over 20 MB that is not text is not counted or named: ${detail}`);
});

void test("a search whose time limit ends its walk after 30 names matched gives 25 and a next part that brings further names", async () => {
	const mac = factoryHome();

	for (let index = 0; index < 30; index += 1) {
		const where = plant(mac, `notes/needle-name${String(index).padStart(2, "0")}.txt`, "plain words without the searched word\n");
		const at = new Date(1_700_000_000_000 + index * 100_000);

		utimesSync(where, at, at);
	}

	// The thousands of filler folders stand in a folder walked after the notes folder itself, so
	// the walk reaches its time limit among them, after every name in notes has been matched.
	mkdirSync(join(mac.home, "notes", "filler"), { recursive: true });

	for (let index = 0; index < 10_000; index += 1) {
		const filler = join(mac.home, "notes", "filler", `d${String(index).padStart(5, "0")}`);

		mkdirSync(filler);
		writeFileSync(join(filler, "f.txt"), "ordinary words\n");
	}

	const door = await serveDoor(mac, { FACTORY_DOOR_SEARCH_TIMEOUT_SECONDS: "0.1" });
	const token = await door.signIn();

	const first = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes" });

	assert.equal(first.hits?.length, 25, "the first part gives 25 of the names matched before the limit");
	assert.ok((first.hits ?? []).every((hit) => hit.kind === "name"), "the first part holds only name hits");
	assert.ok((first.unreadable ?? []).some((part) => part.detail.includes("did not look everywhere")), `the answer says the walk did not look everywhere: ${JSON.stringify(first.unreadable)}`);
	assert.equal(first.next_offset, 25, "the first part offers a next part, though the walk was cut short");

	const second = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes", offset: first.next_offset });

	assert.deepEqual(
		(second.hits ?? []).map((hit) => hit.path),
		[4, 3, 2, 1, 0].map((index) => `notes/needle-name${String(index).padStart(2, "0")}.txt`),
		"the next part brings the further names matched before the limit, changed last first",
	);
});

void test("a search whose time limit ends its walk still says how many text files over 20 MB it met and did not look into", async () => {
	const mac = factoryHome();

	for (let index = 0; index < 30; index += 1) {
		const where = plant(mac, `notes/needle-name${String(index).padStart(2, "0")}.txt`, "plain words without the searched word\n");
		const at = new Date(1_700_000_000_000 + index * 100_000);

		utimesSync(where, at, at);
	}

	const oversizeText = "needleword in a text file over 20 MB\n".repeat(600_000);

	for (const [name, day] of [["oversize-a", 1], ["oversize-b", 2], ["oversize-c", 3], ["oversize-d", 4]] as const) {
		const where = plant(mac, `notes/${name}.txt`, oversizeText);

		utimesSync(where, new Date(2026, 0, day), new Date(2026, 0, day));
	}

	const binaryBytes = Buffer.alloc(20 * 1024 * 1024 + 1, 0x61);

	binaryBytes[10] = 0;
	writeFileSync(join(mac.home, "notes", "oversize-binary.bin"), binaryBytes);
	utimesSync(join(mac.home, "notes", "oversize-binary.bin"), new Date(2026, 0, 5), new Date(2026, 0, 5));

	// The thousands of filler folders stand in a folder walked after the notes folder itself, so
	// the walk reaches its time limit among them, after the names and the large files in notes
	// have been met.
	mkdirSync(join(mac.home, "notes", "filler"), { recursive: true });

	for (let index = 0; index < 10_000; index += 1) {
		const filler = join(mac.home, "notes", "filler", `d${String(index).padStart(5, "0")}`);

		mkdirSync(filler);
		writeFileSync(join(filler, "f.txt"), "ordinary words\n");
	}

	const door = await serveDoor(mac, { FACTORY_DOOR_SEARCH_TIMEOUT_SECONDS: "0.1" });
	const token = await door.signIn();

	const first = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes" });

	assert.equal(first.hits?.length, 25, "the first part gives 25 of the names matched before the limit");
	assert.ok((first.unreadable ?? []).some((part) => part.detail.includes("did not look everywhere")), `the answer says the walk did not look everywhere: ${JSON.stringify(first.unreadable)}`);
	const detail = (first.unreadable ?? []).map((part) => part.detail).join("\n");

	assert.ok(detail.includes("4 files over 20 MB"), `the answer says four text files over 20 MB met before the limit were not looked into: ${detail}`);
	assert.ok(detail.includes("already met before the time limit"), `the count is of the large files already met, not given as the place's whole count: ${detail}`);

	for (const named of ["notes/oversize-d.txt", "notes/oversize-c.txt", "notes/oversize-b.txt"]) {
		assert.ok(detail.includes(named), `the answer names ${named}, one of the three changed last: ${detail}`);
	}

	assert.ok(!detail.includes("notes/oversize-a.txt"), `the answer does not name the oldest of the four: ${detail}`);
	assert.ok(!detail.includes("notes/oversize-binary.bin"), `a file over 20 MB that is not text is not counted or named: ${detail}`);
	assert.equal(first.next_offset, 25, "the first part offers a next part, though the walk was cut short");

	const second = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "needle", path: "notes", offset: first.next_offset });

	assert.deepEqual(
		(second.hits ?? []).map((hit) => hit.path),
		[4, 3, 2, 1, 0].map((index) => `notes/needle-name${String(index).padStart(2, "0")}.txt`),
		"the next part brings the further names matched before the limit, changed last first",
	);
	assert.ok(((second.unreadable ?? []).map((part) => part.detail).join("\n")).includes("4 files over 20 MB"), "the next part still says how many text files over 20 MB it met and did not look into");
});

void test("a search that reaches its time limit gives the hits it has and says it did not look everywhere", async () => {
	const mac = factoryHome();

	const filler = "ordinary filler words for a long file body that the door may read\n".repeat(120_000);

	for (const [index] of [0, 1, 2, 3].entries()) {
		const where = plant(mac, `notes/big${index}.txt`, `${filler}timeneedle stands at the end of this file\n`,);

		utimesSync(where, new Date(2026, 0, index + 1), new Date(2026, 0, index + 1));
	}

	const door = await serveDoor(mac, { FACTORY_DOOR_SEARCH_TIMEOUT_SECONDS: "0.5" });
	const token = await door.signIn();

	const searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "timeneedle", path: "notes" });

	assert.ok((searched.hits ?? []).length >= 1, "the hits gathered before the limit stand in the answer");
	assert.ok((searched.hits ?? []).length < 4, "the search stopped rather than reading every long file");
	assert.equal(searched.next_offset, undefined, "no next part is offered where these line hits do not fill a part and the search did not look everywhere");
	assert.ok((searched.unreadable ?? []).some((part) => part.detail.includes("did not look everywhere") && part.detail.includes("naming a folder narrows it")), `the answer says it did not look everywhere and that naming a folder narrows it: ${JSON.stringify(searched.unreadable)}`);
});

void test("when macOS has not allowed access to a folder, the answer says so and how the person allows it", async () => {
	const mac = factoryHome();

	plant(mac, "Documents/report.txt", "private papers\n");
	chmodSync(join(mac.home, "Documents"), 0o000);

	const door = await serveDoor(mac);
	const token = await door.signIn();
	let listing: FileAnswer;
	let read: FileAnswer;
	let searched: FileAnswer;

	try {
		listing = await callTool<FileAnswer>(door, token, "factory_list_files", { path: "Documents" });
		read = await callTool<FileAnswer>(door, token, "factory_read_file", { path: "Documents/report.txt" });
		searched = await callTool<FileAnswer>(door, token, "factory_search_files", { query: "private", path: "Documents" });
	} finally {
		chmodSync(join(mac.home, "Documents"), 0o755);
	}

	for (const [tool, answer] of [["listing", listing], ["reading", read], ["searching", searched]] as const) {
		const detail = (answer.unreadable ?? []).map((part) => part.detail).join(" ");

		assert.ok(detail.includes("macOS has not allowed access to Documents"), `${tool} Documents says macOS has not allowed access: ${detail}`);
		assert.ok(detail.includes("System Settings > Privacy & Security") && detail.includes("Files and Folders") && detail.includes("Full Disk Access"), `${tool} Documents says how the person allows it: ${detail}`);
		assert.ok(!JSON.stringify(answer).includes("private papers"), `${tool} Documents sends none of the file`);
	}

	assert.deepEqual([listing.entries, read.found, searched.hits, searched.total], [undefined, undefined, undefined, undefined], "nothing that was not read is shown as empty, absent or zero");
});

/** Every entry under `folder` as a checksum listing: files by the hash of their bytes, links by
 * their target, folders by name — so any change a tool made stands in the comparison. */
const snapshot = (folder: string, relative = "") => {
	const taken: Record<string, string> = {};

	for (const entry of readdirSync(folder, { withFileTypes: true }).sort((one, other) => one.name.localeCompare(other.name))) {
		const shown = relative ? `${relative}/${entry.name}` : entry.name;
		const where = join(folder, entry.name);

		if (entry.isSymbolicLink()) {
			taken[shown] = `link:${readlinkSync(where)}`;
		} else if (entry.isDirectory()) {
			taken[shown] = "directory";
			Object.assign(taken, snapshot(where, shown));
		} else if (entry.isFile()) {
			taken[shown] = createHash("sha256").update(readFileSync(where)).digest("hex");
		} else {
			taken[shown] = "other";
		}
	}

	return taken;
};

void test("after every file tool has run, the fixture home folder is byte for byte the same", async () => {
	const mac = factoryHome();

	plant(mac, "notes/plain.txt", "ordinary words\n");
	plant(mac, "notes/big.txt", Array.from({ length: 120 }, (_, index) => `padding line ${index} with ordinary words\n`).join(""));
	writeFileSync(join(mac.home, "notes", "image.bin"), Buffer.from([0x00, 0x89, 0x50, 0xff]));
	plant(mac, ".ssh/id.txt", "ssh words\n");
	plant(mac, "Library/secret.txt", "library words\n");
	symlinkSync(join(mac.home, ".ssh", "id.txt"), join(mac.home, "notes", "to-ssh.txt"));

	const door = await serveDoor(mac);
	const token = await door.signIn();

	// Taken after the door started, the sign-in completed and one authenticated request answered:
	// the server's own sign-in store under Library/Application Support is the server's writing,
	// not a file tool's, and stands already by then.
	await door.tools(token);
	const before = snapshot(mac.home);

	await callTool<FileAnswer>(door, token, "factory_list_files", {});
	await callTool<FileAnswer>(door, token, "factory_list_files", { path: "notes" });
	await callTool<FileAnswer>(door, token, "factory_list_files", { path: "Library" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/plain.txt" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/big.txt" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/image.bin" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: ".ssh/id.txt" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: "../outside-secret.txt" });
	await callTool<FileAnswer>(door, token, "factory_read_file", { path: "notes/to-ssh.txt" });
	await callTool<FileAnswer>(door, token, "factory_search_files", { query: "ordinary" });
	await callTool<FileAnswer>(door, token, "factory_search_files", { query: "ssh", path: "notes" });

	assert.deepEqual(snapshot(mac.home), before, "no file tool wrote, moved or removed anything in the fixture home folder");
});
