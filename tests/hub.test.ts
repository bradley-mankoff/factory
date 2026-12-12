/**
 * The hub page (fac-ook.1, fac-ook.3): one read-only page on the loopback address that
 * counts what is in motion and lists each active project in roadmap order, with each Epic
 * Manager's in-progress Beads inside it. The seam is the page's own interface: HTTP on one
 * side, and the Factory's own state on the other — a scratch Mac whose projects file names
 * scratch git repos with real Beads (roots, Epics, an open Ask made by the real factory
 * command), a stand-in herdr naming Epic Manager panes standing in their Epic folders, a
 * stand-in Archon answering each registered project's Runs, every Run for a folder it has
 * not registered (the way real Archon answers there), the registered projects themselves,
 * and one Run's gets, and the files a node's model is read from (a Chains file, an Archon
 * config, a Workflow definition and a pi session). A caller reads /data.json the way the
 * page does every few seconds, and / the way a browser does; nothing here reaches inside
 * bin/hub-serve.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request } from "node:http";
import { connect, createServer } from "node:net";
import type { Server } from "node:net";
import { networkInterfaces } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = join(import.meta.dirname, "..");
const hubServe = join(repoRoot, "bin", "hub-serve");
const factoryCommand = join(repoRoot, "bin", "factory");
const pmPane = join(repoRoot, "bin", "pm-pane");

type Reply = { status: number; headers: Record<string, string | Array<string> | undefined>; body: string };

type HubNode = { id: string; state: string; duration: string | null; model: string | null };
type HubBead = {
	id: string;
	title: string;
	state: string;
	description: string;
	run: { id: string; status: string; nodes: Array<HubNode> };
};
type HubData = {
	counts: { projects: number; ems: number; runs: number };
	projects: Array<{
		project: string;
		priority: number | null;
		em_count: number;
		run_count: number;
		epic_managers: Array<{ epic: string | null; epic_title: string | null; label: string; run_count: number; beads: Array<HubBead> }>;
	}>;
};

/** The markdown the running Bead below carries, as bd holds it. */
const runningDescription = "# Heading\n\nSome **bold** text.\n\n- one\n- two\n\n<script>alert(1)</script>";

/**
 * One element of the stand-in browser document the page test below runs the page's own
 * script against: only the surface that script uses — children, text, taking a section
 * out, and a collapsible section's open flag, which opening a section by hand sets the
 * way a browser does.
 */
type PageElement = {
	children: Array<PageElement>;
	open: boolean;
	parent: PageElement | null;
	textContent: string;
	innerHTML: string;
	appendChild: (child: PageElement) => PageElement;
	remove: () => void;
};

const pageElement = (): PageElement => {
	let ownText = "";
	const element: PageElement = {
		children: [],
		open: false,
		parent: null,
		innerHTML: "",
		get textContent() {
			return ownText + element.children.map((child) => child.textContent).join("");
		},
		set textContent(text: string) {
			ownText = text;
			for (const child of element.children) {
				child.parent = null;
			}
			element.children = [];
		},
		appendChild(child) {
			child.remove();
			child.parent = element;
			element.children.push(child);

			return child;
		},
		remove() {
			if (element.parent === null) {return;}
			const at = element.parent.children.indexOf(element);
			if (at >= 0) {element.parent.children.splice(at, 1);}
			element.parent = null;
		},
	};

	return element;
};

type Mac = {
	home: string;
	standin: string;
	panes: string;
	env: NodeJS.ProcessEnv;
};

/** Run a command in a folder, failing the test with the command's own words when it refuses. */
const runOrFail = (cwd: string, command: string, args: Array<string>): string => {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });
	assert.equal(result.status, 0, `${command} ${args.join(" ")}: ${result.stderr || result.stdout}`);

	return result.stdout.trim();
};

/** A Bead in a scratch repo, handing back its id. */
const bead = (repo: string, args: Array<string>): string =>
	runOrFail(repo, "bd", ["create", "--silent", ...args]);

let mac: Mac | undefined;

/** One scratch Mac, built once for the file: the projects in roadmap-relevant states. */
const scratchMac = (): Mac => {
	if (mac) {return mac;}
	const root = scratchDir("factory-hub-");
	const home = join(root, "home");
	const standin = join(root, "bin");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(standin, { recursive: true });

	const project = (name: string, priority: number, due?: string): { repo: string; rootId: string } => {
		const repo = join(root, name);
		mkdirSync(repo, { recursive: true });
		execFileSync("git", ["init", "-q", "-b", "main", repo]);
		execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.com"]);
		execFileSync("bd", ["init", "--role", "maintainer", "--quiet"], { cwd: repo });
		const args = ["--type=epic", `--title=${name}`, "--labels=project-root", `-p=${priority}`];
		if (due) {args.push(`--due=${due}`);}
		const rootId = bead(repo, args);
		assert.match(rootId, /^[a-z][a-z0-9-]*-[a-z0-9]+$/, "bd hands back the root Bead's id");

		return { repo, rootId };
	};

	// alpha (P2) is the project in motion: an EM pane is up and two of its six Runs below
	// are running or paused; the rest count for nothing in motion.
	const alpha = project("alpha", 2);
	// beta (P0) has only an open Epic; gamma (P1, due) only an open Ask. Both still get a
	// section, ahead of alpha in roadmap order.
	const beta = project("beta", 0, "2099-01-01");
	const gamma = project("gamma", 1, "2099-06-01");
	// delta (P0) has nothing open, up or running, so it gets no section at all.
	const delta = project("delta", 0);
	// epsilon (P0, due after beta) has only a Run in motion: no EM up, no open Epic, no
	// open Ask. It still gets a section, behind beta on the due-date tiebreak between
	// two P0 projects and ahead of every P1 project.
	const epsilon = project("epsilon", 0, "2099-03-01");
	// socratic-dialogue-facilitator (P1, no due date) is in motion only because its Epic
	// Manager is up. Its 29-character name is over the line bin/pm-pane draws: the EM
	// pane name stops at 32 characters by shortening the project part and keeping the
	// Epic id whole, so the pane is named by running bin/pm-pane itself rather than by
	// joining the full project name to the Epic id.
	const socratic = project("socratic-dialogue-facilitator", 1);
	const socraticEm = execFileSync(pmPane, [socratic.repo, "fac-as77"], { encoding: "utf8" }).trim();
	assert.equal(socraticEm, "em-socratic-dialogue-fa-fac-as77", "bin/pm-pane shortens a long project part and keeps the Epic id");
	// pi-plain-voice and pi-prompt-autocorrect share the truncated label prefix
	// em-pi- : both EM panes are up, each named by running bin/pm-pane on a long
	// Epic id, and neither label alone says which project its pane leads. Their
	// working folders do: every Epic Manager starts under
	// ~/.local/share/factory/epics/<project>/<epic id>.
	const plainVoice = project("pi-plain-voice", 1);
	const plainVoiceEm = execFileSync(pmPane, [plainVoice.repo, "pi-plain-voice-9na"], { encoding: "utf8" }).trim();
	assert.equal(plainVoiceEm, "em-pi-plain-v-pi-plain-voice-9na", "bin/pm-pane truncates this long Epic Manager label to 32 characters");
	const autocorrect = project("pi-prompt-autocorrect", 1);
	const autocorrectEm = execFileSync(pmPane, [autocorrect.repo, "pi-prompt-autocorrect-9na"], { encoding: "utf8" }).trim();
	assert.equal(autocorrectEm, "em-pi--pi-prompt-autocorrect-9na", "and this one, sharing the em-pi- prefix");
	const emCwd = (name: string, epic: string): string => join(home, ".local", "share", "factory", "epics", name, epic);

	// Alpha's in-progress Beads under its Epic Manager (em-alpha-fac-99, already in
	// the panes below): one Running, one Paused, one whose Run failed two days ago
	// and never landed, and three that must not appear — one tried ten days ago, one
	// whose Run landed (its land node completed) beside the Bead left open, and one
	// failed two days ago whose Bead is closed.
	const daysAgo = (days: number): string => new Date(Date.now() - days * 86400000).toISOString();
	const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3600000).toISOString();
	const runningBead = bead(alpha.repo, ["--type=task", "--title=Running bead", `--description=${runningDescription}`]);
	const pausedBead = bead(alpha.repo, ["--type=task", "--title=Paused bead", "--description=Paused work."]);
	const stalledBead = bead(alpha.repo, ["--type=task", "--title=Stalled bead", "--description=Stalled work."]);
	const oldBead = bead(alpha.repo, ["--type=task", "--title=Old bead", "--description=Old work."]);
	const landedBead = bead(alpha.repo, ["--type=task", "--title=Landed bead", "--description=Landed work."]);
	const closedBead = bead(alpha.repo, ["--type=task", "--title=Closed bead", "--description=Closed work."]);
	runOrFail(alpha.repo, "bd", ["update", runningBead, "--claim"]);
	runOrFail(alpha.repo, "bd", ["update", pausedBead, "--claim"]);
	runOrFail(alpha.repo, "bd", ["close", closedBead]);
	// Alpha's Epic Manager pane stands in this Epic's folder, so the page heads
	// its section with this Bead's title, read from alpha's Beads by the folder's
	// Epic id — never with the id itself.
	const alphaEpic = bead(alpha.repo, ["--type=epic", "--title=Alpha Epic Title", `--parent=${alpha.rootId}`]);

	bead(beta.repo, ["--type=epic", "--title=Beta Epic", `--parent=${beta.rootId}`]);
	const closedEpic = bead(delta.repo, ["--type=epic", "--title=Delta Epic", `--parent=${delta.rootId}`]);
	runOrFail(delta.repo, "bd", ["close", closedEpic]);

	const gammaBead = bead(gamma.repo, ["--type=task", "--title=Ship the list"]);
	const allRepos = [alpha.repo, beta.repo, gamma.repo, delta.repo, epsilon.repo, socratic.repo, plainVoice.repo, autocorrect.repo];
	writeFileSync(join(home, ".config", "factory", "projects"), allRepos.map((repo) => `${repo}\n`).join(""));

	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: [standin, process.env.PATH ?? ""].join(":") };
	for (const key of Object.keys(env)) {
		if (key.startsWith("HERDR_")) {delete env[key];}
	}
	const asked = spawnSync(factoryCommand, ["ask", gammaBead, "decision", "Ship the plain list first?"], {
		cwd: gamma.repo,
		encoding: "utf8",
		env,
	});
	assert.equal(asked.status, 0, asked.stderr || asked.stdout);

	// The stand-in herdr: alpha's, socratic-dialogue-facilitator's and both pi-*
	// projects' EMs are up with an agent in them, beta's EM pane is stopped (no
	// agent, so it counts for nothing), and alpha's PM pane is no EM at all. Each
	// EM pane stands in its Epic Manager folder, epics/<project>/<epic id> under
	// the scratch home, the way bin/factory starts it.
	const panes = join(root, "panes.json");
	writeFileSync(panes, `${JSON.stringify({ result: { panes: [
		{ label: "em-alpha-fac-99", agent: "pi", pane_id: "w1:p9", cwd: emCwd("alpha", alphaEpic) },
		{ label: socraticEm, agent: "pi", pane_id: "w1:p7", cwd: emCwd("socratic-dialogue-facilitator", "fac-as77") },
		{ label: plainVoiceEm, agent: "pi", pane_id: "w1:p6", cwd: emCwd("pi-plain-voice", "pi-plain-voice-9na") },
		{ label: autocorrectEm, agent: "pi", pane_id: "w1:p5", cwd: emCwd("pi-prompt-autocorrect", "pi-prompt-autocorrect-9na") },
		{ label: "em-beta-fac-88", pane_id: "w1:p8", cwd: emCwd("beta", "fac-88") },
		{ label: "pm-alpha", agent: "pi", pane_id: "w1:p1", cwd: alpha.repo },
	] } })}\n`);
	writeFileSync(join(standin, "herdr"), `#!/bin/sh\ncase "$1 $2" in\n\t"pane list") cat "$HUB_PANES" ;;\nesac\n`, { mode: 0o755 });

	const runsDir = join(root, "runs");
	mkdirSync(runsDir);
	const message = (pane: string, beadId: string): string => `${pane} \u00b7 ${beadId}`;
	// Each Run records the codebase it belongs to and the Archon workspace folder for
	// that codebase, the way real Archon answers: codebase_id and codebase_name name
	// the registration, output_root is that workspace folder, and working_path is the
	// Run's worktree inside it. Alpha and epsilon are the two projects this stand-in
	// Archon has registered; every other project's folder answers with all of these
	// Runs, as real Archon lists every project's Runs for a folder it has not
	// registered (fac-ook.9), so the page must tell a Run's project from the Run itself.
	const codebaseFor = (project: string): Record<string, string> => ({
		codebase_id: `codebase-${project}`,
		codebase_name: `bradley-mankoff/${project}`,
		output_root: join(home, ".local", "share", "factory", "archon", "workspaces", "bradley-mankoff", project),
	});
	const runFor = (project: string, run: Record<string, string>): Record<string, string> => {
		const codebase = codebaseFor(project);

		return { ...codebase, working_path: join(codebase.output_root ?? "", "worktrees", "archon", `task-${run.id}`), ...run };
	};
	const alphaRuns = [
		runFor("alpha", { id: "run-1", status: "running", user_message: message("em-alpha-fac-99", runningBead), started_at: hoursAgo(1) }),
		runFor("alpha", { id: "run-2", status: "paused", user_message: message("em-alpha-fac-99", pausedBead), started_at: hoursAgo(2) }),
		runFor("alpha", { id: "run-3", status: "completed", user_message: message("em-alpha-fac-99", landedBead), started_at: daysAgo(2), completed_at: daysAgo(1) }),
		runFor("alpha", { id: "run-stalled", status: "failed", user_message: message("em-alpha-fac-99", stalledBead), started_at: daysAgo(3), completed_at: daysAgo(2) }),
		runFor("alpha", { id: "run-old", status: "failed", user_message: message("em-alpha-fac-99", oldBead), started_at: daysAgo(11), completed_at: daysAgo(10) }),
		runFor("alpha", { id: "run-closed", status: "failed", user_message: message("em-alpha-fac-99", closedBead), started_at: daysAgo(3), completed_at: daysAgo(2) }),
	];
	const epsilonRuns = [runFor("epsilon", { id: "run-4", status: "running" })];
	const runsByProject: Record<string, Array<Record<string, string>>> = { alpha: alphaRuns, epsilon: epsilonRuns };
	const allRuns = [...alphaRuns, ...epsilonRuns];
	for (const repo of allRepos) {
		const name = basename(repo);
		writeFileSync(join(runsDir, `${name}.json`), `${JSON.stringify({ runs: runsByProject[name] ?? allRuns })}\n`);
	}
	// The projects this stand-in Archon knows, as `archon project list --json` answers:
	// each registration's folder is the project's repo, and beta, gamma, delta and the
	// other scratch projects are absent because Archon has never registered them.
	const archonProjects = join(root, "archon-projects.json");
	writeFileSync(archonProjects, `${JSON.stringify({ projects: [alpha, epsilon].map(({ repo }) => {
		const project = basename(repo);

		return { id: `codebase-${project}`, name: `bradley-mankoff/${project}`, key: `bradley-mankoff/${project}`, default_cwd: repo };
	}) })}\n`);

	// The stand-in Archon, at the edge: each project's Runs from its own fixture, keyed
	// by the folder it was asked in — all Runs for a folder it has not registered, as
	// real Archon answers there; the registered projects (`project list`); one Run's
	// nodes (`workflow get`) from its fixture, keyed by Run id; and an empty attention
	// queue (no Human gates in this Mac).
	// The get fixtures: run-1's nodes as
	// archon-bar reads them (a shell bead node, a work node answered on the work
	// Chain's second seat, a running checks node, and a spec node not reached yet),
	// and run-3's, whose land node completed, so that Run landed.
	const getDir = join(root, "gets");
	mkdirSync(getDir);
	const getFor = (id: string, reply: Record<string, unknown>): void => {
		writeFileSync(join(getDir, `${id}.json`), `${JSON.stringify(reply)}\n`);
	};
	const startedRecently = new Date(Date.now() - 30000).toISOString();
	getFor("run-1", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["bead", "work", "checks", "spec"] } },
		nodes: [
			{ nodeId: "bead", state: "completed", durationMs: 5000 },
			{ nodeId: "work", state: "completed", durationMs: 65000, execution: { binding: { model: { requested: "chain/work" }, sessionPreview: "sessA" } } },
			{ nodeId: "checks", state: "running", startedAt: startedRecently, execution: { binding: { model: { requested: "chain/work" } } } },
		],
	});
	getFor("run-2", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work"] } },
		nodes: [{ nodeId: "work", state: "running", startedAt: startedRecently, execution: { binding: { model: { requested: "chain/work" } } } }],
	});
	getFor("run-stalled", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work", "land"] } },
		nodes: [
			{ nodeId: "work", state: "completed", durationMs: 120000, execution: { binding: { model: { requested: "chain/work" } } } },
			{ nodeId: "land", state: "skipped" },
		],
	});
	getFor("run-3", {
		workflow_name: "factory-build-gated",
		working_path: alpha.repo,
		metadata: { terminal_graph: { node_ids: ["work", "land"] } },
		nodes: [
			{ nodeId: "work", state: "completed", durationMs: 120000, execution: { binding: { model: { requested: "chain/work" } } } },
			{ nodeId: "land", state: "completed", durationMs: 3000 },
		],
	});
	writeFileSync(
		join(standin, "archon"),
		`#!/bin/sh
case "$1 $2" in
\t"project list") cat "$HUB_PROJECTS" ;;
\t"workflow runs") cat "$HUB_RUNS/$(basename "$PWD").json" 2>/dev/null || printf '{"runs":[]}\\n' ;;
\t"workflow get") cat "$HUB_GET/$3.json" 2>/dev/null || printf '{}\\n' ;;
\t"workflow attention") printf '{"ok":true,"items":[]}\\n' ;;
\t*) printf '{}\\n' ;;
esac
`,
		{ mode: 0o755 },
	);

	// The files archon-bar reads a node's model from, under the scratch home: the
	// Chains file (work falls back from DeepSeek to Claude Haiku; spec-review runs
	// Claude Opus), Archon's config naming each Workflow alias's Chain, the Workflow
	// definition naming the spec node's alias, and the pi session whose last
	// assistant reply answered run-1's work node on Claude Haiku.
	writeFileSync(join(home, ".config", "factory", "chains.json"), `${JSON.stringify({
		work: [
			{ model: "opencode-go/deepseek-v4.1-flash", thinking: "max" },
			{ model: "claude-bridge/claude-haiku-5-5", thinking: "high" },
		],
		"spec-review": [{ model: "claude-bridge/claude-opus-5-5", thinking: "high" }],
	})}\n`);
	const archonHome = join(home, ".local", "share", "factory", "archon");
	mkdirSync(join(archonHome, "workflows", "factory", "factory-build-gated"), { recursive: true });
	writeFileSync(join(archonHome, "config.yaml"), 'aliases: {"@work": {provider: pi, model: chain/work}, "@spec-review": {provider: pi, model: chain/spec-review}}\n');
	writeFileSync(
		join(archonHome, "workflows", "factory", "factory-build-gated", "factory-build-gated.yaml"),
		'name: factory-build-gated\nnodes:\n  - id: work\n    model: "@work"\n  - id: spec\n    model: "@spec-review"\n',
	);
	const sessionFolder = join(home, ".local", "share", "factory", "pi-agent", "sessions", `--${alpha.repo.replace(/^\//, "").replaceAll("/", "-")}--`);
	mkdirSync(sessionFolder, { recursive: true });
	writeFileSync(join(sessionFolder, "2026-01-01T00-00-00_sessA1.jsonl"), `${[
		JSON.stringify({ type: "message", message: { role: "user", content: "work" } }),
		JSON.stringify({ type: "message", message: { role: "assistant", provider: "opencode-go", model: "deepseek-v4.1-flash" } }),
		JSON.stringify({ type: "message", message: { role: "assistant", provider: "claude-bridge", model: "claude-haiku-5-5" } }),
	].join("\n")}\n`);

	mac = {
		home,
		standin,
		panes,
		// A one-second cache, so the cache test below can watch a stale answer turn
		// fresh without waiting out the server's own few seconds.
		env: { ...env, HUB_PANES: panes, HUB_RUNS: runsDir, HUB_PROJECTS: archonProjects, HUB_GET: getDir, HUB_CACHE_SECONDS: "1" },
	};

	return mac;
};

/** A port the kernel gave a listener this test closed again. */
const freePort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const listener: Server = createServer();
		listener.on("error", reject);
		listener.listen(0, "127.0.0.1", () => {
			const address = listener.address();
			if (address === null || typeof address === "string") {return reject(new Error("the kernel named no port"));}
			listener.close(() => resolve(address.port));
		});
	});

/** Wait until something accepts a connection on the port. */
const listening = (port: number): Promise<void> =>
	new Promise((resolve, reject) => {
		const deadline = Date.now() + 10000;
		const attempt = () => {
			const socket = connect({ host: "127.0.0.1", port });
			socket.on("connect", () => {
				socket.destroy();
				resolve();
			});
			socket.on("error", () => {
				if (Date.now() > deadline) {reject(new Error(`nothing listened on 127.0.0.1:${port}`));}
				else {setTimeout(attempt, 25);}
			});
		};
		attempt();
	});

/** The hub server, started on a free port over the scratch Mac. */
const start = async (): Promise<{ port: number; ask: (path: string, method?: string) => Promise<Reply>; stop: () => void }> => {
	const machine = scratchMac();
	const port = await freePort();
	const server = spawn(hubServe, [String(port)], { stdio: "ignore", env: machine.env });
	await listening(port);

	return {
		port,
		ask: (path, method = "GET") =>
			new Promise((resolve, reject) => {
				const call = request({ host: "127.0.0.1", port, path, method }, (answer) => {
					const chunks: Array<Buffer> = [];
					answer.on("data", (chunk: Buffer) => chunks.push(chunk));
					answer.on("end", () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString("utf8") }));
				});
				call.on("error", reject);
				call.end();
			}),
		stop: () => server.kill(),
	};
};

/** One GET through a stand-in address, following redirects the way a browser does and handing back the final address. */
const getThrough = async (startUrl: URL): Promise<{ url: URL; reply: Reply }> => {
	let url = startUrl;
	for (let hop = 0; hop < 5; hop++) {
		const reply = await new Promise<Reply>((resolve, reject) => {
			const call = request({ host: url.hostname, port: Number(url.port), path: `${url.pathname}${url.search}`, method: "GET" }, (answer) => {
				const chunks: Array<Buffer> = [];
				answer.on("data", (chunk: Buffer) => chunks.push(chunk));
				answer.on("end", () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString("utf8") }));
			});
			call.on("error", reject);
			call.end();
		});
		const location = reply.headers.location;
		if (reply.status >= 300 && reply.status < 400 && typeof location === "string") {
			url = new URL(location, url);
			continue;
		}

		return { url, reply };
	}
	throw new Error(`too many redirects from ${startUrl.href}`);
};

/**
 * A stand-in for `tailscale serve --set-path /hub/`: the /hub/ mount only, a bare /hub
 * redirected to /hub/, and the /hub prefix stripped before proxying to the hub server,
 * as Tailscale's serve does (`http.StripPrefix` of the mount point without its trailing
 * slash). Anything outside the mount is answered 404 by the stand-in itself, so a page
 * that asks for its data by an address outside /hub/ fails here exactly as it would on
 * the phone.
 */
const startTailscaleStandin = async (hubPort: number): Promise<{ port: number; stop: () => void }> => {
	const proxy = createHttpServer((incoming, outgoing) => {
		const path = (incoming.url ?? "/").split("?")[0] ?? "/";
		if (path === "/hub") {
			outgoing.writeHead(301, { Location: "/hub/" });
			outgoing.end();
			return;
		}
		if (!path.startsWith("/hub/")) {
			outgoing.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
			outgoing.end("not found\n");
			return;
		}
		const call = request({ host: "127.0.0.1", port: hubPort, path: path.slice("/hub".length), method: incoming.method ?? "GET" }, (answer) => {
			outgoing.writeHead(answer.statusCode ?? 500, answer.headers);
			answer.pipe(outgoing);
		});
		call.on("error", () => {
			outgoing.writeHead(502);
			outgoing.end();
		});
		call.end();
	});
	await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
	const address = proxy.address();
	assert.ok(address !== null && typeof address !== "string", "the stand-in's kernel named a port");

	return { port: address.port, stop: () => { proxy.closeAllConnections(); proxy.close(); } };
};

void test("the page's data counts what is in motion and lists each active project in roadmap order", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/data.json");
	assert.equal(answer.status, 200);
	assert.match(String(answer.headers["content-type"]), /application\/json/);

	const data = JSON.parse(answer.body) as HubData;
	// Alpha, epsilon, socratic-dialogue-facilitator, pi-plain-voice and
	// pi-prompt-autocorrect are in motion: alpha's EM is up with two Runs running or
	// paused, epsilon has one Run running, and the other three projects' EMs are up
	// under the truncated pane names bin/pm-pane gives them. The completed Run, the
	// stopped EM pane and the PM pane count for nothing.
	assert.deepEqual(data.counts, { projects: 5, ems: 4, runs: 3 });
	// One section per project with an open Epic, an EM up, a Run in motion or an open Ask —
	// beta (open Epic), epsilon (Run in motion only), gamma (open Ask),
	// socratic-dialogue-facilitator and both pi-* projects (EM up only, under their
	// truncated pane names) and alpha (in motion) — in roadmap order (priority, then
	// due date: beta's earlier due date puts it ahead of epsilon at the same P0, and
	// gamma's due date puts it ahead of the due-less P1 projects), each header
	// carrying its priority and its own counts. The two pi-* EMs are told apart by
	// their folders, not their labels: each shows one EM, neither steals the other's.
	// delta has none of the four, closed Epic aside, so it gets no section.
	assert.deepEqual(
		data.projects.map((project) => ({
			project: project.project,
			priority: project.priority,
			em_count: project.em_count,
			run_count: project.run_count,
		})),
		[
			{ project: "beta", priority: 0, em_count: 0, run_count: 0 },
			{ project: "epsilon", priority: 0, em_count: 0, run_count: 1 },
			{ project: "gamma", priority: 1, em_count: 0, run_count: 0 },
			{ project: "socratic-dialogue-facilitator", priority: 1, em_count: 1, run_count: 0 },
			{ project: "pi-plain-voice", priority: 1, em_count: 1, run_count: 0 },
			{ project: "pi-prompt-autocorrect", priority: 1, em_count: 1, run_count: 0 },
			{ project: "alpha", priority: 2, em_count: 1, run_count: 2 },
		],
	);
});

void test("a Run counts once, under the project it belongs to, when Archon lists it for a project it does not know", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const data = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	const runCountOf = (projectName: string): number => {
		const project = data.projects.find((each) => each.project === projectName);
		assert.ok(project, `${projectName} has a section`);

		return project.run_count;
	};
	// The stand-in Archon lists alpha's and epsilon's Runs for beta too, because it
	// has never registered beta's folder (fac-ook.9). Beta's own count stays at 0,
	// alpha and epsilon keep their own Runs, and the top count is the Runs in motion
	// themselves (alpha's two and epsilon's one), not those Runs under every project.
	assert.equal(runCountOf("beta"), 0, "beta has no Run of its own, so the Runs Archon lists for its unregistered folder count nothing there");
	assert.equal(runCountOf("alpha"), 2);
	assert.equal(runCountOf("epsilon"), 1);
	assert.equal(data.counts.runs, 3, "the top count is the three Runs in motion, counted once each");
	// Alpha's Epic Manager counts the same Runs its pane started, under alpha only.
	const alpha = data.projects.find((each) => each.project === "alpha");
	assert.deepEqual(alpha?.epic_managers.map((em) => em.run_count), [2], "alpha's Epic Manager carries alpha's two Runs in motion");
});

void test("inside a project, each running Epic Manager carries its in-progress Beads under it", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const data = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	const project = data.projects.find((each) => each.project === "alpha");
	assert.ok(project, "alpha has a section");
	// One section for alpha's one Epic Manager whose pane is up, carrying its two
	// Runs in motion and the Beads in progress under it: the Running and Paused
	// Beads, and the Stalled Bead whose Run failed two days ago without landing
	// while the Bead is still open. The ten-day-old failure, the landed Run's Bead
	// and the closed Bead are not in progress, so none of them is listed.
	assert.deepEqual(
		project.epic_managers.map((em) => ({
			epic_title: em.epic_title,
			label: em.label,
			run_count: em.run_count,
			beads: em.beads.map((bead) => ({ title: bead.title, state: bead.state })),
		})),
		// The Epic Manager section is headed by its Epic's title, and a Bead's
		// state is in plain words, never Beads' raw value.
		[{
			epic_title: "Alpha Epic Title",
			label: "em-alpha-fac-99",
			run_count: 2,
			beads: [
				{ title: "Running bead", state: "in progress" },
				{ title: "Paused bead", state: "in progress" },
				{ title: "Stalled bead", state: "open" },
			],
		}],
	);
});

void test("an Epic Manager up in another project gets a section with nothing in progress under it yet", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const data = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	const socratic = data.projects.find((each) => each.project === "socratic-dialogue-facilitator");
	assert.ok(socratic, "socratic-dialogue-facilitator has a section");
	assert.deepEqual(
		// No Bead with that id is in this project, so no title is read for it: the
		// page falls back to the id the pane's folder names.
		socratic.epic_managers.map((em) => ({ epic: em.epic, epic_title: em.epic_title, run_count: em.run_count, beads: em.beads.length })),
		[{ epic: "fac-as77", epic_title: null, run_count: 0, beads: 0 }],
	);
});

void test("an opened Bead shows its Run's node tree and the Bead's text as Markdown", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const data = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	const running = data.projects
		.find((each) => each.project === "alpha")
		?.epic_managers[0]?.beads.find((bead) => bead.title === "Running bead");
	assert.ok(running, "the running Bead is listed under alpha's Epic Manager");
	// The Bead's own text rides along whole, for the page to render as Markdown.
	assert.equal(running.description, runningDescription);
	assert.equal(running.run.id, "run-1");
	assert.equal(running.run.status, "running");
	// The Run's node tree in Workflow order, each node with its state, the duration
	// archon-bar shows (a finished node's fixed time, a running node's time so
	// far, nothing for one not reached) and its model: the work node shows the
	// model that answered it (Claude Haiku, the work Chain's second seat), the
	// running checks node shows its Chain's first choice, and the unreached spec
	// node shows its role's first choice through the Workflow's alias.
	assert.equal(running.run.nodes.length, 4);
	assert.deepEqual(running.run.nodes[0], { id: "bead", state: "completed", duration: "5s", model: null });
	assert.deepEqual(running.run.nodes[1], { id: "work", state: "completed", duration: "1m", model: "Claude Haiku 5.5 \u00b7 high" });
	const checks = running.run.nodes[2];
	assert.equal(checks?.id, "checks");
	assert.equal(checks?.state, "running");
	assert.equal(checks?.model, "DeepSeek V4.1 Flash \u00b7 max");
	assert.match(checks?.duration ?? "", /^(\d+s|\d+m|\d+h(\d+m)?)$/, "a running node's duration is its time so far, in the bar's one format");
	const durationSeconds = (text: string): number => {
		const hours = /^(\d+)h(\d+)?m?$/.exec(text);
		if (hours) {return Number(hours[1]) * 3600 + Number(hours[2] ?? 0) * 60;}
		return Number(text.replace(/[sm]$/, "")) * (text.endsWith("m") ? 60 : 1);
	};
	assert.ok(durationSeconds(checks?.duration ?? "0s") >= 30, "and at least the thirty seconds the fixture node has been running");
	assert.deepEqual(running.run.nodes[3], { id: "spec", state: "pending", duration: null, model: "Claude Opus 5.5 \u00b7 high" });
});

void test("the page's data is rebuilt at most once a second, so polling every few seconds stays cheap", async (t) => {
	const machine = scratchMac();
	const hub = await start();
	t.after(hub.stop);
	const stoppedPanes = `${JSON.stringify({ result: { panes: [
		{ label: "em-alpha-fac-99", pane_id: "w1:p9", cwd: "alpha" },
		{ label: "em-socratic-dialogue-fa-fac-as77", pane_id: "w1:p7", cwd: "socratic-dialogue-facilitator" },
	] } })}\n`;
	const upPanes = readFileSync(machine.panes, "utf8");
	t.after(() => writeFileSync(machine.panes, upPanes));

	const first = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	assert.equal(first.counts.ems, 4, "alpha's, socratic-dialogue-facilitator's and both pi-* projects' Epic Managers are up");

	// Their panes stop. The page asks again straight away and gets the answer just
	// built, not a second rebuild: on a Mac with many projects one build reads
	// every project's Beads, Runs and Asks, and the page asks every few seconds.
	writeFileSync(machine.panes, stoppedPanes);
	const again = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	assert.equal(again.counts.ems, 4, "the answer just built is served again, not rebuilt");

	// Once the cache's second is out, the next ask rebuilds and the stopped panes show.
	const deadline = Date.now() + 90000;
	let settled = again;
	while (settled.counts.ems !== 0 && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 250));
		settled = JSON.parse((await hub.ask("/data.json")).body) as HubData;
	}
	// Alpha's two Runs are still in motion beside epsilon's one; only the Epic Managers stopped.
	assert.deepEqual(settled.counts, { projects: 2, ems: 0, runs: 3 }, "after the cache expires the stopped Epic Managers no longer count");
});

void test("the page served on the loopback address polls for its data and collapses each project", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	assert.equal(answer.status, 200);
	assert.match(String(answer.headers["content-type"]), /text\/html/);
	assert.match(answer.body, /width=device-width/, "the page is phone width first");
	assert.match(answer.body, /data\.json/, "the page asks the server for its data, by a name relative to its own address");
	assert.match(answer.body, /setInterval/, "and asks again every few seconds with no model involved");
	assert.match(answer.body, /details/, "each project is a collapsible section");
});

void test("through a Tailscale /hub/ mount that strips the prefix, the page opened at /hub/ and at a bare /hub loads its data", async (t) => {
	const hub = await start();
	t.after(hub.stop);
	const mount = await startTailscaleStandin(hub.port);
	t.after(mount.stop);

	const outside = await getThrough(new URL(`http://127.0.0.1:${mount.port}/data.json`));
	assert.equal(outside.reply.status, 404, "the stand-in serves nothing outside /hub/, so asking there would fail on the phone too");

	// Open /hub through the mount (a bare /hub lands on /hub/), take the page's own
	// script, and run it as the phone's browser would at the address it was opened
	// at: its fetch resolves against that address and goes back through the mount,
	// which strips /hub before the hub server sees it. Asked at a bare /hub, the
	// page must still build /hub/data.json, never /data.json.
	const countsWhenOpenedAt = async (pathname: string): Promise<string> => {
		// getThrough follows the bare /hub redirect to /hub/, so a 200 here also proves that landing.
		const opened = await getThrough(new URL(`http://127.0.0.1:${mount.port}${pathname}`));
		assert.equal(opened.reply.status, 200);
		const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(opened.reply.body);
		assert.ok(scriptMatch, "the page carries its script");
		const counts = pageElement();
		const projects = pageElement();
		const pageUrl = new URL(`http://127.0.0.1:${mount.port}${pathname}`);
		const sandbox = {
			location: { pathname, href: pageUrl.href },
			document: {
				createElement: () => pageElement(),
				getElementById: (id: string) => (id === "counts" ? counts : projects),
			},
			fetch: async (asked: string) => {
				const { reply } = await getThrough(new URL(asked, pageUrl));

				return { ok: reply.status === 200, status: reply.status, json: async () => JSON.parse(reply.body) as unknown };
			},
			setInterval: () => 1,
		};
		runInContext(scriptMatch[1] ?? "", createContext(sandbox));
		const deadline = Date.now() + 30000;
		while (counts.textContent === "" && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}

		return counts.textContent;
	};

	assert.equal(await countsWhenOpenedAt("/hub/"), "5 projects \u00b7 4 Epic Managers \u00b7 3 Runs in motion", "opened at /hub/, the page loads its data through the stripped /hub prefix");
	assert.equal(await countsWhenOpenedAt("/hub"), "5 projects \u00b7 4 Epic Managers \u00b7 3 Runs in motion", "opened at a bare /hub, the page still loads its data through the /hub prefix");
});

void test("a write to the hub server is refused", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const refused = await hub.ask("/data.json", "POST");
	assert.equal(refused.status, 405, "this first slice changes nothing: the page only reads");
});

/**
 * The page's own script run against the stand-in browser document above: the two
 * elements it writes to, its fetch of the page's data handing back whatever `data`
 * holds when it asks, and its refresh interval captured so a test can fire the next poll
 * the way the phone's own timer does. `sectionUnder` finds a collapsible section
 * under a parent whose summary starts with a prefix: a project's first child, an
 * Epic Manager's first child, a Bead's first child.
 */
const runPage = async (body: string, data: () => HubData): Promise<{
	counts: PageElement;
	projects: PageElement;
	sectionUnder: (parent: PageElement, prefix: string) => PageElement;
	refreshPage: () => Promise<void>;
}> => {
	const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(body);
	assert.ok(scriptMatch, "the page carries its script");
	const counts = pageElement();
	const projects = pageElement();
	let refresh: (() => Promise<void>) | undefined;
	const sandbox = {
		location: { pathname: "/" },
		document: {
			createElement: () => pageElement(),
			getElementById: (id: string) => (id === "counts" ? counts : projects),
		},
		fetch: async () => ({ json: async () => data() }),
		setInterval: (load: () => Promise<void>) => {
			refresh = load;

			return 1;
		},
	};
	runInContext(scriptMatch[1], createContext(sandbox));
	const tick = async (): Promise<void> => {
		for (let step = 0; step < 5; step++) {
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	};
	await tick();
	assert.ok(refresh, "the page refreshes on an interval");
	const captured = refresh;

	return {
		counts,
		projects,
		sectionUnder: (parent, prefix) => {
			const section = parent.children.find((child) => child.children[0]?.textContent.startsWith(prefix) ?? false);
			assert.ok(section, `a section starting ${prefix} shows under its parent`);

			return section;
		},
		refreshPage: async () => {
			await captured();
			await tick();
		},
	};
};

void test("a project section the person opens stays open when the next data arrives", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	// The browser a caller already is, stood in for at the edge by runPage above. The
	// second arrival below is that interval firing, exactly as on the phone.
	const dataOf = (alphaRuns: number): HubData => ({
		counts: { projects: 2, ems: 1, runs: alphaRuns + 1 },
		projects: [
			{ project: "beta", priority: 0, em_count: 0, run_count: 0, epic_managers: [] },
			{ project: "alpha", priority: 2, em_count: 1, run_count: alphaRuns, epic_managers: [] },
		],
	});
	let data = dataOf(2);
	const page = await runPage(answer.body, () => data);
	const sectionFor = (name: string): PageElement => page.sectionUnder(page.projects, `${name} ·`);
	assert.equal(sectionFor("alpha").open, false, "a project section starts closed");

	// The person opens alpha's section, and the next data — alpha now has three Runs
	// in motion — arrives on the page's own refresh.
	sectionFor("alpha").open = true;
	data = dataOf(3);
	await page.refreshPage();
	assert.equal(sectionFor("alpha").children[0]?.textContent ?? "", "alpha · P2 · 1 EM · 3 Runs", "the header carries the project's priority and its counts, from the next data");
	assert.equal(sectionFor("alpha").open, true, "the section the person opened stays open across the refresh");
	assert.equal(sectionFor("beta").open, false, "a section the person never opened stays closed");

	// Closing it by hand is kept the same way when the data after that arrives.
	sectionFor("alpha").open = false;
	await page.refreshPage();
	assert.equal(sectionFor("alpha").open, false, "the section the person closed stays closed across the refresh");
});

/** One Bead as the page tests below hand it to the page: its node tree and its Markdown text. */
const openedBead: HubBead = {
	id: "alpha-1",
	title: "Running bead",
	state: "in progress",
	description: runningDescription,
	run: {
		id: "run-1",
		status: "running",
		nodes: [
			{ id: "work", state: "completed", duration: "1m", model: "Claude Haiku 5.5 \u00b7 high" },
			{ id: "checks", state: "running", duration: "30s", model: "DeepSeek V4.1 Flash \u00b7 max" },
		],
	},
};

const openedBeadData: HubData = {
	counts: { projects: 1, ems: 1, runs: 2 },
	projects: [{
		project: "alpha",
		priority: 2,
		em_count: 1,
		run_count: 2,
		epic_managers: [{ epic: "fac-99", epic_title: "Mobile page", label: "em-alpha-fac-99", run_count: 2, beads: [openedBead] }],
	}],
};

void test("the page shows an opened Bead's Run node tree and its text as Markdown", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const page = await runPage(answer.body, () => openedBeadData);
	const sectionUnder = page.sectionUnder;
	const projectSection = sectionUnder(page.projects, "alpha \u00b7");
	const emSection = sectionUnder(projectSection, "Mobile page \u00b7");
	assert.equal(emSection.children[0]?.textContent ?? "", "Mobile page \u00b7 2 Runs", "the Epic Manager header carries its Epic's title and its Run count");
	const beadSection = sectionUnder(emSection, "Running bead \u00b7");
	assert.equal(beadSection.children[0]?.textContent ?? "", "Running bead \u00b7 in progress", "a Bead starts collapsed to its title and state");
	assert.equal(beadSection.open, false, "a Bead starts closed");
	const treeText = beadSection.children.map((child) => child.textContent).join("\n");
	assert.match(treeText, /work \u00b7 completed \u00b7 1m \u00b7 Claude Haiku 5.5 \u00b7 high/, "each node shows its state, duration and model");
	assert.match(treeText, /checks \u00b7 running \u00b7 30s \u00b7 DeepSeek V4.1 Flash \u00b7 max/);
	const rendered = beadSection.children.map((child) => child.innerHTML).join("\n");
	assert.match(rendered, /<h1>Heading<\/h1>/, "the Bead's Markdown heading renders as one");
	assert.match(rendered, /<strong>bold<\/strong>/, "its bold renders as one");
	assert.match(rendered, /<li>one<\/li>/, "its list items render as ones");
	assert.match(rendered, /&lt;script&gt;/, "markup in the Bead's text is shown as text, never run");
	assert.doesNotMatch(rendered, /<script>alert/, "no script tag from the Bead's text reaches the page as markup");
});

void test("each count word agrees with its number, one and two included", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const oneOfEach: HubData = {
		...openedBeadData,
		counts: { projects: 1, ems: 1, runs: 1 },
		projects: openedBeadData.projects.map((project) => ({
			...project,
			run_count: 1,
			epic_managers: project.epic_managers.map((em) => ({ ...em, run_count: 1 })),
		})),
	};
	let current = oneOfEach;
	const page = await runPage(answer.body, () => current);
	assert.equal(page.counts.textContent, "1 project \u00b7 1 Epic Manager \u00b7 1 Run in motion", "one of each reads in the singular at the top of the page");
	const projectSection = page.sectionUnder(page.projects, "alpha \u00b7");
	assert.equal(projectSection.children[0]?.textContent ?? "", "alpha \u00b7 P2 \u00b7 1 EM \u00b7 1 Run", "and in a project's header");
	const emSection = page.sectionUnder(projectSection, "Mobile page \u00b7");
	assert.equal(emSection.children[0]?.textContent ?? "", "Mobile page \u00b7 1 Run", "and in an Epic Manager's header, headed by its Epic's title");

	// Two Epic Managers up in the same project: the project's header takes the
	// plural for its EM count too, not a bare '2 EM'.
	current = {
		...oneOfEach,
		counts: { projects: 1, ems: 2, runs: 2 },
		projects: oneOfEach.projects.map((project) => ({
			...project,
			em_count: 2,
			run_count: 2,
			epic_managers: [
				...project.epic_managers,
				{ epic: "fac-98", epic_title: "Second epic", label: "em-alpha-fac-98", run_count: 1, beads: [] },
			],
		})),
	};
	await page.refreshPage();
	assert.equal(page.sectionUnder(page.projects, "alpha \u00b7").children[0]?.textContent ?? "", "alpha \u00b7 P2 \u00b7 2 EMs \u00b7 2 Runs", "and two Epic Managers read in the plural in a project's header");
});

void test("an opened Epic Manager and Bead stay open across a refresh", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const page = await runPage(answer.body, () => openedBeadData);
	const sectionUnder = page.sectionUnder;
	const emSection = sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7");
	const beadSection = sectionUnder(emSection, "Running bead \u00b7");

	// The person opens the Epic Manager and its Bead; the next data arrives.
	emSection.open = true;
	beadSection.open = true;
	await page.refreshPage();
	assert.equal(sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7").open, true, "the Epic Manager section stays open across the refresh");
	assert.equal(sectionUnder(sectionUnder(sectionUnder(page.projects, "alpha \u00b7"), "Mobile page \u00b7"), "Running bead \u00b7").open, true, "and so does the Bead's");
});

void test("the hub server answers on the loopback address only", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const other = Object.values(networkInterfaces())
		.flat()
		.find((each) => each !== undefined && each.family === "IPv4" && !each.internal);
	if (other === undefined) {return t.skip("this Mac has no address besides the loopback one");}

	const answered = await new Promise<boolean>((resolve) => {
		const socket = connect({ host: other.address, port: hub.port });
		socket.setTimeout(2000, () => {
			socket.destroy();
			resolve(false);
		});
		socket.on("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.on("error", () => resolve(false));
	});
	assert.equal(answered, false, `nothing answers at ${other.address}:${hub.port}`);
});
