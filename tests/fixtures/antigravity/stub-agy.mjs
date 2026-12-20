/**
 * A stand-in `agy` for the Gemini bridge tests: the Google CLI is not installed
 * on a test Mac, and a real one would spend the person's plan. It answers the
 * commands the bridge runs (`models`, `--version`, `usage`) from fixed text and
 * plays one scripted ACP turn, the way agy's `acp` server does.
 *
 * STUB_AGY_TURN names a JSON file describing the turn: {"text": "..."} streams
 * that text, {"calls": [{"tool": "run_command", "args": {...}}]} makes native
 * tool calls after it, {"stream": {"chunks": 3, "intervalMs": 10}} streams one
 * chunk every intervalMs and then ends, and {"silent": true} streams one chunk
 * and then never answers, so the bridge's silence cap has to end the turn.
 *
 * Before each native call the stub runs the PreToolUse hooks the bridge staged,
 * as agy does: it reads them from <--gemini-dir>/config/hooks.json and from
 * .agents/hooks.json under every --add-dir, feeds each hook the payload
 * {"toolCall": {"name", "args"}} on standard input, and reads the decision from
 * the last line of its output. Only an allowed call performs its action, so a
 * file the test looks for exists exactly when the bridge's gate approved the
 * call and the hook said allow.
 *
 * STUB_AGY_LOG, when set, takes one line per hook run and per tool decision, so
 * a test can read what the gate answered.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const argv = process.argv.slice(2);
const turn = process.env.STUB_AGY_TURN ? JSON.parse(readFileSync(process.env.STUB_AGY_TURN, "utf8")) : { text: "STUB-OK" };

/** One JSON-RPC frame to agy's client. */
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const respond = (id, result) => send({ jsonrpc: "2.0", id, result });
const notify = (method, params) => send({ jsonrpc: "2.0", method, params });

/** Append one line to the log, if the test asked for one. */
const note = (line) => {
	if (process.env.STUB_AGY_LOG) {appendFileSync(process.env.STUB_AGY_LOG, `${line}\n`);}
};

/** The value after one flag, or undefined. */
const flag = (name) => {
	const index = argv.indexOf(name);

	return index >= 0 ? argv[index + 1] : undefined;
};

// As agy prints them: "<slug>  <display label>" a line, the slug being the
// --model value. The bridge collapses the Gemini tiers to gemini-helium with
// a thinking toggle, and a Chain naming gemini-helium-xhigh selects that
// model's xhigh level.
const models = [
	"gemini-helium-xhigh  Gemini Helium (Xhigh)",
	"gemini-helium-high  Gemini Helium (High)",
	"gemini-helium-medium  Gemini Helium (Medium)",
	"gemini-helium-low  Gemini Helium (Low)",
	"gemini-4-hydrogen-xhigh  Gemini 4 Hydrogen (Xhigh)",
];

if (argv.includes("acp")) {
	runAcp();
} else if (argv[0] === "models") {
	process.stdout.write(`${models.join("\n")}\n`);
} else if (argv[0] === "--version" || argv[0] === "version") {
	process.stdout.write("1.5.30\n");
} else if (argv[0] === "usage") {
	process.stdout.write("{}\n");
} else {
	// Any other subcommand (auth state, update checks) succeeds quietly: the
	// bridge treats a missing answer as no information, not as a failure.
	process.exit(0);
}

/** The ACP server loop: JSON-RPC over standard input and output. */
function runAcp() {
	const geminiDir = flag("--gemini-dir");
	const addDirs = argv.flatMap((arg, index) => (arg === "--add-dir" ? [argv[index + 1]] : []));

	/** Every PreToolUse group staged for this session. */
	const hookGroups = () => {
		const files = [
			...(geminiDir ? [join(geminiDir, "config", "hooks.json")] : []),
			...addDirs.map((dir) => join(dir, ".agents", "hooks.json")),
		];

		const groups = [];

		for (const file of files) {
			if (!existsSync(file)) {continue;}

			try {
				for (const group of Object.values(JSON.parse(readFileSync(file, "utf8")))) {
					if (Array.isArray(group?.PreToolUse) && group.enabled !== false) {
						groups.push(...group.PreToolUse);
					}
				}
			} catch {
				// An unreadable staged file is agy's to ignore, as it would be there.
			}
		}

		return groups;
	};

	/** Run the hooks matching one native tool and return their decision. */
	const runHooks = (name, args) => {
		for (const group of hookGroups()) {
			const matcher = String(group?.matcher ?? "");

			if (matcher !== "" && !new RegExp(`^(?:${matcher})$`).test(name)) {continue;}

			for (const hook of group?.hooks ?? []) {
				if (hook?.type !== "command") {continue;}

				note(`hook ${name} ${hook.command}`);

				try {
					const out = execFileSync("/bin/sh", ["-c", hook.command], {
						input: JSON.stringify({ toolCall: { name, args } }),
						encoding: "utf8",
						timeout: 120_000,
					}).trim();

					note(`hook-out ${out.split("\n").filter(Boolean).pop() ?? ""}`);
					const last = out.split("\n").filter(Boolean).pop();

					if (last) {
						const decision = JSON.parse(last);

						return decision.decision === "allow" ? { allow: true } : { allow: false, reason: decision.reason ?? "denied" };
					}
				} catch (error) {
					// A hook that failed or timed out soft-passes in agy, as V3 says.
					note(`hook-error ${String(error).slice(0, 300)}`);
				}
			}
		}

		return { allow: true };
	};

	const sessionId = "stub-session";

	/** One native tool call: announce it, ask the hooks, act only on allow. */
	const nativeCall = (id, name, args) => {
		notify("session/update", {
			sessionId,
			update: { sessionUpdate: "tool_call", toolCallId: id, title: name, kind: name === "run_command" ? "execute" : "edit", status: "pending", rawInput: args },
		});
		const decision = runHooks(name, args);
		let ok = decision.allow;
		let detail = decision.reason ?? "";

		if (ok) {
			try {
				if (name === "run_command") {
					execFileSync("/bin/sh", ["-c", args.CommandLine], { cwd: args.Cwd || process.cwd(), encoding: "utf8", timeout: 60_000 });
					detail = "command ran";
				} else if (name === "create_file" || name === "write_file" || name === "write_to_file") {
					mkdirSync(dirname(args.TargetFile), { recursive: true });
					writeFileSync(args.TargetFile, args.Content ?? "");
					detail = "file written";
				} else if (name === "edit_file" || name === "replace_file_content") {
					writeFileSync(args.TargetFile, readFileSync(args.TargetFile, "utf8").replace(args.Target ?? "", args.Replacement ?? ""));
					detail = "file edited";
				}
			} catch (error) {
				ok = false;
				detail = String(error).slice(0, 300);
			}
		}

		notify("session/update", {
			sessionId,
			update: { sessionUpdate: "tool_call_update", toolCallId: id, status: ok ? "completed" : "failed", rawOutput: detail },
		});
		note(`tool ${name} ${ok ? "ran" : "denied"} ${detail}`);
	};

	let buffer = "";
	process.stdin.setEncoding("utf8");
	process.stdin.on("data", (chunk) => {
		buffer += chunk;
		let newline = buffer.indexOf("\n");

		while (newline >= 0) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");

			if (!line.trim()) {continue;}

			let message;

			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}

			if (message.method === "initialize") {
				respond(message.id, { protocolVersion: 1, agentCapabilities: {} });
			} else if (message.method === "session/new") {
				respond(message.id, { sessionId });
			} else if (message.method === "session/load" || message.method === "session/set_config_option") {
				respond(message.id, {});
			} else if (message.method === "session/prompt") {
				if (turn.silent) {
					notify("session/update", { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "working" } } });
					note("silent");
					continue;
				}

				if (turn.stream) {
					void (async () => {
						for (let chunk = 0; chunk < (turn.stream.chunks ?? 0); chunk++) {
							notify("session/update", { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `chunk${chunk} ` } } });
							await new Promise((resolve) => {
								setTimeout(resolve, turn.stream.intervalMs ?? 0);
							});
						}

						note("streamed");
						respond(message.id, { stopReason: "end_turn" });
					})();

					continue;
				}

				if (turn.text) {
					notify("session/update", { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: turn.text } } });
				}

				for (const [index, call] of (turn.calls ?? []).entries()) {nativeCall(`call-${index}`, call.tool, call.args);}

				respond(message.id, { stopReason: "end_turn" });
			} else if (message.method === "session/cancel") {
				note("cancel");
			} else if (message.id !== undefined) {
				respond(message.id, {});
			}
		}
	});
}
