/**
 * The hub page's first slice (fac-ook.1): one read-only page on the loopback address that
 * counts what is in motion and lists each active project in roadmap order. The seam is the
 * page's own interface: HTTP on one side, and the Factory's own state on the other — a
 * scratch Mac whose projects file names scratch git repos with real Beads (roots, Epics, an
 * open Ask made by the real factory command), a stand-in herdr naming an Epic Manager pane,
 * and a stand-in Archon answering each project's Runs. A caller reads /data.json the way
 * the page does every few seconds, and / the way a browser does; nothing here reaches
 * inside bin/hub-serve.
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

type HubData = {
	counts: { projects: number; ems: number; runs: number };
	projects: Array<{ project: string; priority: number | null; em_count: number; run_count: number }>;
};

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
	appendChild: (child: PageElement) => PageElement;
	remove: () => void;
};

const pageElement = (): PageElement => {
	let ownText = "";
	const element: PageElement = {
		children: [],
		open: false,
		parent: null,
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

	// alpha (P2) is the project in motion: an EM pane is up and two Runs are running or
	// paused, beside a completed one that counts for nothing.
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
		{ label: "em-alpha-fac-99", agent: "pi", pane_id: "w1:p9", cwd: emCwd("alpha", "fac-99") },
		{ label: socraticEm, agent: "pi", pane_id: "w1:p7", cwd: emCwd("socratic-dialogue-facilitator", "fac-as77") },
		{ label: plainVoiceEm, agent: "pi", pane_id: "w1:p6", cwd: emCwd("pi-plain-voice", "pi-plain-voice-9na") },
		{ label: autocorrectEm, agent: "pi", pane_id: "w1:p5", cwd: emCwd("pi-prompt-autocorrect", "pi-prompt-autocorrect-9na") },
		{ label: "em-beta-fac-88", pane_id: "w1:p8", cwd: emCwd("beta", "fac-88") },
		{ label: "pm-alpha", agent: "pi", pane_id: "w1:p1", cwd: alpha.repo },
	] } })}\n`);
	writeFileSync(join(standin, "herdr"), `#!/bin/sh\ncase "$1 $2" in\n\t"pane list") cat "$HUB_PANES" ;;\nesac\n`, { mode: 0o755 });

	// The stand-in Archon: each project's Runs from its own fixture, keyed by the folder it
	// was asked in, and an empty attention queue (no Human gates in this slice's Mac).
	writeFileSync(
		join(standin, "archon"),
		`#!/bin/sh
case "$1 $2" in
\t"workflow runs") cat "$HUB_RUNS/$(basename "$PWD").json" 2>/dev/null || printf '{"runs":[]}\\n' ;;
\t"workflow attention") printf '{"ok":true,"items":[]}\\n' ;;
\t*) printf '{}\\n' ;;
esac
`,
		{ mode: 0o755 },
	);
	const runsDir = join(root, "runs");
	mkdirSync(runsDir);
	const runsByProject: Record<string, Array<{ id: string; status: string }>> = {
		alpha: [{ id: "run-1", status: "running" }, { id: "run-2", status: "paused" }, { id: "run-3", status: "completed" }],
		epsilon: [{ id: "run-4", status: "running" }],
	};
	for (const repo of allRepos) {
		const name = basename(repo);
		writeFileSync(join(runsDir, `${name}.json`), `${JSON.stringify({ runs: runsByProject[name] ?? [] })}\n`);
	}

	mac = {
		home,
		standin,
		panes,
		// A one-second cache, so the cache test below can watch a stale answer turn
		// fresh without waiting out the server's own few seconds.
		env: { ...env, HUB_PANES: panes, HUB_RUNS: runsDir, HUB_CACHE_SECONDS: "1" },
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

void test("a project section the person opens stays open when the next data arrives", async (t) => {
	const hub = await start();
	t.after(hub.stop);

	const answer = await hub.ask("/");
	const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(answer.body);
	assert.ok(scriptMatch, "the page carries its script");
	const script = scriptMatch[1];

	// The browser a caller already is, stood in for at the edge: the two elements the
	// page writes to, elements it creates, its fetch of /data.json with the data this
	// test hands it, and the interval it refreshes on. The second arrival below is
	// that interval firing, exactly as on the phone.
	const counts = pageElement();
	const projects = pageElement();
	const dataOf = (alphaRuns: number): HubData => ({
		counts: { projects: 2, ems: 1, runs: alphaRuns + 1 },
		projects: [
			{ project: "beta", priority: 0, em_count: 0, run_count: 0 },
			{ project: "alpha", priority: 2, em_count: 1, run_count: alphaRuns },
		],
	});
	let data = dataOf(2);
	let refresh: (() => Promise<void>) | undefined;
	const sandbox = {
		location: { pathname: "/" },
		document: {
			createElement: () => pageElement(),
			getElementById: (id: string) => (id === "counts" ? counts : projects),
		},
		fetch: async () => ({ json: async () => data }),
		setInterval: (load: () => Promise<void>) => {
			refresh = load;

			return 1;
		},
	};
	runInContext(script, createContext(sandbox));
	const tick = async (): Promise<void> => {
		for (let step = 0; step < 5; step++) {
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	};
	await tick();
	assert.ok(refresh, "the page refreshes on an interval");
	const sectionFor = (name: string): PageElement => {
		const section = projects.children.find((child) => child.children[0]?.textContent.startsWith(`${name} ·`) ?? false);
		assert.ok(section, `the page shows a section for ${name}`);

		return section;
	};
	assert.equal(sectionFor("alpha").open, false, "a project section starts closed");

	// The person opens alpha's section, and the next data — alpha now has three Runs
	// in motion — arrives on the page's own refresh.
	sectionFor("alpha").open = true;
	data = dataOf(3);
	await refresh();
	await tick();
	assert.equal(sectionFor("alpha").children[0]?.textContent ?? "", "alpha · P2 · 1 EM · 3 Runs", "the header carries the project's priority and its counts, from the next data");
	assert.equal(sectionFor("alpha").open, true, "the section the person opened stays open across the refresh");
	assert.equal(sectionFor("beta").open, false, "a section the person never opened stays closed");

	// Closing it by hand is kept the same way when the data after that arrives.
	sectionFor("alpha").open = false;
	await refresh();
	await tick();
	assert.equal(sectionFor("alpha").open, false, "the section the person closed stays closed across the refresh");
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
