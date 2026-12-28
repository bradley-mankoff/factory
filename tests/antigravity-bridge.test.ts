/**
 * The Gemini bridge behaves as the Factory's pinned settings intend in a Manager
 * pane (fac-as77.98). These tests run the real @estebanforge/pi-antigravity-bridge
 * 1.23.12 under the Factory's Manager pi, installed in a scratch Managers' folder
 * exactly where install puts it, with a stub agy, so each one fails when the
 * bridge misbehaves rather than when a string in a config file changes: agy's
 * native calls reach pi exactly once as shadow bash, write and edit calls, a
 * Manager's own extension sees the shadow bash call before agy runs it, write
 * and edit follow the session's own tools, and a silent agy turn ends inside
 * the silence cap while a turn that keeps producing output is not cut.
 *
 * No Archon Run runs here: inside a Run node Archon's own tools replace the
 * bridge's shadow tools, so every agy command would run twice (fac-as77.99.1).
 * The bridge is for Managers only, so the Manager pane is the seam.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { antigravityMac, managerPi, shippedBridgeSettings } from "./fixtures/antigravity-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** Runs a bridge test only where the Factory's Manager pi is installed: a Mac without it
 * has no Manager pane to run, so the test skips rather than failing to spawn one. */
const managerTest = (name: string, run: () => void): void => {
	void test(name, { skip: existsSync(managerPi) ? false : "the Factory's Manager pi is not installed on this Mac" }, run);
};

void managerTest("the Managers' pi lists Gemini Helium at the xhigh thinking level", () => {
	const mac = antigravityMac();

	mac.writeConfig(shippedBridgeSettings());

	// The bridge collapses agy's gemini-helium tiers to one model whose thinking
	// levels are those tiers, so the xhigh the person wants is a thinking level
	// of antigravity/gemini-helium, not part of its id. The suffixed id pi's
	// command line also resolves is a custom id with a warning, never the
	// registered model, so the pin names the registered id at xhigh here.

	assert.match(mac.listModels(), /antigravity\s+gemini-helium\b/, "the bridge lists Gemini Helium with a thinking toggle");

	const count = join(mac.dir, "count.txt");

	const run = mac.run(
		{ text: "working", calls: [{ tool: "run_command", args: { CommandLine: `echo ran >> ${count}` } }] },
		{ thinking: "xhigh" },
	);

	assert.equal(run.status, 0, run.stderr || run.stdout);
	assert.equal(readFileSync(count, "utf8"), "ran\n", "the command ran once at xhigh");
	assert.match(run.stdout, /"provider":"antigravity"/, "the bridge provider spent the turn");
	assert.match(run.stdout, /"model":"gemini-helium"/, "the turn ran on the registered Gemini Helium model");
	assert.match(run.stdout, /"thinkingLevel":"xhigh"/, "the turn ran at the xhigh thinking level");
});

void managerTest("in a Manager pane agy's run_command reaches pi as a bash call exactly once", () => {
	const mac = antigravityMac();

	mac.writeConfig(shippedBridgeSettings());
	const count = join(mac.dir, "count.txt");
	const run = mac.run({ text: "working", calls: [{ tool: "run_command", args: { CommandLine: `echo ran >> ${count}` } }] });

	assert.equal(run.status, 0, run.stderr || run.stdout);
	assert.equal(readFileSync(count, "utf8"), "ran\n", "the appended line appears once");
	assert.match(readFileSync(mac.stubLog, "utf8"), /tool run_command ran/, "the stub agy ran the command once");
	assert.deepEqual(
		run.toolEnds.filter((end) => end.toolName === "bash" && end.isError),
		[],
		`the shadow bash call is allowed: ${JSON.stringify(run.toolEnds)}`,
	);
	assert.match(run.toolEnds.map((end) => end.text).join("\n"), /No local execution happened/, "the shadow bash answers without running locally");
});

void managerTest("with the gate's fallback at ask, a headless turn denies the native call, which is why the pin allows", () => {
	const mac = antigravityMac();

	mac.writeConfig({ ...shippedBridgeSettings(), approvals: { gateMode: "shadow", mode: "ask" } });
	const target = join(mac.dir, "target.txt");
	writeFileSync(target, "work in progress\n");
	const run = mac.run({ text: "deleting", calls: [{ tool: "run_command", args: { CommandLine: `rm ${target}` } }] });

	assert.equal(existsSync(target), true, "nothing can answer an ask headlessly, so agy's rm did not run");
	assert.match(run.toolEnds.map((end) => end.text).join("\n"), /no UI to approve run_command \(headless\)/);
});

void managerTest("a Manager session without write and edit denies agy's create_file and edit_file", () => {
	const mac = antigravityMac();

	mac.writeConfig(shippedBridgeSettings());

	const target = join(mac.dir, "created.txt");
	writeFileSync(target, "one\n");

	const run = mac.run(
		{
			text: "writing",
			calls: [
				{ tool: "create_file", args: { TargetFile: target, Content: "from agy" } },
				{ tool: "edit_file", args: { TargetFile: target, Target: "one", Replacement: "two" } },
			],
		},
		{ tools: "read,bash" },
	);

	assert.equal(readFileSync(target, "utf8"), "one\n", "neither create_file nor edit_file ran without pi's write and edit tools");
	const ends = run.toolEnds.map((end) => end.text).join("\n");
	assert.match(ends, /Tool write not found/);
	assert.match(ends, /Tool edit not found/);
	const log = readFileSync(mac.stubLog, "utf8");
	assert.match(log, /tool create_file denied/, "the gate denied the create");
	assert.match(log, /tool edit_file denied/, "the gate denied the edit");
});

void managerTest("a Manager session with write and edit allows agy's create_file and edit_file exactly once each", () => {
	const mac = antigravityMac();

	mac.writeConfig(shippedBridgeSettings());

	const target = join(mac.dir, "created.txt");

	const run = mac.run(
		{
			text: "writing",
			calls: [
				{ tool: "create_file", args: { TargetFile: target, Content: "one" } },
				{ tool: "edit_file", args: { TargetFile: target, Target: "one", Replacement: "two" } },
			],
		},
		{ tools: "read,bash,write,edit" },
	);

	assert.equal(readFileSync(target, "utf8"), "two", "agy wrote the file and then edited it once");
	assert.deepEqual(
		run.toolEnds.filter((end) => end.isError),
		[],
		`the shadow write and edit are allowed: ${JSON.stringify(run.toolEnds)}`,
	);
	const log = readFileSync(mac.stubLog, "utf8");
	assert.equal(log.match(/^tool create_file ran/mg)?.length, 1, "agy's create ran exactly once");
	assert.equal(log.match(/^tool edit_file ran/mg)?.length, 1, "agy's edit ran exactly once");
});

/** The cap the two silence tests set. The shipped 15 minutes are too long to wait for, and the bridge
 * takes no cap under one, so this one lasts three seconds here (tests/fixtures/short-cap.mjs). It is
 * no whole minute, so no other timer of pi or the bridge has its length; the bridge rounds it to 1m
 * in what it says. */
const shortCap = { minutes: 1.25, ms: 3000 };

void managerTest("a silent agy turn ends with an error inside the silence cap, not after a whole-turn cap", () => {
	// turnTimeoutMin stays off, so only the silence cap can end this.
	const mac = antigravityMac();

	mac.writeConfig({ ...shippedBridgeSettings(), inactivityTimeoutMin: shortCap.minutes });
	const started = Date.now();
	const run = mac.run({ silent: true }, { shortCap });
	const elapsed = Date.now() - started;
	const last = run.assistantEnds.at(-1);

	assert.equal(last?.stopReason, "error", `the silent turn ended with an error: ${JSON.stringify(last)}`);
	assert.match(last?.errorMessage ?? "", /stalled for 1m with no output/, "the silence cap ended it");
	assert.ok(elapsed < 60_000, `it ended at the shortened cap: ${elapsed}ms`);
});

void managerTest("a turn that keeps producing output is not cut by a silence cap or a whole-turn cap", () => {
	// 13 chunks at 300ms is 3.9s of output, longer than the silence cap: every chunk refreshes the
	// silence guard, so the turn completes. A whole-turn cap of the same length would cut it, and
	// the shipped file sets none.
	const mac = antigravityMac();

	mac.writeConfig({ ...shippedBridgeSettings(), inactivityTimeoutMin: shortCap.minutes, turnTimeoutMin: 0 });
	const run = mac.run({ stream: { chunks: 13, intervalMs: 300 } }, { shortCap });
	const last = run.assistantEnds.at(-1);

	assert.notEqual(last?.stopReason, "error", `the turn that kept producing output completed: ${JSON.stringify(last)}`);
	assert.match(last?.text ?? "", /chunk12/, "the last chunk arrived");
	assert.doesNotMatch(last?.errorMessage ?? "", /stalled|deadline|timeout/, "no cap ended the turn");
});

void test("the shipped silence cap is 15 minutes with no whole-turn cap", () => {
	const settings = shippedBridgeSettings();

	assert.equal(settings.inactivityTimeoutMin, 15, "the silence cap is 15 minutes");
	assert.equal(settings.turnTimeoutMin, 0, "no whole-turn cap, so a turn that keeps producing output is not cut");
});

void managerTest("agy's native rm reaches pi-soft-delete as a bash call, which archives the file before agy deletes it", () => {
	const mac = antigravityMac();

	mac.writeConfig(shippedBridgeSettings());
	// A target outside the session's working folder is the case the archive is
	// for; it gets its own scratch folder, beside the Mac's.
	const victim = join(scratchDir("factory-antigravity-victim-"), "victim");
	const file = join(victim, "file.txt");
	mkdirSync(victim, { recursive: true });
	writeFileSync(file, "precious work\n");
	// pi-soft-delete leaves targets in a temporary folder alone, and this Mac's
	// scratch folder is one; the child gets a TMPDIR of its own so the file it
	// deletes is an ordinary file, as a Manager's project files are.
	const childTmp = join(mac.dir, "child-tmp");
	mkdirSync(childTmp, { recursive: true });

	const run = mac.run(
		{ text: "deleting", calls: [{ tool: "run_command", args: { CommandLine: `rm -rf ${victim}` } }] },
		{ extensions: [mac.softDeleteExtension], tmpDir: childTmp },
	);

	assert.equal(run.status, 0, run.stderr || run.stdout);
	assert.equal(existsSync(victim), false, "agy's rm ran after pi allowed the bash call");
	const archiveRoot = join(mac.home, ".local", "share", "soft-delete");
	const archives = existsSync(archiveRoot) ? readdirSync(archiveRoot) : [];
	assert.equal(archives.length, 1, `one archive: ${archives.join(", ")}\n${run.stderr.slice(-2000)}`);
	const archive = join(archiveRoot, archives[0]);
	assert.match(readFileSync(join(archive, "note.md"), "utf8"), /rm\.recursive-force-outside-cwd/, "the note names the rule");
	assert.equal(readFileSync(join(archive, "files", file.slice(1)), "utf8"), "precious work\n", "the file's content is kept");
});
