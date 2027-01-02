/**
 * A demo in plain words (fac-as77.230.8): the real slideshow program builds a file with the
 * stand-in rewriter, headless Chrome judges that file with the network off, and the real
 * `factory asks` lists the gate a Run waits at with the words `factory plain --gate` printed.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { launch, png } from "./fixtures/chrome.ts";
import { putProgram } from "./fixtures/copy-template.ts";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

const root = join(import.meta.dirname, "..");

const spec = {
	bead: "app-1",
	where: "The bottom line of pi.",
	now: "It names the sign-in.",
	judge: "Is that the right amount of text?",
	slides: [{ image: "after.png", caption: "The pane after an answer.", mark: "after" }],
};

/** A Mac and the folder of its one project. */
type PlainMac = { mac: Home; folder: string };

/** A Mac under the setting named, with the stand-in rewriter and one project holding the Bead shown. */
const plainMac = (setting: "on" | "record" | "off"): PlainMac => {
	const mac = factoryHome();
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"));
	mac.profile(`PLAIN_WORDS=${setting}\n`);
	const folder = mac.project("app", { beads: [{ id: "app-1", title: "first", description: "The footer." }] });

	return { mac, folder };
};

/** The slideshow the real program builds from the spec above. */
const built = ({ mac, folder }: PlainMac): string => {
	writeFileSync(join(folder, "after.png"), png(40, 30, () => [40, 40, 200]));
	writeFileSync(join(folder, "spec.json"), JSON.stringify(spec));
	const made = mac.run("skills/record-demo/slideshow", ["spec.json", "demo.html"], { cwd: folder });
	assert.equal(made.status, 0, made.stderr);

	return join(folder, "demo.html");
};

void test("on on, the slideshow shows the reworded lines and captions, and its button shows the originals with the network off", async (t) => {
	const file = built(plainMac("on"));
	const browser = await launch(t);

	if (browser === null) {return;}

	t.after(() => browser.close());
	const context = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true });
	const page = await context.newPage();
	const requested: Array<string> = [];
	page.on("request", (request) => requested.push(request.url()));
	await context.setOffline(true);
	await page.goto(pathToFileURL(file).href);

	const current = page.locator(".slide.current");
	const words = async (): Promise<string> => (await current.textContent()) ?? "";
	const originals = current.locator(".original-text");
	const button = current.locator(".original-toggle button");

	assert.match(await words(), /Plain words: The bottom line of pi\./);
	assert.equal(await button.textContent(), "Original");
	assert.equal(await originals.isVisible(), false, "the originals wait behind the button");
	await button.click();
	assert.equal(await originals.isVisible(), true);
	assert.equal(await originals.textContent(), "Where The bottom line of pi.Now It names the sign-in.Judge Is that the right amount of text?");

	await page.locator(".forward").click();
	assert.match(await words(), /Plain words: The pane after an answer\./);
	assert.equal(await originals.isVisible(), false);
	await button.click();
	assert.equal(await originals.isVisible(), true);
	assert.equal(await originals.textContent(), "The pane after an answer.");
	assert.equal(await page.locator(".counter").textContent(), "2 of 2", "the tap on the button turned no slide");
	assert.deepEqual(requested.filter((url) => !url.startsWith("data:")), [pathToFileURL(file).href]);
});

void test("a failing rewriter leaves the slideshow built with the original words, marked", () => {
	const where = plainMac("on");
	where.mac.stand("plain-empty", "");
	const page = readFileSync(built(where), "utf8");

	assert.match(page, /<strong>Where<\/strong> The bottom line of pi\./);
	assert.match(page, /The pane after an answer\./);
	assert.match(page, /<p class="not-reworded">Not reworded<\/p>/);
});

void test("on record the slideshow file is byte for byte the one made on off", () => {
	assert.equal(readFileSync(built(plainMac("record")), "utf8"), readFileSync(built(plainMac("off")), "utf8"));
});

for (const [ending, shown] of [["reworded", "Plain words: Does the total look clear?"], ["plain-empty", "Does the total look clear?"]]) {
	void test(`factory asks lists a demo's gate, ${ending}, with what was written as its original`, () => {
		const { mac, folder } = plainMac("on");

		if (ending !== "reworded") {mac.stand(ending, "");}

		const asked = mac.run("factory", ["plain", "--gate", "app-1", "Does the total look clear?"], { cwd: folder });
		assert.equal(asked.status, 0, asked.stderr);
		mac.runs([{ id: "run-1", status: "paused", user_message: "pm-app · app-1", working_path: folder, question: asked.stdout.trimEnd(), started_at: "2027-01-02T00:00:00Z" }]);

		const listed = mac.run("factory", ["asks", "--json"], { cwd: folder });
		assert.equal(listed.status, 0, listed.stderr);
		const [gate] = promised<Array<{ question: string; original: string; not_reworded?: boolean }>>(listed.stdout);
		assert.equal(gate.question, shown);
		assert.equal(gate.original, "Does the total look clear?");
		assert.equal(gate.not_reworded, ending === "reworded" ? undefined : true);
	});
}

const question = "Does the total look clear?";

/** A Run paused on the words `factory plain --gate` printed, as a demo's Run waits. */
const waitingGate = (ending?: "plain-empty", opened: "on" | "off" = "on"): PlainMac => {
	const { mac, folder } = plainMac(opened);

	if (ending !== undefined) {mac.stand(ending, "");}

	const asked = mac.run("factory", ["plain", "--gate", "app-1", question], { cwd: folder });
	assert.equal(asked.status, 0, asked.stderr);
	mac.runs([{ id: "run-1", status: "paused", user_message: "pm-app · app-1", working_path: folder, question: asked.stdout.trimEnd(), started_at: "2027-01-02T00:00:00Z" }]);

	return { mac, folder };
};

for (const setting of ["off", "record"]) {
	for (const ending of [undefined, "plain-empty"] as const) {
		void test(`a demo's gate still waiting when the setting goes to ${setting} is listed as written (${ending ?? "reworded"})`, () => {
			const { mac, folder } = waitingGate(ending);
			mac.profile(`PLAIN_WORDS=${setting}\n`);

			const listed = mac.run("factory", ["asks", "--json"], { cwd: folder });
			assert.equal(listed.status, 0, listed.stderr);
			const [gate] = promised<Array<{ question: string; original?: string }>>(listed.stdout);
			assert.equal(gate.question, question);
			assert.equal(gate.original, undefined);
		});
	}
}

/** What `factory plain --of` prints under Plain for the Bead shown. */
const shownOf = ({ mac, folder }: PlainMac): string => {
	const of = mac.run("factory", ["plain", "--of", "app-1"], { cwd: folder });
	assert.equal(of.status, 0, of.stderr);

	return of.stdout.slice(of.stdout.indexOf("Plain:\n") + "Plain:\n".length).trimEnd();
};

for (const recorded of [true, false]) {
	void test(`--of prints what the demo's gate showed, ${recorded ? "after the Manager records it with the demo's link" : "with no record but an earlier question"}`, () => {
		const where = plainMac("on");

		if (!recorded) {where.mac.run("factory", ["ask", "app-1", "decision", "Which colour?"], { cwd: where.folder });}

		where.mac.run("factory", ["plain", "--gate", "app-1", question], { cwd: where.folder });

		if (recorded) {where.mac.run("factory", ["ask", "app-1", "gate", `${question} https://demos.example/run-1.html`], { cwd: where.folder });}

		assert.equal(shownOf(where), `Plain words: ${question}`);
	});
}

/** Turns the setting on while the gate waits, and reads the list until the version its first reading started stands. */
const turnOn = async ({ mac, folder }: PlainMac): Promise<void> => {
	mac.profile("PLAIN_WORDS=on\n");
	let shown = "";

	for (let waited = 0; shown !== `Plain words: ${question}` && waited < 15_000; waited += 100) {
		const listed = mac.run("factory", ["asks", "--json"], { cwd: folder });
		shown = promised<Array<{ question: string }>>(listed.stdout)[0].question;
		await new Promise((resolve) => { setTimeout(resolve, 100); });
	}

	assert.equal(shown, `Plain words: ${question}`);
};

void test("--of prints what he was shown when the setting was turned on while the demo waited", async () => {
	const where = waitingGate(undefined, "off");
	where.mac.run("factory", ["ask", "app-1", "gate", `${question} https://demos.example/run-1.html`], { cwd: where.folder });
	await turnOn(where);

	assert.equal(shownOf(where), `Plain words: ${question}`);
});

for (const second of [question, "Is the second total clear?"]) {
	void test(`--of never prints an earlier demo's words for a later one asked as written (${second})`, () => {
		const where = plainMac("on");
		where.mac.run("factory", ["plain", "--gate", "app-1", question], { cwd: where.folder });
		where.mac.profile("PLAIN_WORDS=off\n");
		where.mac.run("factory", ["plain", "--gate", "app-1", second], { cwd: where.folder });

		const of = where.mac.run("factory", ["plain", "--of", "app-1"], { cwd: where.folder });
		assert.equal(of.stdout, "factory: nothing kept for app-1's question yet\n");
	});
}

for (const opened of ["on", "off"] as const) {
	void test(`a demo gate opened on ${opened} keeps its words past 60 days while it waits, and they go once it is answered`, async () => {
		const where = waitingGate(undefined, opened);

		if (opened === "off") {await turnOn(where);}

		const { mac, folder } = where;
		const kept = join(mac.factory, "plain");
		const version = (): string | undefined => readdirSync(kept).find((name) => name.startsWith("app-1-") && name.endsWith(".json"));
		const name = version();
		assert.ok(name, "the gate's words are kept");
		const path = join(kept, name);
		writeFileSync(path, JSON.stringify({ ...promised<{ at: string }>(readFileSync(path, "utf8")), at: "2020-01-01T00:00:00+00:00" }));
		const keepAnother = (): void => {mac.run("factory", ["plain", "--gate", "app-2", "Another?"], { cwd: folder });};

		keepAnother();
		assert.equal(version(), name);
		const answered = mac.run("factory", ["answer", "run-1", "approve"], { cwd: folder, env: { ...mac.env, FACTORY_TELL_PM_START_SECONDS: "1" } });
		assert.equal(answered.status, 0, answered.stderr);
		keepAnother();
		assert.equal(version(), undefined);
	});
}

void test("on record the slideshow's words and the gate's question are kept", async () => {
	const where = plainMac("record");
	built(where);
	where.mac.run("factory", ["plain", "--gate", "app-1", question], { cwd: where.folder });
	const kept = join(where.mac.factory, "plain");

	const plain = (): Array<string> => (existsSync(kept) ? readdirSync(kept) : [])
		.filter((name) => name.startsWith("app-1-") && name.endsWith(".json"))
		.map((name) => promised<{ plain_question: string }>(readFileSync(join(kept, name), "utf8")).plain_question);

	for (let waited = 0; plain().length < 2 && waited < 15_000; waited += 50) {
		await new Promise((resolve) => { setTimeout(resolve, 50); });
	}

	assert.deepEqual(plain().sort(), [
		`Plain words: ${question}`,
		"Plain words: The bottom line of pi.\n\nPlain words: It names the sign-in.\n\nPlain words: Is that the right amount of text?\n\nPlain words: The pane after an answer.",
	]);
});
