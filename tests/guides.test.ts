/**
 * Which playbooks and guides a build's builder opened (fac-as77.195.3): project-manager/record.ts
 * noting each opening in the record, and `factory guides` listing each build with what its
 * builder opened.
 *
 * The recorder is judged at the seam the Bead names: loaded into a stand-in pi and fed stand-in
 * pi events, then read back from the record it wrote. Every write the recorder makes runs to its
 * end before its handler returns, so a read straight after an event sees what the event wrote.
 * The command is judged as a separate program on a record written through bin/record's own verbs,
 * the way the days' builds stand there.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const root = path.resolve(import.meta.dirname, "..");
const factory = path.join(root, "bin", "factory");
const recordBin = path.join(root, "bin", "record");

/** An installed layout on a scratch Mac: two versions of the Factory, one link naming the version
 * in use, and the lasting prompts folder linking to it, as install lays them out. The recorder is
 * imported from the version in use, so it reads its folders through who.ts's factoryRoot exactly
 * as a Run's recorder does — never from this checkout, where a scratch folder would race every
 * other test that lists the repo's files. */
type Layout = { record: string; lastingGuides: string; versionGuides: string; olderGuides: string };

function installLayout(machine: Machine): Layout {
	const factoryDir = path.join(machine.home, ".local", "share", "factory");
	const inUse = path.join(factoryDir, "versions", "a");
	const older = path.join(factoryDir, "versions", "b");
	const lastingGuides = path.join(factoryDir, "prompts", "guides");
	const versionGuides = path.join(inUse, "prompts", "guides");
	const olderGuides = path.join(older, "prompts", "guides");

	for (const folder of [path.join(inUse, "project-manager"), path.join(inUse, "bin"), versionGuides, olderGuides]) {fs.mkdirSync(folder, { recursive: true });}

	for (const name of ["record.ts", "who.ts"]) {fs.copyFileSync(path.join(root, "project-manager", name), path.join(inUse, "project-manager", name));}

	fs.copyFileSync(recordBin, path.join(inUse, "bin", "record"));
	fs.symlinkSync(path.join(root, "bin", "factory_core"), path.join(inUse, "bin", "factory_core"));
	fs.symlinkSync("a", path.join(factoryDir, "versions", "in-use"));
	fs.symlinkSync(path.join("versions", "in-use", "prompts"), path.join(factoryDir, "prompts"));
	fs.chmodSync(path.join(inUse, "bin", "record"), 0o755);

	return { record: path.join(inUse, "project-manager", "record.ts"), lastingGuides, versionGuides, olderGuides };
}

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a parsed value before the test reads it as a record. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a parsed row list before the test reads its rows. */
function isRecordList(value: unknown): value is Array<JsonRecord> {
	return Array.isArray(value) && value.every(isRecord);
}

/** A guard that checks the loaded recorder module before the test installs it into a stand-in pi. */
function isRecorderModule(value: unknown): value is { default: (pi: FakePi) => void } {
	return typeof value === "object" && value !== null && "default" in value && typeof value.default === "function";
}

/** One temporary Mac: a home whose record is the only store a session or command here can reach,
 * a project folder to run in, and the shared Archon stand-in answering from its runs file. */
type Machine = { dir: string; home: string; project: string; standin: string; db: string };

function makeMachine(): Machine {
	const dir = fs.realpathSync(scratchDir("factory-guides-"));
	const home = path.join(dir, "home");
	const project = path.join(dir, "project");
	const standin = path.join(dir, "standin");
	fs.mkdirSync(project, { recursive: true });
	fs.mkdirSync(standin, { recursive: true });
	fs.copyFileSync(path.join(root, "tests", "fixtures", "stand-in-archon.py"), path.join(standin, "archon"));
	fs.chmodSync(path.join(standin, "archon"), 0o755);
	// The Workflow and Bead the recorder reads from Archon, as the real command answers them.
	fs.writeFileSync(
		path.join(standin, "runs.json"),
		JSON.stringify([{ id: "run-guides-1", workflow_name: "factory-build", user_message: "pane · fac-as77.195.3", status: "running", working_path: project }]),
	);

	return { dir, home, project, standin, db: path.join(home, ".local", "share", "factory", "record.db") };
}

/** The environment a record write or a factory read gets on this Mac. */
function environment(machine: Machine): NodeJS.ProcessEnv {
	return {
		...process.env,
		HOME: machine.home,
		STAND_INS: machine.standin,
		PATH: [machine.standin, path.join(root, "bin"), process.env.PATH ?? ""].join(":"),
	};
}

/** Deletes one test's temporary Mac. */
function removeMachine(machine: Machine): void {
	fs.rmSync(machine.dir, { recursive: true, force: true });
}

/** The guide openings in the record, oldest first, as the recorder wrote them. */
function openings(machine: Machine): Array<JsonRecord> {
	if (!fs.existsSync(machine.db) || !fs.statSync(machine.db).isFile()) {return [];}

	const store = new DatabaseSync(machine.db, { readOnly: true });

	try {
		const rows: unknown = store.prepare("SELECT session_id, guide, via, at FROM guide_openings ORDER BY at, guide").all().map((row) => ({ ...row }));

		if (!isRecordList(rows)) {throw new Error("the guide openings are not a list of records");}

		return rows;
	} catch {
		return [];
	} finally {
		store.close();
	}
}

/** The one opening row for a guide, failing the test naming it when there is none. */
function openingRow(machine: Machine, guide: string): JsonRecord {
	const row = openings(machine).find((each) => each.guide === guide);

	assert.ok(row, `the record holds no opening of ${guide}`);

	return row;
}

type Handler = (...args: Array<unknown>) => void;

type FakePi = {
	on: (event: string, handler: Handler) => void;
	events: { on: (event: string, handler: Handler) => void };
	handlers: Map<string, Array<Handler>>;
};

/** A stand-in pi that records the handlers an extension registers, and the bus events beside them. */
function makePi(): FakePi {
	const handlers = new Map<string, Array<Handler>>();

	const on = (event: string, handler: Handler): void => {
		const list = handlers.get(event) ?? [];

		list.push(handler);
		handlers.set(event, list);
	};

	return { on, events: { on }, handlers };
}

/** The fake context one stand-in conversation is handed: its folder, its session id and model. */
function fakeCtx(machine: Machine, sessionId: string) {
	return {
		cwd: machine.project,
		model: { provider: "reply-test", id: "reply" },
		thinkingLevel: "off",
		sessionManager: {
			getSessionId: () => sessionId,
			getEntries: () => [],
			getBranch: () => [],
		},
	};
}

/** Puts one set of environment variables in place for a recorder load and its events, and
 * takes the old ones back after, so no test reads another test's Run. */
async function withRecorderEnv(machine: Machine, extra: Record<string, string | undefined>, run: () => Promise<void>): Promise<void> {
	const keys = ["HOME", "WORKFLOW_ID", "ARCHON_NODE_EXECUTION", "FACTORY_RUN_PID", "PATH", "STAND_INS"] as const;
	const previous = new Map(keys.map((key) => [key, process.env[key]]));
	const env = environment(machine);

	for (const key of keys) {delete process.env[key];}

	Object.assign(process.env, { HOME: env.HOME, PATH: env.PATH, STAND_INS: env.STAND_INS });

	for (const [key, value] of Object.entries(extra)) {
		if (value === undefined) {delete process.env[key];}
		else {process.env[key] = value;}
	}

	try {
		await run();
	} finally {
		for (const key of keys) {
			const value = previous.get(key);

			if (value === undefined) {delete process.env[key];}
			else {process.env[key] = value;}
		}
	}
}

/** The recorder loaded into a stand-in pi, its handlers ready to be fed events for one session.
 * It is imported from the scratch Mac's installed layout, not from this checkout. */
async function recorderUnderTest(machine: Machine, sessionId: string, layout: Layout) {
	const pi = makePi();
	const loaded: unknown = await import(pathToFileURL(layout.record).href);

	if (!isRecorderModule(loaded)) {throw new Error("the recorder does not export its install function");}

	loaded.default(pi);

	const ctx = fakeCtx(machine, sessionId);

	const fire = (event: string, payload: JsonRecord): void => {
		for (const handler of pi.handlers.get(event) ?? []) {handler(payload, ctx);}
	};

	return { fire };
}

/** One tool result as pi hands it to an extension: the tool, what it was given, what it answered. */
function toolResult(toolName: string, input: Record<string, string>, text: string, isError: boolean = false) {
	return { toolName, input, content: [{ type: "text", text }], isError };
}

/** Writes one guide file with the first line a later opening is judged by. */
function writeGuide(folder: string, name: string, firstLine: string): string {
	fs.mkdirSync(folder, { recursive: true });
	const file = path.join(folder, name);

	fs.writeFileSync(file, `${firstLine}\n\nThe rest of the guide.\n`);

	return file;
}

void test("the recorder notes a builder conversation's start, each playbook and guide it opened and how, once only, and nothing else it was shown", async () => {
	const machine = makeMachine();
	const layout = installLayout(machine);
	const fault = "playbook-fault.md";
	const faultLine = "# Playbook: mend a fault (test copy)";
	const tidyLine = "# Playbook: tidy up (test copy)";
	const dataLine = "# Playbook: change data (test copy)";
	const moduleLine = "# Module design (test copy)";
	const instructionsLine = "# Playbook: agent instructions (test copy)";
	writeGuide(layout.versionGuides, fault, faultLine);
	writeGuide(layout.versionGuides, "playbook-tidy-up.md", tidyLine);
	writeGuide(layout.versionGuides, "playbook-data.md", dataLine);
	writeGuide(layout.versionGuides, "module-design.md", moduleLine);
	const oldVersionGuide = writeGuide(layout.olderGuides, "playbook-agent-instructions.md", instructionsLine);
	// A project of its own holding a like-named file with the very same first line.
	const projectGuides = path.join(machine.project, "prompts", "guides");
	writeGuide(projectGuides, fault, faultLine);

	try {
		await withRecorderEnv(machine, { WORKFLOW_ID: "run-guides", ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }), FACTORY_RUN_PID: undefined }, async () => {
			const { fire } = await recorderUnderTest(machine, "sess-work", layout);

			fire("session_start", {});

			const noted = openings(machine).find((row) => row.guide === "");
			assert.ok(noted, "the record noted the builder conversation's start");
			assert.equal(noted.session_id, "sess-work");
			assert.notEqual(noted.at, "", "the note carries when openings began to be noted");

			// The reading tool, at the lasting path the work page names, through its links.
			fire("tool_result", toolResult("read", { path: path.join(layout.lastingGuides, fault) }, `${faultLine}\n\nThe rest of the guide.`));
			const opened = openingRow(machine, fault);
			assert.equal(opened.session_id, "sess-work", "the opening names its conversation");
			assert.equal(opened.via, "read", "the opening says it was the reading tool");
			assert.notEqual(opened.at, "", "the opening carries when it first happened");

			// A second opening, by shell this time, changes nothing.
			fire("tool_result", toolResult("bash", { command: `cat ${path.join(layout.lastingGuides, fault)}` }, `${faultLine}\n\nThe rest of the guide.`));
			const faults = openings(machine).filter((row) => row.guide === fault);
			assert.equal(faults.length, 1, "a second opening is still one row");
			assert.equal(faults[0]?.via, "read", "the first opening stands");
			assert.equal(faults[0]?.at, opened.at, "the first opening's time stands");

			// A guide inside the version in use's own folder, opened by its absolute path.
			fire("tool_result", toolResult("read", { path: path.join(layout.versionGuides, "playbook-data.md") }, `${dataLine}\n\nThe rest.`));
			assert.equal(openingRow(machine, "playbook-data.md").via, "read");

			// A playbook opened by a shell command that ends in an error after printing it:
			// the result still holds the guide, so the opening stands.
			fire("tool_result", toolResult("bash", { command: `head -5 ${path.join(layout.lastingGuides, "playbook-tidy-up.md")}; grep -n nothing ${path.join(machine.project, "README.md")}` }, `${tidyLine}\n\nThe rest of the guide.`, true));
			assert.equal(openingRow(machine, "playbook-tidy-up.md").via, "bash", "an erring shell command that printed the guide still opened it");

			// A guide inside an older version's folder, opened by a shell command.
			fire("tool_result", toolResult("bash", { command: `cat ${oldVersionGuide}` }, `${instructionsLine}\n\nThe rest of the guide.`));
			assert.equal(openingRow(machine, "playbook-agent-instructions.md").via, "bash");

			// None of these is an opening: the project's own copy, a failed read, a listing,
			// a search that names the file, and a result that does not hold the file's first line.
			fire("tool_result", toolResult("read", { path: path.join(projectGuides, fault) }, `${faultLine}\n\nThe rest of the guide.`));
			fire("tool_result", toolResult("read", { path: path.join(layout.lastingGuides, "module-design.md") }, "no such file", true));
			fire("tool_result", toolResult("bash", { command: `ls ${layout.lastingGuides}` }, "playbook-fault.md\nplaybook-tidy-up.md"));
			fire("tool_result", toolResult("bash", { command: `grep -rn "mend a fault" ${layout.lastingGuides}` }, `${path.join(layout.lastingGuides, fault)}:${faultLine}`));
			fire("tool_result", toolResult("read", { path: path.join(layout.lastingGuides, "module-design.md") }, "something else entirely"));
			assert.equal(openings(machine).find((row) => row.guide === "module-design.md"), undefined, "none of those showed an opening of module-design.md");

			// A shell command that changes into the guides folder first opens from there.
			fire("tool_result", toolResult("bash", { command: "cd ~/.local/share/factory/prompts/guides && cat module-design.md" }, `${moduleLine}\n\nThe rest.`));
			assert.equal(openingRow(machine, "module-design.md").via, "bash", "the cd form opened it by shell");

			const shown = openings(machine).filter((row) => row.guide !== "").map((row) => `${row.guide}:${row.via}`);
			assert.deepEqual(shown.sort(), ["module-design.md:bash", "playbook-agent-instructions.md:bash", "playbook-data.md:read", "playbook-fault.md:read", "playbook-tidy-up.md:bash"], "only the real openings stand, by either tool");

			fire("session_shutdown", {});
		});
	} finally {
		removeMachine(machine);
	}
});

void test("a failed write to the record breaks nothing, and the next opening is noted once the record can be written again", async () => {
	const machine = makeMachine();
	const layout = installLayout(machine);
	const faultLine = "# Playbook: mend a fault (test copy)";
	const tidyLine = "# Playbook: tidy up (test copy)";
	writeGuide(layout.versionGuides, "playbook-fault.md", faultLine);
	writeGuide(layout.versionGuides, "playbook-tidy-up.md", tidyLine);
	// The record's own path is a folder, so no write into it can land.
	fs.mkdirSync(machine.db, { recursive: true });

	try {
		await withRecorderEnv(machine, { WORKFLOW_ID: "run-guides", ARCHON_NODE_EXECUTION: JSON.stringify({ path: "work" }), FACTORY_RUN_PID: undefined }, async () => {
			const { fire } = await recorderUnderTest(machine, "sess-work", layout);

			assert.doesNotThrow(() => fire("session_start", {}), "starting the conversation did not fail on the unwritable record");
			assert.doesNotThrow(
				() => fire("tool_result", toolResult("read", { path: path.join(layout.lastingGuides, "playbook-fault.md") }, `${faultLine}\n\nThe rest.`)),
				"noting an opening did not fail the turn on the unwritable record",
			);
			assert.deepEqual(openings(machine), [], "nothing landed while the record could not be written");

			// The record can be written again: the recorder is still there, and the next
			// opening is noted, so the failed attempts above were against a live handler.
			fs.rmSync(machine.db, { recursive: true, force: true });
			fire("session_start", {});
			assert.ok(openings(machine).some((row) => row.guide === ""), "the start note lands once the record can be written");

			fire("tool_result", toolResult("read", { path: path.join(layout.lastingGuides, "playbook-tidy-up.md") }, `${tidyLine}\n\nThe rest.`));
			const tidy = openingRow(machine, "playbook-tidy-up.md");
			assert.equal(tidy.via, "read", "the opening after recovery is noted");

			assert.doesNotThrow(() => fire("session_shutdown", {}), "ending the conversation did not fail");
		});
	} finally {
		removeMachine(machine);
	}
});

/** One session row written through the store command's own writer, as a builder's conversation stands there. */
function writeSession(machine: Machine, row: Record<string, string>): void {
	const order = [
		"session_id", "kind", "pane", "project", "role", "epic", "bead", "run", "workflow", "node",
		"login", "model", "thinking_level", "pid", "pid_started", "started_at", "changed_at", "last_answer_at", "ended_at",
	];

	const result = spawnSync(recordBin, ["session", ...order.map((key) => row[key] ?? "")], { encoding: "utf8", env: environment(machine), timeout: 15_000 });

	assert.equal(result.status, 0, result.stderr);
}

/** One guide row written through the store command's own writer: an empty guide is the note that a conversation's openings are being noted. */
function writeGuideRow(machine: Machine, sessionId: string, guide: string, via: string, at: string): void {
	const result = spawnSync(recordBin, ["guide", sessionId, guide, via, at], { encoding: "utf8", env: environment(machine), timeout: 15_000 });

	assert.equal(result.status, 0, result.stderr);
}

/** A moment `hours` before now, in the record's own wording. */
function hoursAgo(hours: number): string {
	return new Date(Date.now() - hours * 3_600_000).toISOString();
}

/** The rows of one record holding a build that opened a playbook, one that opened none, one of
 * several passes, one whose openings were never noted, one too old for the week, a helper's
 * opening that is not the builder's, and a step of another Workflow. */
function recordWithBuilds(machine: Machine) {
	const at = {
		alphaOpen: hoursAgo(26),
		charlieTidy: hoursAgo(50),
		charlieModule: hoursAgo(30),
		echoOpen: hoursAgo(24 * 30),
	};

	const builder = (sessionId: string, run: string, bead: string, node: string, startedAt: string): void => {
		writeSession(machine, {
			session_id: sessionId, kind: "run-step", project: machine.project, bead, run, workflow: "factory-build", node,
			started_at: startedAt, changed_at: startedAt,
		});
	};

	// run-alpha: its builder opened one playbook by the reading tool. A helper the builder
	// sent opened another, and the spec review opened a guide: neither is the builder's.
	builder("sess-alpha", "run-alpha", "fac-test-1", "rounds.work", hoursAgo(26));
	writeGuideRow(machine, "sess-alpha", "", "", hoursAgo(26));
	writeGuideRow(machine, "sess-alpha", "playbook-fault.md", "read", at.alphaOpen);
	writeSession(machine, { session_id: "sess-alpha-helper", kind: "helper", project: machine.project, bead: "fac-test-1", run: "run-alpha", workflow: "factory-build", node: "rounds.work", started_at: hoursAgo(26), changed_at: hoursAgo(26) });
	writeGuideRow(machine, "sess-alpha-helper", "", "", hoursAgo(26));
	writeGuideRow(machine, "sess-alpha-helper", "playbook-data.md", "read", hoursAgo(25));
	writeSession(machine, { session_id: "sess-alpha-spec", kind: "run-step", project: machine.project, bead: "fac-test-1", run: "run-alpha", workflow: "factory-build", node: "spec", started_at: hoursAgo(26), changed_at: hoursAgo(26) });
	writeGuideRow(machine, "sess-alpha-spec", "module-design.md", "read", hoursAgo(25));

	// run-bravo: its builder's openings are noted, and it opened none.
	builder("sess-bravo", "run-bravo", "fac-test-2", "mend", hoursAgo(5));
	writeGuideRow(machine, "sess-bravo", "", "", hoursAgo(5));

	// run-charlie: work and the mending pass are one build, and each opened something.
	builder("sess-charlie-work", "run-charlie", "fac-test-3", "work", hoursAgo(50));
	writeGuideRow(machine, "sess-charlie-work", "", "", hoursAgo(50));
	writeGuideRow(machine, "sess-charlie-work", "playbook-tidy-up.md", "bash", at.charlieTidy);
	builder("sess-charlie-mend", "run-charlie", "fac-test-3", "mend", hoursAgo(30));
	writeGuideRow(machine, "sess-charlie-mend", "", "", hoursAgo(30));
	writeGuideRow(machine, "sess-charlie-mend", "module-design.md", "read", at.charlieModule);

	// run-delta: its builder ran before openings were noted, so what it opened is unknown.
	builder("sess-delta", "run-delta", "fac-test-4", "work", hoursAgo(10));
	writeGuideRow(machine, "sess-delta", "playbook-fault.md", "read", hoursAgo(10));

	// run-echo: too old for the week that is listed by default.
	builder("sess-echo", "run-echo", "fac-test-5", "work", at.echoOpen);
	writeGuideRow(machine, "sess-echo", "", "", at.echoOpen);
	writeGuideRow(machine, "sess-echo", "playbook-fault.md", "read", at.echoOpen);

	// A step of another Workflow is no build here.
	writeSession(machine, { session_id: "sess-other", kind: "run-step", project: machine.project, bead: "fac-test-6", run: "run-other", workflow: "factory-task", node: "work", started_at: hoursAgo(1), changed_at: hoursAgo(1) });
	writeGuideRow(machine, "sess-other", "", "", hoursAgo(1));
	writeGuideRow(machine, "sess-other", "playbook-fault.md", "read", hoursAgo(1));

	return { at };
}

/** `factory <verb>` on the temporary Mac, as a separate program. */
function factoryOn(machine: Machine, args: Array<string>) {
	return spawnSync(factory, args, { encoding: "utf8", env: environment(machine), timeout: 15_000 });
}

/** `factory guides` on the temporary Mac, as a separate program. */
function guides(machine: Machine, args: Array<string>) {
	const result = factoryOn(machine, ["guides", ...args]);

	return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

void test("factory guides lists each recent build with its Run, Bead and what its builder opened, one line a build", () => {
	const machine = makeMachine();

	try {
		const { at } = recordWithBuilds(machine);

		const listed = guides(machine, []);
		assert.equal(listed.status, 0, listed.stderr);
		assert.deepEqual(listed.stdout.trim().split("\n"), [
			"fac-test-2  run-bravo  opened none",
			"fac-test-1  run-alpha  playbook-fault.md",
			"fac-test-3  run-charlie  playbook-tidy-up.md, module-design.md",
		]);

		const asJson = guides(machine, ["--json"]);
		assert.equal(asJson.status, 0, asJson.stderr);

		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.ok(isRecord(parsed), "the JSON answer is one object");
		assert.deepEqual(parsed, {
			days: 7,
			builds: [
				{ run: "run-bravo", bead: "fac-test-2", guides: [] },
				{ run: "run-alpha", bead: "fac-test-1", guides: [{ guide: "playbook-fault.md", via: "read", at: at.alphaOpen }] },
				{
					run: "run-charlie", bead: "fac-test-3", guides: [
						{ guide: "playbook-tidy-up.md", via: "bash", at: at.charlieTidy },
						{ guide: "module-design.md", via: "read", at: at.charlieModule },
					],
				},
			],
		});
	} finally {
		removeMachine(machine);
	}
});

void test("factory guides reaches further back when told, refuses an unknown option with the usage line, and takes a span wider than the calendar", () => {
	const machine = makeMachine();

	try {
		recordWithBuilds(machine);

		const wider = guides(machine, ["--days", "40", "--json"]);
		assert.equal(wider.status, 0, wider.stderr);

		const parsed: unknown = JSON.parse(wider.stdout);

		if (!isRecord(parsed) || !isRecordList(parsed.builds)) {throw new Error("the wider answer does not hold the builds");}

		const runs = new Set(parsed.builds.map((build) => build.run));
		assert.ok(runs.has("run-echo"), "the older build is listed at forty days");
		assert.ok(!runs.has("run-delta"), "a build whose openings were never noted stays out at any span");
		assert.ok(!runs.has("run-other"), "another Workflow's step stays out");

		const widest = guides(machine, ["--days", "999999", "--json"]);
		assert.equal(widest.status, 0, widest.stderr);
		assert.ok(!widest.stderr.includes("Traceback"), "a span wider than the calendar reaches every build instead of failing");

		const costs = factoryOn(machine, ["costs", "--days", "999999", "--json"]);
		assert.equal(costs.status, 0, costs.stderr);
		assert.ok(!`${costs.stdout}${costs.stderr}`.includes("Traceback"), "costs takes the same wide span without failing");

		for (const args of [["--bogus"], ["--days"], ["--days", "soon"]]) {
			const refused = guides(machine, args);
			assert.notEqual(refused.status, 0, `${args.join(" ")} is refused`);
			assert.match(refused.stderr, /usage: factory guides \[--days <n>\] \[--json\]/, "the refusal prints the usage line");
		}
	} finally {
		removeMachine(machine);
	}
});

void test("a build whose passes fall on either side of the day limit is listed whole, and left out whole when a pass was never noted", () => {
	const machine = makeMachine();

	try {
		// run-straddle: work began just outside the week and opened a playbook there; its
		// mending pass began inside it. The week chooses the build; both passes then count.
		writeSession(machine, { session_id: "sess-straddle-work", kind: "run-step", project: machine.project, bead: "fac-test-7", run: "run-straddle", workflow: "factory-build", node: "work", started_at: hoursAgo(169), changed_at: hoursAgo(169) });
		writeGuideRow(machine, "sess-straddle-work", "", "", hoursAgo(169));
		writeGuideRow(machine, "sess-straddle-work", "playbook-fault.md", "bash", hoursAgo(169));
		writeSession(machine, { session_id: "sess-straddle-mend", kind: "run-step", project: machine.project, bead: "fac-test-7", run: "run-straddle", workflow: "factory-build", node: "mend", started_at: hoursAgo(167), changed_at: hoursAgo(167) });
		writeGuideRow(machine, "sess-straddle-mend", "", "", hoursAgo(167));

		// run-straddle-lost: the same shape, but the mending pass was never noted, so what
		// the build opened is unknown and the whole build is left out.
		writeSession(machine, { session_id: "sess-lost-work", kind: "run-step", project: machine.project, bead: "fac-test-8", run: "run-straddle-lost", workflow: "factory-build", node: "work", started_at: hoursAgo(169), changed_at: hoursAgo(169) });
		writeGuideRow(machine, "sess-lost-work", "", "", hoursAgo(169));
		writeGuideRow(machine, "sess-lost-work", "playbook-tidy-up.md", "read", hoursAgo(169));
		writeSession(machine, { session_id: "sess-lost-mend", kind: "run-step", project: machine.project, bead: "fac-test-8", run: "run-straddle-lost", workflow: "factory-build", node: "mend", started_at: hoursAgo(167), changed_at: hoursAgo(167) });

		const listed = guides(machine, []);
		assert.equal(listed.status, 0, listed.stderr);
		assert.deepEqual(listed.stdout.trim().split("\n"), ["fac-test-7  run-straddle  playbook-fault.md"]);
	} finally {
		removeMachine(machine);
	}
});

void test("a record written before openings were noted answers an empty list, its builds left out", () => {
	const machine = makeMachine();

	try {
		// The sessions table as the version before this one wrote it, with no guide_openings beside it.
		fs.mkdirSync(path.dirname(machine.db), { recursive: true });
		const store = new DatabaseSync(machine.db);
		store.exec("CREATE TABLE sessions (session_id TEXT NOT NULL, kind TEXT NOT NULL, pane TEXT NOT NULL, project TEXT NOT NULL, role TEXT NOT NULL, epic TEXT NOT NULL, bead TEXT NOT NULL, run TEXT NOT NULL, workflow TEXT NOT NULL, node TEXT NOT NULL, login TEXT NOT NULL, model TEXT NOT NULL, thinking_level TEXT NOT NULL, pid INTEGER, pid_started TEXT NOT NULL, started_at TEXT NOT NULL, changed_at TEXT NOT NULL, last_answer_at TEXT NOT NULL, ended_at TEXT NOT NULL, PRIMARY KEY (session_id))");
		store.prepare("INSERT INTO sessions (session_id, kind, pane, project, role, epic, bead, run, workflow, node, login, model, thinking_level, pid, pid_started, started_at, changed_at, last_answer_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
			.run("sess-old", "run-step", "", machine.project, "", "", "fac-test-0", "run-old", "factory-build", "work", "", "", "", 0, "", hoursAgo(2), hoursAgo(2), "", "");
		store.close();

		const asJson = guides(machine, ["--json"]);
		assert.equal(asJson.status, 0, asJson.stderr);

		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.deepEqual(parsed, { days: 7, builds: [] }, "nobody knows what that builder opened, so its build is left out");
	} finally {
		removeMachine(machine);
	}
});

void test("a Mac with no record answers an empty list", () => {
	const machine = makeMachine();

	try {
		const asJson = guides(machine, ["--json"]);
		assert.equal(asJson.status, 0, asJson.stderr);

		const parsed: unknown = JSON.parse(asJson.stdout);
		assert.deepEqual(parsed, { days: 7, builds: [] });

		const listed = guides(machine, []);
		assert.equal(listed.status, 0, listed.stderr);
		assert.equal(listed.stdout, "", "nothing is listed where no build stands in the record");
	} finally {
		removeMachine(machine);
	}
});
