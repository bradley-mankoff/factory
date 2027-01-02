/**
 * The plain words switch on the status page (fac-as77.230.11), in a real browser at phone size:
 * it fits at 375 pixels wide with a target at least 44 pixels high, shows the setting standing,
 * and one tap on it writes the other setting through the page's own server. What the server does
 * with the write — the next question following it, off sending nothing — is tests/page.test.ts;
 * what the switch draws from given facts is tests/page-view.test.ts. And the button under a plan
 * question (fac-as77.230.6), which opens the reworded plan or the plan as written.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { openPage, until } from "./fixtures/chrome.ts";
import { putProgram } from "./fixtures/copy-template.ts";
import type { Page } from "./fixtures/chrome.ts";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Bead } from "./fixtures/factory-home.ts";
import { servePage } from "./fixtures/page-server.ts";

const task = (id: string): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", parent: "alpha-root" });

type SwitchBox = { x: number; y: number; width: number; height: number; right: number; word: string; checked: string | null; thumb: number; fill: string };

/** The plain words switch as the browser drew it, or false where no switch stands yet. */
const switchBox = async (page: Page): Promise<SwitchBox | false> => {
	const found = page.locator(".plain-words-switch");

	if ((await found.count()) === 0) {return false;}

	return found.evaluate((element) => {
		const rect = element.getBoundingClientRect();

		const track = element.querySelector(".switch-track");
		const thumb = element.querySelector(".switch-thumb");

		if (!track || !thumb) {throw new Error("the switch has no track or no thumb");}

		return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, word: element.textContent ?? "", checked: element.getAttribute("aria-checked"), thumb: thumb.getBoundingClientRect().x - track.getBoundingClientRect().x, fill: getComputedStyle(track).backgroundColor };
	});
};

void test("the plain words switch fits at phone width with a target at least 44 pixels high, and tapping it writes off and on again", async (t) => {
	const mac = factoryHome();
	mac.project("alpha", { beads: [task("alpha-1")] });

	const profile = (): string => readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8");

	mac.profile("PLAIN_WORDS=on\n");

	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (!opened) {return;}

	const { page } = opened;

	const standing = await until("the plain words switch standing on", async () => {
		const box = await switchBox(page);

		return box && box.checked === "true" ? box : false;
	});

	assert.equal(standing.word, "On", "the switch shows plain words on");
	assert.ok(standing.height >= 44, `the switch target is at least 44 pixels high, and is ${standing.height}`);
	assert.ok(standing.x >= 0 && standing.right <= 375, `the switch fits inside the phone width, from ${standing.x} to ${standing.right} of 375`);
	assert.ok(standing.width > 0 && standing.y >= 0, "the switch stands on the page a phone shows first");

	await page.locator(".plain-words-switch").click();

	const off = await until("the switch standing off after one tap", async () => {
		const box = await switchBox(page);

		return box && box.checked === "false" ? box : false;
	});

	assert.equal(off.word, "Off", "one tap turns the switch off where he stands");
	assert.ok(standing.thumb > off.thumb, `the thumb stands further along when on: ${standing.thumb} against ${off.thumb}`);
	assert.notEqual(standing.fill, off.fill, "and the track is filled differently");
	assert.ok(off.height >= 44, `the off switch is still at least 44 pixels high, and is ${off.height}`);
	assert.doesNotMatch(profile(), /PLAIN_WORDS=on/, "the tap wrote off in the Profile");

	await page.locator(".plain-words-switch").click();
	await until("the switch standing on after a second tap", async () => {
		const box = await switchBox(page);

		return box && box.checked === "true" ? box : false;
	});
	assert.match(profile(), /PLAIN_WORDS=on/, "a second tap wrote on again in the Profile");
});

const SPEC = "## Problem Statement\n\nPlans are hard to read.\n\n## Solution\n\nHe gets a plain one.\n\n## Implementation Decisions\n\nBuilder detail.\n\n## Out of Scope\n\nThe menu bar app.";

/** The plan under a question as the browser draws it: what stands open under its button, or false where no button stands. */
const planShown = async (page: Page): Promise<{ which: string; text: string; height: number; right: number } | false> => {
	// Sections are drawn folded, so the ones holding the button are opened only once it is drawn:
	// opened before that, as on a loaded Mac, the click waits on a button nobody can see.
	const drawn = await page.locator("body").evaluate((body) => {
		const button = body.querySelector(".plan-button");

		for (let holder = button?.closest("details"); holder; holder = holder.parentElement?.closest("details")) {holder.open = true;}

		return button !== null;
	});

	if (!drawn) {return false;}

	const target = await page.locator(".plan-button").boundingBox();

	if (!(await page.locator(".plan-panel").isVisible())) {await page.locator(".plan-button").click();}

	return {
		which: await page.locator(".plan-which").textContent() ?? "",
		text: await page.locator(".plan-panel").evaluate((panel) => panel.innerText),
		height: target?.height ?? 0,
		right: (target?.x ?? 0) + (target?.width ?? 0),
	};
};

void test("on on, a plan question's button opens the plan as written until the reworded plan is ready, then its four parts, and as written again after a failure", async (t) => {
	const mac = factoryHome();
	const folder = mac.project("alpha", { beads: [{ id: "alpha-1", title: "Plain plans", issue_type: "epic", parent: "alpha-root", description: SPEC, comments: [{ text: "Decided without asking, Round 1:\n- The button is named Read the plan.", created_at: "2026-12-25T00:00:00Z" }] }] });
	putProgram(join(dirname(mac.home), "bin", "plain-voice-reword"), readFileSync(join(import.meta.dirname, "fixtures", "stand-in-plain-voice-reword.py"), "utf8"));
	mac.profile("PLAIN_WORDS=on\n");
	mac.stand("plain-wait-plan", "");
	assert.equal(mac.run("factory", ["ask", "alpha-1", "spec-review", "May I build it?"], { cwd: folder }).status, 0);

	const server = await servePage(mac);
	const opened = await openPage(t, `http://127.0.0.1:${server.port}/`);

	if (!opened) {return;}

	const { page } = opened;

	const waiting = await until("the plan's button", () => planShown(page));
	assert.equal(waiting.which, "As written", "before the reworded plan is ready the page says he reads it as written");
	assert.match(waiting.text, /Builder detail\./, "the button opens the plan as written");
	assert.ok(waiting.height >= 44 && waiting.right <= 375, `the button is a thumb's size inside the phone width: ${waiting.height} high, ending at ${waiting.right}`);

	mac.stand("plain-release-plan", "");

	const ready = await until("the reworded plan", async () => {
		const shown = await planShown(page);

		return shown && shown.which === "In plain words" ? shown : false;
	});

	assert.deepEqual(ready.text.split("\n").map((line) => line.trim()).filter(Boolean), [
		"In plain words",
		"What is wrong today", "Plain words: Plans are hard to read.",
		"What you get", "Plain words: He gets a plain one.",
		"What was decided",
		"In the plan, your decisions and the planner's:", "Plain words: Builder detail.",
		"Decided without asking you:", "Plain words: - The button is named Read the plan.",
		"What is left out", "Plain words: The menu bar app.",
		"Original",
	]);

	mac.stand("plain-refuse", "");
	assert.equal(spawnSync("bd", ["update", "alpha-1", "--description", SPEC.replace("a plain one", "a plainer one")], { cwd: folder, env: mac.env }).status, 0);
	assert.equal(mac.run("factory", ["ask", "alpha-1", "spec-review", "--replace", "May I build it now?"], { cwd: folder }).status, 0);

	const failed = await until("the changed plan as written after its rewrite was refused", async () => {
		const shown = await planShown(page);

		return shown && shown.which === "As written" && shown.text.includes("a plainer one") ? shown : false;
	});

	assert.match(failed.text, /Builder detail\./, "after a failure the same button opens the plan as written");
});
