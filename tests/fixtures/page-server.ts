/** The status page's own server over a person's home, and the facts it answers with. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { connect, createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after } from "node:test";
import { promised } from "./factory-home.ts";
import type { Home, Json } from "./factory-home.ts";

export type Run = {
	/** Its Run's id, as Archon gives it: what an opened line is kept open by. */
	id?: string;
	/** Whether an open question waits for it. */
	waiting: boolean;
	/** Whether it is paused, for a question or for anything else. */
	paused?: boolean;
	/** What it builds, by name. */
	title: string;
	/** The step it is on, as read: “work” or “work, round 2”. */
	step: string;
	/** What that step runs on: its model and thinking level, no login. */
	on: string;
	/** The Factory role its session recorded, or null where it recorded none or one the Factory does not have; where the list of the Factory's roles could not be read, the recorded role stands unchecked. */
	role: string | null;
	/** The Run's steps in their order, each with what it runs on (no login) and whether it is done, going now or still to come. */
	steps?: Array<{ name: string; on: string; role: string | null; state: "done" | "now" | "next"; since?: string }>;
};

export type Round = { heading?: string; questions: Array<{ number: number; title: string; text?: string; recommended: string }> };

export type Ask = {
	/** The question's own id, as `factory asks` gives it. An answer sent for it carries this as `ask`. */
	id?: string;
	bead: string;
	run: string | null;
	kind: string;
	question: string;
	video: string | null;
	video_gone?: boolean;
	slideshow?: string | null;
	slideshow_gone?: boolean;
	/** Which demo its Run left could not be read, so none is said to be gone. */
	demo_unread?: boolean;
	asking_pane: string | null;
	/** A grilling round's parts and a landing's change, as `factory asks` gives them. */
	round?: Round;
	change?: string;
	/** Under PLAIN_WORDS=on: what was written beside his version, and whether his version is the original itself. */
	original?: string;
	original_round?: Round;
	not_reworded?: boolean;
	/** What the person judges by: a spec-review Ask's Spec, a landing Ask's closed Beads and branch, and whether those could not be read. */
	spec?: string;
	closed_beads?: Array<{ id: string; title: string }>;
	change_branch?: string;
	landing_context_unread?: boolean;
};

export type ManagerFacts = { pane: string; /** The model and thinking level it runs on, in one string: no login, no time, no usage. */ on: string; /** The Factory role its session recorded, or null where it recorded none or one the Factory does not have; where the list of the Factory's roles could not be read, the recorded role stands unchecked. */ role: string | null };

export type Epic = {
	id: string;
	name: string;
	/** Its Runs going, or null while Archon cannot say which Runs are going. */
	run_count: number | null;
	/** Whether a read that could have found more of its questions did not finish. */
	asks_incomplete?: boolean;
	/** Its open questions, as its heading shows them. */
	ask_count: number;
	asks: Array<Ask>;
	runs?: Array<Run>;
	manager?: ManagerFacts | null;
};

export type Project = {
	project: string;
	priority: number | null;
	due?: string | null;
	open_epics?: number | null;
	open_ask_count?: number;
	/** Whether a read that could have found more of its questions did not finish. */
	asks_incomplete?: boolean;
	/** Whether the gates it shows were read whole. */
	gates_incomplete?: boolean;
	/** Its Runs going, or null while Archon cannot say which Runs are going. */
	run_count: number | null;
	asks: Array<Ask>;
	runs?: Array<Run>;
	manager?: ManagerFacts | null;
	epics: Array<Epic>;
};

/** A mistyped setting the main page warns about at its top, linking to that setting on the Settings page. */
export type SettingWarning = { name: string; key: string; href: string; warning: string };

/** One setting as the Settings page's facts give it: the settings list's entry with the value in use and its warnings. */
export type SettingFacts = {
	key: string;
	name: string;
	description: string;
	kind: string;
	value: string;
	warning: string | null;
	allowed: string;
	choices: Array<string> | null;
	options?: Array<[string, string]> | null;
	minimum: number | null;
	maximum: number | null;
	allows_none: boolean;
	none_means: string | null;
	default: string;
	group: string;
	effect: string;
	confirmation: string | null;
	project_key: string | null;
	/** Whether this setting counts only after Apply and its value differs from what the last successful install ran with. */
	not_applied?: boolean;
	projects: Array<{ project: string; value: string }>;
	project_warnings: Array<{ project: string; warning: string }>;
	addons?: Array<{ name: string; source: string; shipped: boolean; managers: boolean; runs: boolean; person: boolean }>;
	differences?: Array<{ kind: string; name: string; source: string }>;
	person_settings_unreadable?: boolean;
};

/** The Apply turn on the Settings page, as the upkeep module states it. `runs` is how many builds a waiting Apply waits for, null while that is not known. */
export type ApplyFacts = {
	state: "none" | "waiting" | "running" | "ended";
	runs: number | null;
	why: string;
	ended: { at: string; worked: boolean; last_lines: Array<string> } | null;
};

/** One provider in use on the main page: its name, and its usage-bar meters section where the snapshot knows it. */
export type ProviderFacts = {
	name: string;
	section: {
		kind?: string;
		id?: string;
		title?: string;
		subtitle?: string;
		items?: Array<{
			id?: string;
			name?: string;
			fraction?: number | null;
			value?: { text?: string; value?: number | null; unit?: string; color?: string };
			resetsAt?: string;
			note?: string;
		}>;
	} | null;
};

/** The Settings page's facts. */
export type SettingsData = {
	pages: Array<{ title: string; href: string; current: boolean }>;
	settings: Array<SettingFacts>;
	apply?: ApplyFacts;
};

export type PageData = {
	/** Runs is null while Archon cannot say which Runs are going, never 0 for them. */
	counts: { projects: number; epics: number; runs: number | null };
	/** When the build behind this answer was taken, and whether it is older than the page's stale limit. */
	built_at?: string;
	stale?: boolean;
	pages?: Array<{ title: string; href: string; current: boolean }>;
	/** The GM's facts for the row at the top, null where no GM runs or none has answered yet. */
	gm?: ManagerFacts | null;
	/** The providers in use for the panel under the counts, and whether the Runs' providers are not known. */
	providers?: { in_use: Array<ProviderFacts>; runs_not_known?: boolean };
	priority_floor?: number | null;
	/** Mistyped settings, this Mac's and each project's, to warn about at the top of the main page. */
	setting_warnings?: Array<SettingWarning>;
	/** The plain words switch at the top: the PLAIN_WORDS setting standing (`on`, `record` or `off`) where the layer has ever been shown, and null where it has never been on and no switch stands. */
	plain_words?: string | null;
	/** The Run limit and the project limit (null for none), each with how many go now, null while Archon cannot be read. */
	run_limit?: number;
	runs_building?: number | null;
	project_limit?: number | null;
	projects_going?: number | null;
	projects: Array<Project>;
};

/** A Run as the Runs page's facts give it. `asks` waits for the person's answer. */
export type RunFacts = {
	id: string;
	title: string;
	/** Its Bead's id and its Workflow. */
	note: string;
	state: "asks" | "building" | "paused";
	since: string;
	step: string;
	/** The login, model and thinking level its step runs on. */
	on: string;
	/** The Factory role its step's session recorded, or null where it recorded none or one the Factory does not have; where the list of the Factory's roles could not be read, the recorded role stands unchecked. */
	role: string | null;
	steps: Array<{ name: string; on: string; role: string | null; state: "done" | "now" | "next"; since?: string }>;
};

export type RunsData = {
	pages: Array<{ title: string; href: string; current: boolean }>;
	/** null while Archon cannot say what is going, with the reason as `message`. */
	projects: Array<{ name: string; runs: Array<RunFacts>; epics: Array<{ id: string; name: string; runs: Array<RunFacts> }> }> | null;
	starts?: Array<{ place: number; project: string; epic: string; title: string; note: string }>;
	held_back?: string;
	message: string | null;
};

export type Reply = { status: number; headers: IncomingHttpHeaders; body: string };

export type PageServer = {
	port: number;
	ask: (path: string, options?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Reply>;
	/** What the page's next poll is answered with. */
	data: () => Promise<PageData>;
	/** Polls until the facts hold something, and gives it; fails the test naming what never came. */
	until: <Found>(what: string, find: (data: PageData) => Found | false | null | undefined, seconds?: number) => Promise<Found>;
	/** An act of the person's own from this Mac's browser: the key the page carries, at the loopback address. */
	act: (path: string, payload: Json, headers?: Record<string, string>) => Promise<{ status: number; message: string }>;
	/** The key a page opened now carries. */
	key: () => Promise<string>;
	/** Ends this server, as an update does before the next one starts. */
	stop: () => Promise<void>;
};

/** Every Ask a project's section shows, at its own level and under its Epics. */
export const asksOf = (data: PageData, project: string): Array<Ask> => {
	const entry = data.projects.find((each) => each.project === project);

	return [...(entry?.asks ?? []), ...(entry?.epics.flatMap((epic) => epic.asks) ?? [])];
};

function isAddress(value: AddressInfo | string | null): value is AddressInfo {
	return value !== null && typeof value !== "string";
}

const freePort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const listener = createServer();
		listener.on("error", reject);
		listener.listen(0, "127.0.0.1", () => {
			const address = listener.address();
			listener.close(() => { if (isAddress(address)) {resolve(address.port);} else {reject(new Error("no port was given"));} });
		});
	});

const answers = (port: number): Promise<boolean> =>
	new Promise((resolve) => {
		const socket = connect({ host: "127.0.0.1", port }, () => { socket.destroy(); resolve(true); });
		socket.on("error", () => { resolve(false); });
	});

export const pause = (seconds: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

export const servePage = async (mac: Home, env: NodeJS.ProcessEnv = {}, binFolder = join(import.meta.dirname, "..", "..", "bin")): Promise<PageServer> => {
	const port = await freePort();
	const server = spawn("python3", [join(import.meta.dirname, "page-server.py"), String(port), binFolder], { env: { ...mac.env, HUB_CACHE_SECONDS: "0.5", ...env }, stdio: ["pipe", "ignore", "pipe"] });
	let said = "";
	server.stderr.on("data", (chunk: Buffer) => { said = `${said}${chunk.toString()}`.slice(-4000); });
	after(() => { server.kill("SIGKILL"); });

	for (let tries = 0; !(await answers(port)); tries++) {
		assert.ok(server.exitCode === null && tries < 600, `the page's server did not start: ${said}`);
		await pause(0.1);
	}

	const ask: PageServer["ask"] = (path, options = {}) =>
		new Promise((resolve, reject) => {
			const headers = { ...options.headers };

			if (options.body !== undefined) {headers["Content-Length"] = String(Buffer.byteLength(options.body));}

			const call = request({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers }, (answer) => {
				const chunks: Array<Buffer> = [];
				answer.on("data", (chunk: Buffer) => chunks.push(chunk));
				answer.on("end", () => { resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(chunks).toString("utf8") }); });
			});

			call.on("error", reject);
			call.end(options.body);
		});

	const data: PageServer["data"] = async () => promised<PageData>((await ask("/data.json")).body);
	const key: PageServer["key"] = async () => /const ACTION_KEY = "([^"]+)"/.exec((await ask("/")).body)?.[1] ?? "";
	let opened: string | undefined;

	return {
		port,
		ask,
		data,
		until: async (what, find, seconds = 30) => {
			for (const end = Date.now() + seconds * 1000; ; await pause(0.1)) {
				const found = find(await data());

				if (found) {return found;}

				assert.ok(Date.now() < end, `the page never showed ${what}`);
			}
		},
		act: async (path, payload, headers = {}) => {
			opened ??= await key();
			const reply = await ask(path, { method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json", "X-Hub-Key": opened, ...headers } });

			return { status: reply.status, message: promised<{ message: string }>(reply.body).message };
		},
		key,
		stop: async () => {
			const ended = new Promise((resolve) => { server.once("exit", resolve); });
			server.kill("SIGKILL");
			await ended;
		},
	};
};
