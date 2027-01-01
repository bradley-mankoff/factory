/**
 * The plain words switch on the status page (fac-as77.230.11), in a real browser at phone size:
 * it fits at 375 pixels wide with a target at least 44 pixels high, shows the setting standing,
 * and one tap on it writes the other setting through the page's own server. What the server does
 * with the write — the next question following it, off sending nothing — is tests/page.test.ts;
 * what the switch draws from given facts is tests/page-view.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openPage, until } from "./fixtures/chrome.ts";
import type { Page } from "./fixtures/chrome.ts";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Bead } from "./fixtures/factory-home.ts";
import { servePage } from "./fixtures/page-server.ts";

const task = (id: string): Bead => ({ id, title: `Bead ${id}`, issue_type: "task", parent: "alpha-root" });

type SwitchBox = { x: number; y: number; width: number; height: number; right: number; text: string; pressed: string | null };

/** The plain words switch as the browser drew it, or false where no switch stands yet. */
const switchBox = async (page: Page): Promise<SwitchBox | false> => {
	const found = page.locator(".plain-words-switch");

	if ((await found.count()) === 0) {return false;}

	return found.evaluate((element) => {
		const rect = element.getBoundingClientRect();

		return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, text: element.textContent ?? "", pressed: element.getAttribute("aria-pressed") };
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

		return box && box.pressed === "true" ? box : false;
	});

	assert.deepEqual(standing.text, "Plain words on", "the switch shows plain words on");
	assert.ok(standing.height >= 44, `the switch target is at least 44 pixels high, and is ${standing.height}`);
	assert.ok(standing.x >= 0 && standing.right <= 375, `the switch fits inside the phone width, from ${standing.x} to ${standing.right} of 375`);
	assert.ok(standing.width > 0 && standing.y >= 0, "the switch stands on the page a phone shows first");

	await page.locator(".plain-words-switch").click();

	const off = await until("the switch standing off after one tap", async () => {
		const box = await switchBox(page);

		return box && box.pressed === "false" ? box : false;
	});

	assert.deepEqual(off.text, "Plain words off", "one tap turns the switch off where he stands");
	assert.ok(off.height >= 44, `the off switch is still at least 44 pixels high, and is ${off.height}`);
	assert.doesNotMatch(profile(), /PLAIN_WORDS=on/, "the tap wrote off in the Profile");

	await page.locator(".plain-words-switch").click();
	await until("the switch standing on after a second tap", async () => {
		const box = await switchBox(page);

		return box && box.pressed === "true" ? box : false;
	});
	assert.match(profile(), /PLAIN_WORDS=on/, "a second tap wrote on again in the Profile");
});
