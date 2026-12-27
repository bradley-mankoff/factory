/**
 * The upkeep turn (factory_core/upkeep.py) when something cuts across it. What a turn waits for and
 * holds back is in tests/factory-update.test.ts, on a whole installed Mac.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

/** Makes the installed release's own installer, which the `apply` job runs, do this and count its calls. */
const installerDoes = (mac: Home, script: string): void => {
	const folder = join(mac.factory, "release", "scripts");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "install.sh"), `#!/bin/sh\necho ran >> "$STAND_INS/installer.log"\n${script}\n`, { mode: 0o755 });
};

const timesInstalled = (mac: Home): number => mac.log("installer").split("\n").filter(Boolean).length;

const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let tries = 0; tries < 200 && !holds(); tries += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}

	assert.ok(holds(), what);
};

const upkeep = (mac: Home): string => mac.run("factory", ["upkeep"]).stdout;

void test("upkeep that a restart of the Mac cut short is done at the next login", async () => {
	const mac = factoryHome();
	installerDoes(mac, "exit 0");
	writeFileSync(join(mac.factory, "upkeep.json"), JSON.stringify({ waiting: ["apply"], running: "update", ended: {} }));

	mac.run("gm-login");
	await until(() => /apply done/.test(existsSync(join(mac.factory, "upkeep.json")) ? upkeep(mac) : ""), "did what waited");
	assert.equal(timesInstalled(mac), 1);
	assert.doesNotMatch(upkeep(mac), /running/, "a job that died with the Mac is not named as running");
	assert.equal(existsSync(join(mac.factory, "run-queue.held")), false, "new builds may start again");
});

void test("a job asked for while a turn runs joins that turn, and a failed one is kept for the catch-up", async () => {
	const mac = factoryHome();
	const factory = join(import.meta.dirname, "..", "bin", "factory");
	installerDoes(mac, `[ "$(wc -l < "$STAND_INS/installer.log")" -gt 1 ] || { "${factory}" upkeep apply; exit 0; }\necho "the disk is full" >&2\nexit 1`);

	mac.run("factory", ["upkeep", "apply"]);
	await until(() => timesInstalled(mac) === 2 && /apply failed/.test(upkeep(mac)), "ran it again for the second asking");
	assert.match(upkeep(mac), /the disk is full/);
	assert.match(readFileSync(join(mac.factory, "news.jsonl"), "utf8"), /upkeep 'apply' failed: the disk is full/);
});

void test("upkeep that waits for a build can be dropped, and then never runs", async () => {
	const mac = factoryHome();
	const folder = mac.project("app");
	installerDoes(mac, "exit 0");
	mac.runs([{ id: "run-1", status: "running", codebase_name: "x/app", working_path: folder }]);
	assert.match(mac.run("factory", ["upkeep", "apply"]).stdout, /takes its turn when 1 Run ends/);
	await until(() => existsSync(join(mac.factory, "run-queue.held")), "held new builds back while it waits");
	assert.equal(mac.run("factory", ["upkeep", "cancel"]).stdout, "dropped: apply\n");
	mac.runs([]);
	await until(() => !existsSync(join(mac.factory, "run-queue.held")), "let new builds start again");
	assert.match(upkeep(mac), /no upkeep waits/);
	assert.equal(timesInstalled(mac), 0);
});

void test("a refresh of extensions an earlier version left waiting is dropped, with no failure in the news", () => {
	const mac = factoryHome();
	const failed = { at: "2026-12-26 17:00", worked: false, last_lines: ["an earlier failure"] };
	writeFileSync(join(mac.factory, "upkeep.json"), JSON.stringify({ waiting: ["extensions"], running: "extensions", ended: { extensions: failed } }));

	assert.equal(mac.run("factory", ["upkeep", "--turn"]).status, 0);
	assert.equal(upkeep(mac), "no upkeep waits\n");
	assert.equal(existsSync(join(mac.factory, "news.jsonl")), false, "no failure in the news");
});

void test("a refresh of extensions is no upkeep, so asking for one is refused with the usage", () => {
	const mac = factoryHome();

	const asked = mac.run("factory", ["upkeep", "extensions"]);
	assert.notEqual(asked.status, 0);
	assert.equal(asked.stderr, "usage: factory upkeep [update|apply|cancel]\n");
	assert.equal(upkeep(mac), "no upkeep waits\n");
});
