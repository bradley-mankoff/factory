/**
 * The helper that gives a door test file its uv folders (tests/fixtures/door-kit.ts): the seam is
 * the helper called with a cache folder of the test's choosing, with a stand-in uv first on PATH
 * that records its calls and can fail or hang, so the helper's own tests need no network. The
 * stand-in answers as `uv sync --script` at the door's edge does: it leaves a ready marker in
 * the uv cache it was given and exits 0, or it does not and exits 1; offline, it succeeds only
 * where the marker stands. Like the real uv, it prints its `Creating script environment at:`
 * line before a failure unless `--quiet` was given, so a helper that read that line as the
 * reason would be caught. Starting the door through its own shebang would call the stand-in as
 * `uv run --script`, which the recorded calls show at once.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { putProgram } from "./fixtures/copy-template.ts";
import { doorKitEnv } from "./fixtures/door-kit.ts";
import { alive, scratchDir } from "./fixtures/scratch.ts";

const DAY_MS = 86_400_000;
const doorProgram = join(import.meta.dirname, "..", "bin", "assistant-door");

const originalPath = process.env.PATH;
const originalControl = process.env.DOOR_KIT_UV_CONTROL;

afterEach(() => {
	if (originalPath === undefined) {delete process.env.PATH;} else {process.env.PATH = originalPath;}

	if (originalControl === undefined) {delete process.env.DOOR_KIT_UV_CONTROL;} else {process.env.DOOR_KIT_UV_CONTROL = originalControl;}
});

const uvStandIn = String.raw`#!/usr/bin/env python3
import os, subprocess, sys, time
from pathlib import Path

control = Path(os.environ["DOOR_KIT_UV_CONTROL"])
cache = Path(os.environ.get("UV_CACHE_DIR", ""))
offline = os.environ.get("UV_OFFLINE") == "1"
control.mkdir(parents=True, exist_ok=True)
with open(control / "uv.log", "a") as handle:
    handle.write(("offline=1 " if offline else "offline=0 ") + " ".join(sys.argv) + " cache=" + cache.as_posix() + "\n")

def left(name):
    try:
        return int((control / name).read_text().strip() or "0")
    except (OSError, ValueError):
        return 0

def set_left(name, value):
    (control / name).write_text(str(value))

def progress():
    if "--quiet" not in sys.argv:
        print("Creating script environment at: " + (cache / "environments-v2" / "assistant-door-standin").as_posix(), file=sys.stderr, flush=True)

if offline:
    if left("offline-failures-left") > 0:
        set_left("offline-failures-left", left("offline-failures-left") - 1)
        progress()
        print("uv: offline and the packages are missing", file=sys.stderr)
        sys.exit(1)
    if not (cache / "door-kit-ready").exists():
        progress()
        print("uv: offline and the packages are missing", file=sys.stderr)
        sys.exit(1)
    env = cache / "environments-v2" / "assistant-door"
    env.mkdir(parents=True, exist_ok=True)
    (env / "pyvenv.cfg").write_text("an environment uv made offline\n")
    sys.exit(0)

if (control / "download-fails").exists():
    progress()
    print("uv: downloading the packages failed", file=sys.stderr)
    sys.exit(1)
if left("download-failures-left") > 0:
    set_left("download-failures-left", left("download-failures-left") - 1)
    progress()
    print("uv: downloading the packages failed", file=sys.stderr)
    sys.exit(1)
if (control / "download-hangs").exists():
    print("Downloading pydantic-core", file=sys.stderr, flush=True)
    time.sleep(60)
if left("download-hangs-left") > 0:
    set_left("download-hangs-left", left("download-hangs-left") - 1)
    print("Downloading pydantic-core", file=sys.stderr, flush=True)
    time.sleep(60)
if (control / "download-hangs-after-ready").exists():
    number = left("download-successes") + 1
    set_left("download-successes", number)
    cache.mkdir(parents=True, exist_ok=True)
    (cache / "door-kit-ready").write_text(os.environ.get("DOOR_KIT_UV_READY") or f"download-{number}\n")
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    (control / "hang-child-pid").write_text(str(child.pid))
    print("Downloading pydantic-core", file=sys.stderr, flush=True)
    time.sleep(60)

delay = float(os.environ.get("DOOR_KIT_UV_SLEEP") or 0)
if delay > 0:
    time.sleep(delay)
number = left("download-successes") + 1
set_left("download-successes", number)
cache.mkdir(parents=True, exist_ok=True)
(cache / "door-kit-ready").write_text(os.environ.get("DOOR_KIT_UV_READY") or f"download-{number}\n")
env = cache / "environments-v2" / "assistant-door"
env.mkdir(parents=True, exist_ok=True)
(env / "pyvenv.cfg").write_text("an environment uv made while downloading\n")
sys.exit(0)
`;

type Harness = {
	bin: string;
	cacheHome: string;
	control: string;
};

/** A cache folder of this test's choosing, with the stand-in uv first on PATH and its control folder named to it. */
const harness = (): Harness => {
	const base = scratchDir("door-kit-test-");
	const cacheHome = join(base, "cache-home");
	const control = join(base, "control");
	const bin = join(base, "bin");

	mkdirSync(cacheHome, { recursive: true });
	mkdirSync(control, { recursive: true });
	mkdirSync(bin, { recursive: true });
	putProgram(join(bin, "uv"), uvStandIn);
	process.env.PATH = `${bin}:${originalPath ?? ""}`;
	process.env.DOOR_KIT_UV_CONTROL = control;

	return { bin, cacheHome, control };
};

/** The stand-in uv calls recorded, offline or downloading, as the lines of its log. */
const calls = (h: Harness, offline: boolean): Array<string> => {
	const log = join(h.control, "uv.log");

	if (!existsSync(log)) {return [];}

	return readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith(offline ? "offline=1 " : "offline=0 "));
};

const clearCalls = (h: Harness): void => {
	writeFileSync(join(h.control, "uv.log"), "");
};

/** The one kept folder standing in the cache folder of the test's choosing. */
const keptFolder = (h: Harness): string => {
	const entries = readdirSync(h.cacheHome, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith("."));

	assert.equal(entries.length, 1, `one kept folder stands in the chosen cache folder, not ${entries.map((entry) => entry.name).join(", ")}`);

	return join(h.cacheHome, entries[0]?.name ?? "");
};

const readyText = (cacheDir: string): string => readFileSync(join(cacheDir, "door-kit-ready"), "utf8");

const ageFolder = (folder: string, agoMs: number): void => {
	const when = new Date(Date.now() - agoMs);

	utimesSync(folder, when, when);
};

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Every file under a folder, by its path inside it and its text. */
const filesUnder = (folder: string): Array<[string, string]> => {
	const files: Array<[string, string]> = [];

	const walk = (inside: string): void => {
		const entries = readdirSync(join(folder, inside), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

		for (const entry of entries) {
			const path = inside ? `${inside}/${entry.name}` : entry.name;

			if (entry.isDirectory()) {walk(path);} else if (entry.isFile()) {files.push([path, readFileSync(join(folder, path), "utf8")]);}
		}
	};

	walk("");

	return files;
};

void test("with nothing kept the helper downloads once and keeps the packages without uv's environments, and a second use downloads nothing", () => {
	const h = harness();

	const first = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(first.UV_OFFLINE, "1", "the doors of a test run offline on the copy");
	assert.equal(readyText(first.UV_CACHE_DIR), "download-1\n", "the copy the helper hands back holds the downloaded packages");
	assert.equal(calls(h, false).length, 1, "nothing kept leads to one download");

	const kept = keptFolder(h);

	assert.equal(readyText(join(kept, "cache")), "download-1\n", "the downloaded packages are kept in the chosen cache folder");
	assert.ok(!existsSync(join(kept, "cache", "environments-v2")), "the environments uv made while downloading are left out of what is kept");

	clearCalls(h);
	const second = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 0, "a second use downloads nothing");
	assert.ok(calls(h, true).length >= 1, "the second use proves its copy offline");
	assert.equal(readyText(second.UV_CACHE_DIR), "download-1\n", "the second use runs on the kept packages");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-1\n", "and the kept packages are the ones first kept");
});

void test("the helper runs uv only as uv sync --script on the door's program and never starts the door", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	const recorded = [...calls(h, false), ...calls(h, true)];

	assert.ok(recorded.length >= 2, "the download and the offline proof were both recorded");

	for (const line of recorded) {
		assert.ok(line.includes(` sync --script ${doorProgram} `), `every uv call syncs the door's program: ${line}`);
		assert.ok(!line.includes(" run --script"), `no uv call runs the door: ${line}`);
	}
});

void test("a kept folder that does not work offline is replaced by a fresh download", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	const kept = keptFolder(h);

	// The kept packages no longer work: the marker the stand-in uv downloads with is gone from the kept cache.
	rmSync(join(kept, "cache", "door-kit-ready"));
	clearCalls(h);
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 1, "the unusable kept folder leads to one fresh download");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-2\n", "the fresh download replaces what was kept");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-2\n", "and the copy handed back holds the fresh packages");
});

void test("a copy that fails offline once is made again before anything is downloaded", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	writeFileSync(join(h.control, "offline-failures-left"), "1");
	clearCalls(h);
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 0, "nothing is downloaded when a remade copy works");
	assert.ok(calls(h, true).length >= 2, "the copy is proved, made again and proved");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the remade copy holds the kept packages");
});

void test("a download that fails is tried again and then succeeds", () => {
	const h = harness();

	writeFileSync(join(h.control, "download-failures-left"), "1");
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 2, "the failed download is tried again");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the second try's packages are handed back");
});

void test("a download that stalls is tried again and then succeeds", () => {
	const h = harness();

	writeFileSync(join(h.control, "download-hangs-left"), "1");
	const started = Date.now();
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.ok(Date.now() - started < 45_000, "the stalled try is cut off by its time limit rather than waited out");
	assert.equal(calls(h, false).length, 2, "the stalled download is tried again");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the second try's packages are handed back");
});

void test("when every download try fails the error says the door's packages could not be downloaded and names uv's reason", () => {
	const h = harness();

	writeFileSync(join(h.control, "download-fails"), "");
	let said = "";

	try {
		doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	} catch (error) {
		said = error instanceof Error ? error.message : String(error);
	}

	assert.match(said, /the door's packages could not be downloaded/, "the failure is named as the door's packages that could not be downloaded");
	assert.ok(said.includes("uv: downloading the packages failed"), `the reason uv gave stands in the error: ${said}`);
	assert.ok(!said.includes("Creating script environment at"), `uv's progress line does not stand in place of the reason: ${said}`);
	assert.equal(calls(h, false).length, 2, "the download was tried again before the helper gave up");
});

void test("when every download fails a later call fails at once with the same words and downloads nothing more", () => {
	const h = harness();

	writeFileSync(join(h.control, "download-fails"), "");
	let first = "";

	try {
		doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	} catch (error) {
		first = error instanceof Error ? error.message : String(error);
	}

	assert.match(first, /the door's packages could not be downloaded/, "the first failure names the download");
	assert.equal(calls(h, false).length, 2, "the first call makes both tries");
	let second = "";

	try {
		doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	} catch (error) {
		second = error instanceof Error ? error.message : String(error);
	}

	assert.equal(second, first, "the later call fails with the same words");
	assert.equal(calls(h, false).length, 2, "the later call downloads nothing more");
	assert.equal(calls(h, true).length, 0, "and proves nothing offline");
});

void test("kept packages older than a day are fetched afresh with one try", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	ageFolder(keptFolder(h), 2 * DAY_MS);
	clearCalls(h);
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 1, "the stale kept packages are fetched afresh with one try");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-2\n", "the fresh fetch replaces the kept packages");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-2\n", "and the copy handed back holds them");
	assert.ok(Date.now() - statSync(keptFolder(h)).mtimeMs < DAY_MS, "the kept packages are fresh again afterwards");
});

void test("kept packages older than a day are used as they are when the fresh try fails", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	const kept = keptFolder(h);

	ageFolder(kept, 2 * DAY_MS);
	writeFileSync(join(h.control, "download-fails"), "");
	clearCalls(h);
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.equal(calls(h, false).length, 1, "the fresh try is made once only");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the kept packages are used as they are");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-1\n", "and nothing replaces them");
});

void test("kept packages older than a day are used as they are when the fresh try stalls", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	ageFolder(keptFolder(h), 2 * DAY_MS);
	writeFileSync(join(h.control, "download-hangs"), "");
	clearCalls(h);
	const started = Date.now();
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.ok(Date.now() - started < 45_000, "the stalled fresh try is cut off by its time limit rather than waited out");
	assert.equal(calls(h, false).length, 1, "the fresh try is made once only");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the kept packages are used as they are");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-1\n", "and nothing replaces them");
});

void test("a refresh cut off after its download left packages behind uses the kept packages and leaves no process running", async () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	const kept = keptFolder(h);

	ageFolder(kept, 2 * DAY_MS);
	writeFileSync(join(h.control, "download-hangs-after-ready"), "");
	clearCalls(h);
	const started = Date.now();
	const env = doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.ok(Date.now() - started < 45_000, "the cut-off refresh is not waited out");
	assert.equal(calls(h, false).length, 1, "the fresh try is made once only, however far it came");
	assert.equal(readyText(env.UV_CACHE_DIR), "download-1\n", "the kept packages are used as they are");
	assert.equal(readyText(join(keptFolder(h), "cache")), "download-1\n", "and the cut-off refresh publishes nothing");
	const childPid = Number(readFileSync(join(h.control, "hang-child-pid"), "utf8"));
	let stillRunning = alive(childPid);

	for (let tries = 0; stillRunning && tries < 20; tries++) {
		await pause(100);
		stillRunning = alive(childPid);
	}

	if (stillRunning) {
		try {process.kill(childPid, "SIGKILL");} catch { /* already gone */ }
	}

	assert.equal(stillRunning, false, "the process the cut-off refresh left behind is not running");
});

void test("a download removes kept folders of other pins older than thirty days and leaves younger ones", () => {
	const h = harness();
	const oldFolder = join(h.cacheHome, "an-old-pin");
	const youngFolder = join(h.cacheHome, "a-young-pin");

	mkdirSync(join(oldFolder, "cache"), { recursive: true });
	writeFileSync(join(oldFolder, "cache", "door-kit-ready"), "old\n");
	ageFolder(oldFolder, 31 * DAY_MS);
	mkdirSync(join(youngFolder, "cache"), { recursive: true });
	writeFileSync(join(youngFolder, "cache", "door-kit-ready"), "young\n");
	const staleFill = join(h.cacheHome, ".fill-leftover");
	const freshFill = join(h.cacheHome, ".fill-running");

	mkdirSync(join(staleFill, "cache"), { recursive: true });
	writeFileSync(join(staleFill, "cache", "door-kit-ready"), "a killed check's fill\n");
	ageFolder(staleFill, 2 * DAY_MS);
	mkdirSync(join(freshFill, "cache"), { recursive: true });
	writeFileSync(join(freshFill, "cache", "door-kit-ready"), "a running check's fill\n");

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.ok(!existsSync(oldFolder), "the kept folder of another pin older than thirty days is removed by the download");
	assert.ok(existsSync(join(youngFolder, "cache", "door-kit-ready")), "a younger kept folder of another pin stands");
	assert.ok(!existsSync(staleFill), "a fill folder a killed check left behind is removed once it is a day old");
	assert.ok(existsSync(join(freshFill, "cache", "door-kit-ready")), "a fill folder a running check is still making stands");
});

void test("a kept folder less than a day old holds the same files after the helper uses it", () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	const before = filesUnder(keptFolder(h));

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });

	assert.deepEqual(filesUnder(keptFolder(h)), before, "using the kept packages adds no file to the kept folder");
});

/** Two doorKitEnv callers in two processes at once on one cache folder: the first download takes a second, the second four, each leaving its own ready text behind. Gives back what each caller's own copy held. */
const concurrentDownloads = async (h: Harness, first: string, second: string): Promise<[string, string]> => {
	const runner = join(dirname(h.bin), "runner.ts");

	writeFileSync(runner, [
		'import { readFileSync, writeFileSync } from "node:fs";',
		'import { join } from "node:path";',
		`import { doorKitEnv } from ${JSON.stringify(join(import.meta.dirname, "fixtures", "door-kit.ts"))};`,
		"const env = doorKitEnv({ cacheHome: process.argv[2] ?? \"\", timeoutMs: 15000 });",
		"writeFileSync(process.argv[3] ?? \"\", readFileSync(join(env.UV_CACHE_DIR, \"door-kit-ready\"), \"utf8\"));",
		"",
	].join("\n"));

	const runOne = (label: string, sleep: number): Promise<string> =>
		new Promise((resolve, reject) => {
			const out = join(dirname(h.bin), `${label}.txt`);

			const child = spawn(process.execPath, [runner, h.cacheHome, out], {
				env: { ...process.env, DOOR_KIT_UV_SLEEP: String(sleep), DOOR_KIT_UV_READY: `${label}\n` },
				stdio: ["ignore", "pipe", "pipe"],
			});

			let said = "";

			child.stdout.on("data", (chunk: Buffer) => { said += chunk.toString(); });
			child.stderr.on("data", (chunk: Buffer) => { said += chunk.toString(); });
			child.on("error", reject);
			child.on("exit", (code) => {
				if (code === 0) {resolve(readFileSync(out, "utf8"));} else {reject(new Error(`the ${label} caller failed: ${said}`));}
			});
		});

	return Promise.all([runOne(first, 1), runOne(second, 4)]);
};

void test("two test files that find nothing kept both download, and the first to publish wins while the other uses its own", async () => {
	const h = harness();
	const [firstOwn, secondOwn] = await concurrentDownloads(h, "first", "second");

	assert.equal(firstOwn, "first\n", "the first caller runs on its own download");
	assert.equal(secondOwn, "second\n", "the second caller runs on its own download");
	assert.equal(readyText(join(keptFolder(h), "cache")), "first\n", "the first publisher's folder stands kept and the later publish does not replace it");
});

void test("two test files refreshing the same stale kept folder: the first to publish wins and the other uses its own", async () => {
	const h = harness();

	doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 });
	ageFolder(keptFolder(h), 2 * DAY_MS);
	const [firstOwn, secondOwn] = await concurrentDownloads(h, "refreshed-first", "refreshed-second");

	assert.equal(firstOwn, "refreshed-first\n", "the first caller runs on its own fresh download");
	assert.equal(secondOwn, "refreshed-second\n", "the second caller runs on its own fresh download");
	assert.equal(readyText(join(keptFolder(h), "cache")), "refreshed-first\n", "the first fresh folder stands kept and the later refresh does not replace it");
});

void test("when every download try stalls the error says the packages could not be downloaded and names the timeout", () => {
	const h = harness();

	writeFileSync(join(h.control, "download-hangs"), "");

	assert.throws(
		() => doorKitEnv({ cacheHome: h.cacheHome, timeoutMs: 5000 }),
		/the door's packages could not be downloaded: [^\n]*(timed out|ETIMEDOUT)/i,
		"the stalled tries are named as timed out, not hidden behind a progress line",
	);
	assert.equal(calls(h, false).length, 2, "the stalled download was tried again before the helper gave up");
});
