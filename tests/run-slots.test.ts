/**
 * bin/run-slots by itself, on a person's home with an Archon whose Runs last until the test ends them:
 * what a changed limit does to starts that wait, and which calls never wait. How starts are ordered,
 * accepted and refused, through the installed wrapper, is in tests/install-archon-wrapper.test.ts.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";

const archon = `#!/usr/bin/env python3
import json, os, sys, time
args, folder = sys.argv[1:], os.environ["STAND_INS"]
with open(os.path.join(folder, "archon.log"), "a") as log:
    log.write(json.dumps(args) + "\\n")
started = os.path.join(folder, "started")
flags = args[:args.index("--")] if "--" in args else args
if "--help" in flags or "-h" in flags:
    print("usage: archon")
elif args[:2] == ["workflow", "run"]:
    run = f"{len(os.listdir(started)):08d}-1111-1111-1111-111111111111"
    open(os.path.join(started, run), "w").close()
    print(f"Transcript: /runs/{run}.jsonl")
elif args[:2] == ["workflow", "wait"]:
    # A test that is over takes its folder away, and a Run nobody ended must not wait on after it.
    while os.path.isdir(folder) and not os.path.exists(os.path.join(folder, "ended-" + args[2][:8])):
        time.sleep(0.05)
elif args[:2] == ["workflow", "get"]:
    print(json.dumps({"status": "completed" if os.path.exists(os.path.join(folder, "ended-" + args[2][:8])) else "running"}))
`;

const withArchon = (maxRuns: number) => {
	const mac = factoryHome();
	const archonAt = join(mac.home, "archon");
	mkdirSync(join(mac.env.STAND_INS ?? "", "started"));
	writeFileSync(archonAt, archon, { mode: 0o755 });
	mac.profile(`MAX_RUNS=${maxRuns}\n`);

	return { mac, archonAt };
};

const startIn = (mac: Home, cwd: string | undefined, archonAt: string, ...args: Array<string>): string =>
	mac.run("run-slots", ["--", archonAt, ...args], { cwd, env: { FACTORY_RUN_POLL_SECONDS: "0.05", FACTORY_RUN_SPACING_SECONDS: "0" } }).stderr;

const start = (mac: Home, archonAt: string, ...args: Array<string>): string => startIn(mac, undefined, archonAt, ...args);

const startedRuns = (mac: Home): number => readdirSync(join(mac.env.STAND_INS ?? "", "started")).length;

const waiting = (mac: Home): number => {
	const queue = join(mac.factory, "run-queue");

	return existsSync(queue) ? readdirSync(queue).filter((name) => /^\d+-\d+$/.test(name) && readFileSync(join(queue, name), "utf8").includes('"waiting"')).length : 0;
};

const ends = (mac: Home, run: number): void => {mac.stand(`ended-${String(run).padStart(8, "0")}`, "");};

const until = async (holds: () => boolean, what: string): Promise<void> => {
	for (let tries = 0; tries < 400 && !holds(); tries += 1) {
		await new Promise((resolve) => {setTimeout(resolve, 50);});
	}

	assert.ok(holds(), what);
};

const aWhile = (): Promise<void> => new Promise((resolve) => {setTimeout(resolve, 600);});

const placesGivenBack = async (mac: Home): Promise<void> => {
	await until(() => readdirSync(join(mac.factory, "run-queue")).every((name) => !/^\d+-\d+$/.test(name)), "every place was given back");
};

void test("a raised limit counts at once for a start that waits, and a lowered one stops nothing that builds", async () => {
	const { mac, archonAt } = withArchon(1);
	const build = (bead: string): string => start(mac, archonAt, "workflow", "run", "factory-build", `pm-app · ${bead}`);
	assert.match(build("app-1"), /started factory-build Run for Bead app-1/);
	assert.match(build("app-2"), /queued|place 1/);
	await aWhile();
	assert.equal(startedRuns(mac), 1, "the only place is taken");

	mac.profile("MAX_RUNS=2\n");
	await until(() => startedRuns(mac) === 2, "the start that waited went once the limit was raised");

	mac.profile("MAX_RUNS=1\n");
	build("app-3");
	ends(mac, 0);
	await aWhile();
	assert.equal(startedRuns(mac), 2, "one still builds, which is as many as the lowered limit allows");
	ends(mac, 1);
	await until(() => startedRuns(mac) === 3, "the next went when that one ended");
	ends(mac, 2);
	await placesGivenBack(mac);
});

void test("a start that waits says which project it is of and what it was asked, from an Epic's worktree too", async () => {
	const { mac, archonAt } = withArchon(1);
	const folder = mac.project("app");
	const worktree = join(mac.home, "epics", "app-1");
	mac.git(folder, "worktree", "add", "-q", "--detach", worktree);
	start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-1");
	startIn(mac, worktree, archonAt, "workflow", "run", "factory-research", "em-app-app-1 · Which feed is best?");
	const { waiting: starts } = promised<{ waiting: Array<{ project: string; asked: string; workflow: string }> }>(mac.run("factory", ["runs", "--json"]).stdout);
	assert.deepEqual(starts.map((each) => [each.project, each.asked, each.workflow]), [["app", "Which feed is best?", "factory-research"]]);
	ends(mac, 0);
	await until(() => startedRuns(mac) === 2, "it went in its turn");
	ends(mac, 1);
});

void test("a call for help goes straight to Archon as it was written, and the same letters in a message wait like any start", async () => {
	const { mac, archonAt } = withArchon(1);
	start(mac, archonAt, "workflow", "run", "factory-build", "pm-app · app-1");
	const helps = [["workflow", "run", "--help"], ["workflow", "run", "factory-build", "--help"], ["workflow", "run", "factory-build", "pm-app · app-2", "-h"], ["workflow", "resume", "some-run", "--help"]];

	for (const args of helps) {
		start(mac, archonAt, ...args);
		assert.ok(mac.log("archon").includes(JSON.stringify(args).replaceAll(",", ", ").replaceAll("·", String.raw`\u00b7`)), args.join(" "));
	}

	assert.equal(waiting(mac), 0, "none of them waits");
	start(mac, archonAt, "workflow", "run", "factory-build", "say what --help does · app-2");
	start(mac, archonAt, "workflow", "run", "factory-build", "--", "--help");
	assert.equal(waiting(mac), 2);
	mac.profile("MAX_RUNS=3\n");
	await until(() => startedRuns(mac) === 3, "both start like any other");

	for (const run of [0, 1, 2]) {ends(mac, run);}

	await placesGivenBack(mac);
});
