/**
 * One stand-in Mac with the Gemini bridge on it, for the behavioural tests of
 * what the Factory's pinned bridge settings do: the real
 * @estebanforge/pi-antigravity-bridge 1.23.12 from the tarball this folder keeps,
 * a stub `agy` that plays scripted ACP turns, and a scratch HOME and pi agent
 * folder so nothing touches the person's own pi or plan.
 *
 * The tarball is the exact npm artifact install pins (GEMINI_BRIDGE in
 * bin/factory_core/addons.py), unpacked once for a test file instead of fetched; its
 * README records where it came from and its hash. The bridge's three dependencies are
 * outside services to these tests, so deps/ holds the small stand-ins for them:
 * the tests never open a dialog, bridge a pi tool to agy, or delegate through
 * AskAntigravity, so those pieces only have to load.
 *
 * Each `run` starts the Factory's Manager pi (commands/pi, the pinned Manager
 * set, as project-manager/start runs it) with PI_CODING_AGENT_DIR naming this
 * scratch folder as the Managers' folder, the bridge installed there as a
 * package exactly where install puts it, the stub agy ahead on PATH, and the
 * model antigravity/gemini-helium at the thinking level the run names. That is
 * the Manager pane seam: no -e, no Archon. The turn the stub plays is the JSON
 * `turn` describes; what pi and the stub did is read back from the events pi
 * printed, the files on disk and the stub's log.
 *
 * No Archon Run runs here. Inside a Run node Archon's own tools replace the
 * bridge's shadow tools, so every agy command would run twice (fac-as77.99.1);
 * the bridge is Managers-only, so a Run test would prove the wrong seam.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { once } from "./once.ts";
import { scratchDir } from "./scratch.ts";

const repoRoot = join(import.meta.dirname, "..", "..");

/** The bridge version install pins, and the tarball this folder keeps of it. */
const bridgeVersion = "1.23.12";
const bridgeTarball = join(import.meta.dirname, "antigravity", `pi-antigravity-bridge-${bridgeVersion}.tgz`);

/** The bridge's pi package source at the pin, as the Managers' folder names it. */
const bridgeSource = `npm:@estebanforge/pi-antigravity-bridge@${bridgeVersion}`;

/** pi-soft-delete, the Human's package, as the tests load it beside the bridge. */
const softDeleteTarball = join(import.meta.dirname, "antigravity", "pi-soft-delete-0.1.0.tgz");

/** The model the bridge registers for Gemini Helium, and the one the tests run.
 * The bridge collapses agy's gemini-helium tiers to this one id, with the tiers
 * as its thinking levels, so the xhigh the person wants is a thinking level of
 * it, set by a Chain entry or `--thinking`, not part of the id. pi's own command
 * line resolves the suffixed tier name, but Archon's provider looks the id up
 * exactly and rejects it, which is why the tests name the registered id. */
const helium = "antigravity/gemini-helium";

/** The JSON values a turn script or a parsed event can hold. */
export type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed JSON record, which a test reads field by field. */
export type JsonRecord = { [key: string]: JsonValue };

/** Whether a value parsed as JSON is a record the caller can read fields from. */
export const isRecord = (value: unknown): value is JsonRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a field of a parsed record is text. */
export const isString = (value: JsonValue | undefined): value is string => typeof value === "string";

/** One native tool call the stub agy makes, with agy's argument names. */
export type NativeCall = { tool: string; args: JsonRecord };

/** The turn the stub agy plays: text to stream, native calls to make, or a turn that goes silent. */
export type Turn = { text?: string; calls?: Array<NativeCall>; silent?: boolean; stream?: { chunks: number; intervalMs: number } };

/** One assistant message pi ended, as a test reads its outcome. */
export type AssistantEnd = { stopReason: string; errorMessage?: string; text: string };

/** One tool execution pi ended, as a test reads its outcome. */
export type ToolEnd = { toolName: string; isError: boolean; text: string };

/** The result of one pi session. */
export type PiRun = {
	status: number | null;
	assistantEnds: Array<AssistantEnd>;
	toolEnds: Array<ToolEnd>;
	stdout: string;
	stderr: string;
};

/** What one pi session is given beyond the turn. */
export type RunOptions = {
	tools?: string;
	thinking?: string;
	extensions?: Array<string>;
	tmpDir?: string;
	/** A bridge cap of this many minutes lasts `ms` instead: the bridge takes none under a minute. */
	shortCap?: { minutes: number; ms: number };
};

/** One stand-in Mac: its scratch folder, its pi agent folder, its stub agy and the log both write. */
export type AntigravityMac = {
	dir: string;
	home: string;
	stubLog: string;
	/** pi-soft-delete's extension file, unpacked on this stand-in Mac. */
	softDeleteExtension: string;
	/** Write the bridge's config.json, as install would from the shipped file. */
	writeConfig: (config: JsonRecord) => void;
	/** Run one pi session with the bridge loaded and the stub agy playing `turn`. */
	run: (turn: Turn, options?: RunOptions) => PiRun;
	/** List the models pi offers with the bridge loaded, as `pi --list-models` prints them. */
	listModels: () => string;
};

/** The assistant text of a pi message_end entry, for the events parser. */
const textOf = (content: JsonValue | undefined): string => {
	if (isString(content)) {
		return content;
	}

	if (!Array.isArray(content)) {
		return "";
	}

	return content
		.flatMap((part) => {
			if (!isRecord(part)) {
				return [];
			}

			return part.type === "text" && isString(part.text) ? [part.text] : [];
		})
		.join("\n");
};

/** One JSON file as a record, failing with the file's path when it holds none. */
export const recordOf = (path: string): JsonRecord => {
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

	if (!isRecord(parsed)) {
		throw new Error(`${path} holds no JSON object`);
	}

	return parsed;
};

// The Factory's Manager pi, as project-manager/start runs it (commands/pi, the
// pinned Manager set), found beside this repo's install on this Mac: never the
// pi on PATH, whose version another install owns. The bridge tests skip when
// this Mac has none, rather than running a stranger's pi.
export const managerPi = join(homedir(), ".local", "share", "factory", "commands", "pi");

/** The bridge unpacked once for a test file; each stand-in Mac links to it instead of
 * unpacking its own copy. */
const sharedBridge = once((): string => {
	const shared = scratchDir("factory-antigravity-bridge-");
	execFileSync("tar", ["-xzf", bridgeTarball, "-C", shared, "--strip-components=1"]);
	cpSync(join(import.meta.dirname, "antigravity", "deps"), join(shared, "node_modules"), { recursive: true });

	return shared;
});

/**
 * Make one stand-in Mac and put the bridge on it. The caller's scratch
 * folder is removed when the test file ends, like every scratchDir.
 */
export const antigravityMac = (): AntigravityMac => {
	const dir = scratchDir("factory-antigravity-");
	const home = join(dir, "home");
	const agentDir = join(dir, "agent");
	const binDir = join(dir, "bin");
	const stubLog = join(dir, "agy.log");
	mkdirSync(home, { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(binDir, { recursive: true });

	const softDeleteDir = join(dir, "soft-delete");
	mkdirSync(softDeleteDir, { recursive: true });
	execFileSync("tar", ["-xzf", softDeleteTarball, "-C", softDeleteDir, "--strip-components=1"]);

	// The bridge installed where install puts it in the Managers' folder: under
	// npm/node_modules/@estebanforge/pi-antigravity-bridge, named in settings.json's
	// package list, so pi loads it as a Manager loads it, with no -e.
	const bridgePackage = join(agentDir, "npm", "node_modules", "@estebanforge", "pi-antigravity-bridge");
	mkdirSync(join(bridgePackage, ".."), { recursive: true });
	symlinkSync(sharedBridge(), bridgePackage);
	writeFileSync(join(agentDir, "settings.json"), `${JSON.stringify({ packages: [bridgeSource] })}\n`);

	const stub = join(import.meta.dirname, "antigravity", "stub-agy.mjs");
	const agy = join(binDir, "agy");
	writeFileSync(agy, `#!/bin/sh\nexec "${process.execPath}" "${stub}" "$@"\n`);
	chmodSync(agy, 0o755);

	const env: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(env)) {
		if (/^(PI_|AGY_|STUB_AGY_|FACTORY_|ARCHON_|WORKFLOW_)/.test(key) || key === "NODE_OPTIONS" || key === "BASE_BRANCH") {
			delete env[key];
		}
	}

	env.HOME = home;
	env.PATH = `${binDir}:${process.env.PATH ?? ""}`;
	env.PI_CODING_AGENT_DIR = agentDir;
	env.PI_OFFLINE = "1";
	env.PI_SKIP_VERSION_CHECK = "1";
	env.PI_TELEMETRY = "0";
	env.STUB_AGY_LOG = stubLog;

	/** One pi process in this stand-in Mac's folder, with the environment and timeout given. */
	const runPi = (args: Array<string>, piEnv: NodeJS.ProcessEnv, timeout: number) =>
		spawnSync(managerPi, args, { cwd: dir, env: piEnv, encoding: "utf8", timeout });

	const run = (turn: Turn, options: RunOptions = {}): PiRun => {
		const turnFile = join(dir, `turn-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
		writeFileSync(turnFile, JSON.stringify(turn));

		const args = [
			...(options.extensions ?? []).flatMap((extension) => ["-e", extension]),
			"--model",
			helium,
			...(options.thinking ? ["--thinking", options.thinking] : []),
			"--tools",
			options.tools ?? "read,bash",
			"--mode",
			"json",
			"-ns",
			"-nc",
			"--no-mcp",
			"-p",
			"Do the task",
		];

		const runEnv: NodeJS.ProcessEnv = { ...env, STUB_AGY_TURN: turnFile };

		if (options.tmpDir) {
			runEnv.TMPDIR = options.tmpDir;
		}

		if (options.shortCap) {
			runEnv.NODE_OPTIONS = `--import ${join(import.meta.dirname, "short-cap.mjs")}`;
			runEnv.SHORT_CAP_FROM_MS = String(options.shortCap.minutes * 60_000);
			runEnv.SHORT_CAP_TO_MS = String(options.shortCap.ms);
		}

		const result = runPi(args, runEnv, 180_000);

		const assistantEnds: Array<AssistantEnd> = [];
		const toolEnds: Array<ToolEnd> = [];

		for (const line of (result.stdout ?? "").split("\n")) {
			if (!line.startsWith("{")) {
				continue;
			}

			let event: unknown;

			try {
				event = JSON.parse(line);
			} catch {
				continue;
			}

			if (!isRecord(event)) {
				continue;
			}

			const message = event.message;

			if (event.type === "message_end" && isRecord(message) && message.role === "assistant") {
				assistantEnds.push({
					stopReason: isString(message.stopReason) ? message.stopReason : "",
					errorMessage: isString(message.errorMessage) ? message.errorMessage : undefined,
					text: textOf(message.content),
				});
			}

			if (event.type === "tool_execution_end") {
				const toolResult = event.result;
				toolEnds.push({
					toolName: isString(event.toolName) ? event.toolName : "",
					isError: event.isError === true,
					text: textOf(isRecord(toolResult) ? toolResult.content : undefined),
				});
			}
		}

		return { status: result.status, assistantEnds, toolEnds, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
	};

	const listModels = (): string => {
		const result = runPi(["--list-models"], env, 120_000);

		return `${result.stdout ?? ""}${result.stderr ?? ""}`;
	};

	return {
		dir,
		home,
		stubLog,
		softDeleteExtension: join(softDeleteDir, "extensions", "soft-delete.ts"),
		listModels,
		writeConfig: (config) => {
			mkdirSync(join(agentDir, "antigravity-bridge"), { recursive: true });
			writeFileSync(join(agentDir, "antigravity-bridge", "config.json"), `${JSON.stringify(config, null, 2)}\n`);
		},
		run,
	};
};

/** The shipped bridge settings, read from the file install merges. */
export const shippedBridgeSettings = (): JsonRecord => recordOf(join(repoRoot, "pi-agent", "antigravity-bridge.json"));
