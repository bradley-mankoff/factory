/**
 * The assistant door's own server over a person's home, and the stand-in for GitHub's sign-in it talks to.
 *
 * The real program starts as a person starts it (its own shebang, `bin/assistant-door <port>`), on the loopback
 * address, with the stand-in GitHub named through the door's own environment. The stand-in answers only
 * the calls GitHubProvider makes of GitHub: the authorize redirect, the token exchange (which it refuses
 * unless the PKCE verifier the door forwards matches the challenge it was given), and the two API reads
 * the token verifier makes. Which GitHub account authorizes is the test's to set, so the allowed account
 * and another account can each be tried against the same running door.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer as httpServer } from "node:http";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after } from "node:test";
import { scratchDir } from "./scratch.ts";
import { promised } from "./factory-home.ts";
import type { Home, Json } from "./factory-home.ts";

const DOOR_ALLOWED_LOGIN = "door-person";
const DOOR_OTHER_LOGIN = "someone-else";
const DOOR_CLIENT_ID = "door-client-id";
const DOOR_CLIENT_SECRET = "door-client-secret";

const root = join(import.meta.dirname, "..", "..");

/** One uv cache for every door a test file starts, so the first start fetches FastMCP once and the rest reuse it. */
const uvHome = scratchDir("door-uv-");

/** One landed item waiting to reach where it goes, as factory live lists it. The waited fields are
 * the only ones two readings taken moments apart can differ in, so a comparison leaves them out. */
export type LiveWaiting = {
	id: string;
	epic: string | null;
	kind: string;
	project: string;
	landing_branch: string | null;
	stage: string;
	branch: string | null;
	landing_commit: string | null;
	landed_at: string | null;
	on_landing_branch: boolean | null;
	on_main: boolean | null;
	first_release: Json;
	installed: boolean | null;
	installed_version: Json;
	peer_installed: boolean | string | null;
	peer_version: string | null;
	peer_read_at: string | null;
	peer_answered: boolean | null;
	origin_read: boolean;
	sentence: string;
	waited?: string;
	waited_seconds?: number;
};

/** What factory_state answers, in the parts a test reads. Every part is left out rather than shown
 * empty where its source could not be read, which `unreadable` then names. */
export type DoorState = {
	read_at?: string;
	asks?: Array<{ project: string; bead?: string; kind?: string; question?: string; asked?: string }>; 
	runs?: Array<Json>;
	waiting_starts?: Array<Json>;
	held_back?: string;
	news?: Array<Json>;
	news_window_hours?: number;
	stuck?: Array<{ at?: string; kind?: string; project?: string; text: string }>; 
	out_of_work?: Array<string>;
	live?: { waiting: Array<LiveWaiting>; origin_unreadable: Array<string>; other_mac?: Json };
	unreadable?: Array<{ source: string; detail: string }>;
};

export type Door = {
	/** The account the stand-in GitHub signs in as next, and each authorize request it received. */
	github: {
		as: (login: string) => void;
		authorizes: Array<Record<string, string>>;
	};
	/** Registers a client, signs in with PKCE through the consent screen and GitHub, and gives back the access token. Throws, naming the step, when the sign-in does not complete. */
	signIn: () => Promise<string>;
	/** The tool list an MCP client is shown, with the HTTP status it was shown with. */
	tools: (token?: string) => Promise<{ status: number; names: Array<string>; body: string }>;
	/** Calls factory_state and gives back its structured answer, or the status it was refused with. */
	callState: (token: string) => Promise<{ status: number; state: DoorState | null; body: string }>;
	/** One plain HTTP request to the door, for the discovery documents a client reads before it signs in. */
	raw: (path: string) => Promise<{ status: number; body: string }>;
};

function isAddress(value: AddressInfo | string | null): value is AddressInfo {
	return value !== null && typeof value !== "string";
}

/** A loopback port nothing is listening on right now, for a door (or a refusal) of one's own. */
export const freeDoorPort = (): Promise<number> =>
	new Promise((resolve, reject) => {
		const listener = createServer();
		listener.on("error", reject);
		listener.listen(0, "127.0.0.1", () => {
			const address = listener.address();
			listener.close(() => { if (isAddress(address)) {resolve(address.port);} else {reject(new Error("no port was given"));} });
		});
	});

const answers = (baseUrl: string): Promise<boolean> =>
	fetch(`${baseUrl}/.well-known/oauth-authorization-server`, { redirect: "manual" })
		.then((reply) => reply.status === 200)
		.catch(() => false);

const pause = (seconds: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, seconds * 1000); });

const tokenFor = (login: string): string => `gho_standin_${login}`;

const userOf = (login: string): { id: number; login: string } =>
	login === DOOR_ALLOWED_LOGIN ? { id: 111, login } : { id: 222, login };

/**
 * The environment the door runs under: the fake Mac's own, the one GitHub OAuth app a person registers
 * for the door, the one account allowed through it, and the stand-in GitHub reached only because this
 * fixture names its loopback address. A real door names no stand-in and speaks to github.com itself.
 */
export const doorEnv = (mac: Home, githubPort: number, doorPort: number, overrides: Record<string, string> = {}): NodeJS.ProcessEnv => ({
	...mac.env,
	UV_CACHE_DIR: join(uvHome, "cache"),
	UV_PYTHON_INSTALL_DIR: join(uvHome, "python"),
	FACTORY_DOOR_GITHUB_CLIENT_ID: DOOR_CLIENT_ID,
	FACTORY_DOOR_GITHUB_CLIENT_SECRET: DOOR_CLIENT_SECRET,
	FACTORY_DOOR_ALLOWED_GITHUB_LOGIN: DOOR_ALLOWED_LOGIN,
	FACTORY_DOOR_GITHUB_BASE_URL: `http://127.0.0.1:${githubPort}`,
	FACTORY_DOOR_BASE_URL: `http://127.0.0.1:${doorPort}`,
	PYTHONUNBUFFERED: "1",
	...overrides,
});

/** The stand-in for GitHub's sign-in: authorize, token exchange and the verifier's two API reads. */
const serveGithub = async () => {
	let authorizing = DOOR_ALLOWED_LOGIN;
	let issued = 0;
	const codes = new Map<string, { login: string; challenge: string }>();
	const authorizes: Array<Record<string, string>> = [];

	const github = httpServer((request, reply) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");

		const send = (status: number, body: string, headers: Record<string, string> = {}) => {
			reply.writeHead(status, { "Content-Type": "application/json", ...headers });
			reply.end(body);
		};

		if (request.method === "GET" && url.pathname === "/login/oauth/authorize") {
			const query = Object.fromEntries(url.searchParams);
			authorizes.push(query);
			issued += 1;
			const code = `standin-code-${issued}`;
			codes.set(code, { login: authorizing, challenge: query["code_challenge"] ?? "" });
			const back = new URL(query["redirect_uri"] ?? "");
			back.searchParams.set("code", code);

			if (query["state"]) {back.searchParams.set("state", query["state"]);}

			reply.writeHead(302, { Location: back.toString() });
			reply.end();

			return;
		}

		if (request.method === "POST" && url.pathname === "/login/oauth/access_token") {
			const chunks: Array<Buffer> = [];
			request.on("data", (chunk: Buffer) => chunks.push(chunk));
			request.on("end", () => {
				const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
				const code = form.get("code") ?? "";
				const grant = codes.get(code);
				const basic = Buffer.from(request.headers.authorization?.replace(/^Basic /, "") ?? "", "base64").toString("utf8");

				const clientOk = basic === `${DOOR_CLIENT_ID}:${DOOR_CLIENT_SECRET}` ||
					(form.get("client_id") === DOOR_CLIENT_ID && form.get("client_secret") === DOOR_CLIENT_SECRET);

				if (!clientOk || !grant) {
					send(400, JSON.stringify({ error: "invalid_client" }));

					return;
				}

				if (grant.challenge) {
					const verifier = form.get("code_verifier") ?? "";
					const expected = createHash("sha256").update(verifier).digest("base64url");

					if (expected !== grant.challenge) {
						send(400, JSON.stringify({ error: "invalid_grant", error_description: "PKCE verifier does not match" }));

						return;
					}
				}

				codes.delete(code);
				send(200, JSON.stringify({ access_token: tokenFor(grant.login), token_type: "bearer", scope: "user" }));
			});

			return;
		}

		const login = (request.headers.authorization ?? "").replace(/^Bearer gho_standin_/, "");

		if (request.method === "GET" && url.pathname === "/user") {
			if (login !== DOOR_ALLOWED_LOGIN && login !== DOOR_OTHER_LOGIN) {
				send(401, JSON.stringify({ message: "Bad credentials" }));

				return;
			}

			const user = userOf(login);
			send(200, JSON.stringify({ ...user, name: user.login, email: `${user.login}@example.com` }));

			return;
		}

		if (request.method === "GET" && url.pathname === "/user/repos") {
			if (login !== DOOR_ALLOWED_LOGIN && login !== DOOR_OTHER_LOGIN) {
				send(401, JSON.stringify({ message: "Bad credentials" }));

				return;
			}

			send(200, "[]", { "x-oauth-scopes": "user" });

			return;
		}

		send(404, "{}");
	});

	const port = await freeDoorPort();
	await new Promise<void>((resolve) => { github.listen(port, "127.0.0.1", resolve); });

	return {
		port,
		authorizes,
		as: (login: string) => { authorizing = login; },
		close: () => { github.close(); },
		stop: () => new Promise<void>((resolve) => { github.close(() => resolve()); }),
	};
};

/** The JSON an MCP reply carries, out of the server-sent event frame the door answers in. */
const dataLine = (body: string): string => {
	const lines = body.split("\n").filter((line) => line.startsWith("data:"));

	return lines.at(-1)?.slice("data:".length).trim() ?? body;
};

export const serveDoor = async (mac: Home, overrides: Record<string, string> = {}): Promise<Door> => {
	const github = await serveGithub();
	const port = await freeDoorPort();
	const baseUrl = `http://127.0.0.1:${port}`;

	// detached, so the door is killed as its whole group: uv stays the python server's parent, and
	// killing uv alone leaves the server holding this process's pipes (and its port) behind.
	const child = spawn(join(root, "bin", "assistant-door"), [String(port)], {
		env: doorEnv(mac, github.port, port, overrides),
		stdio: ["pipe", "ignore", "pipe"],
		detached: true,
	});

	const killDoor = (): void => {
		if (child.pid !== undefined) {
			try {
				process.kill(-child.pid, "SIGKILL");

				return;
			} catch {
				// No group to kill: the child itself is all there is.
			}
		}

		child.kill("SIGKILL");
	};

	let said = "";
	child.stderr.on("data", (chunk: Buffer) => { said = `${said}${chunk.toString()}`.slice(-4000); });
	after(() => { killDoor(); github.close(); });

	for (let tries = 0; !(await answers(baseUrl)); tries++) {
		assert.ok(child.exitCode === null && tries < 300, `the door did not start: ${said}`);
		await pause(1);
	}

	const raw: Door["raw"] = async (path) => {
		const reply = await fetch(`${baseUrl}${path}`, { redirect: "manual" });

		return { status: reply.status, body: await reply.text() };
	};

	const signIn: Door["signIn"] = async () => {
		const redirectUri = "http://127.0.0.1:9999/callback";

		const registered = await fetch(`${baseUrl}/register`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				client_name: "door test client",
				redirect_uris: [redirectUri],
				response_types: ["code"],
				grant_types: ["authorization_code", "refresh_token"],
				scope: "user",
				token_endpoint_auth_method: "none",
			}),
		});

		const registeredBody = await registered.text();
		assert.equal(registered.status, 201, `registering a client was refused: ${registeredBody}`);
		const clientId = promised<{ client_id: string }>(registeredBody).client_id;

		const verifier = randomBytes(32).toString("base64url");
		const challenge = createHash("sha256").update(verifier).digest("base64url");
		const authorize = new URL(`${baseUrl}/authorize`);
		authorize.searchParams.set("response_type", "code");
		authorize.searchParams.set("client_id", clientId);
		authorize.searchParams.set("redirect_uri", redirectUri);
		authorize.searchParams.set("scope", "user");
		authorize.searchParams.set("state", "door-test-state");
		authorize.searchParams.set("code_challenge", challenge);
		authorize.searchParams.set("code_challenge_method", "S256");
		authorize.searchParams.set("resource", `${baseUrl}/mcp`);

		// The door's sign-in rides on cookies it sets along the way, as a browser would carry them:
		// the consent screen's cookie goes back with the approval, and the callback is answered
		// only for a browser still holding the cookie the authorize step set.
		const jar = new Map<string, string>();

		const keepCookies = (reply: Response): void => {
			for (const set of reply.headers.getSetCookie()) {
				const [pair] = set.split(";");
				const at = pair.indexOf("=");

				if (at > 0 && pair) {jar.set(pair.slice(0, at).trim(), pair.slice(at + 1));}
			}
		};

		const cookieHeader = (): string => [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");

		const asked = await fetch(authorize, { redirect: "manual" });
		keepCookies(asked);
		assert.equal(asked.status, 302, `authorize was not answered with the consent screen: ${asked.status} ${await asked.text()}`);
		const consentUrl = new URL(asked.headers.get("location") ?? "", baseUrl);

		const consentPage = await fetch(consentUrl, { redirect: "manual" });
		keepCookies(consentPage);
		assert.equal(consentPage.status, 200, `the consent screen was not shown: ${consentPage.status}`);
		const fields: Record<string, string> = {};

		for (const match of (await consentPage.text()).matchAll(/name="([^"]+)" value="([^"]*)"/g)) {
			if (match[1] && match[2]) {fields[match[1]] = match[2];}
		}

		fields["action"] = "approve";
		const approvedHeaders = new Headers({ "Content-Type": "application/x-www-form-urlencoded" });

		if (cookieHeader()) {approvedHeaders.set("Cookie", cookieHeader());}

		const approved = await fetch(consentUrl, {
			method: "POST",
			redirect: "manual",
			headers: approvedHeaders,
			body: new URLSearchParams(fields).toString(),
		});

		assert.equal(approved.status, 302, `the consent screen refused the approval: ${approved.status} ${await approved.text()}`);

		keepCookies(approved);
		const atGithub = await fetch(approved.headers.get("location") ?? "", { redirect: "manual" });
		assert.equal(atGithub.status, 302, `the stand-in GitHub did not send the code back: ${atGithub.status} ${await atGithub.text()}`);

		const callback = await fetch(atGithub.headers.get("location") ?? "", { redirect: "manual", headers: { Cookie: cookieHeader() } });
		assert.equal(callback.status, 302, `the door refused the GitHub sign-in at its callback: ${callback.status} ${await callback.text()}`);
		const back = new URL(callback.headers.get("location") ?? "");
		const code = back.searchParams.get("code");
		assert.ok(code, `the door sent no code back to the client: ${back}`);

		const tokenReply = await fetch(`${baseUrl}/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				redirect_uri: redirectUri,
				code_verifier: verifier,
				resource: `${baseUrl}/mcp`,
				client_id: clientId,
			}).toString(),
		});

		const tokenBody = await tokenReply.text();
		assert.equal(tokenReply.status, 200, `the token exchange was refused: ${tokenBody}`);

		return promised<{ access_token: string }>(tokenBody).access_token;
	};

	const rpc = async (token: string | undefined, method: string, params: Record<string, Json>, sessionId?: string) => {
		const headers = new Headers({
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		});

		if (sessionId) {headers.set("Mcp-Session-Id", sessionId);}

		if (token) {headers.set("Authorization", `Bearer ${token}`);}

		try {
			const reply = await fetch(`${baseUrl}/mcp`, {
				method: "POST",
				redirect: "manual",
				headers,
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			});

			const body = await reply.text();

			return { status: reply.status, sessionId: reply.headers.get("mcp-session-id") ?? sessionId, body };
		} catch (error) {
			return { status: 0, sessionId, body: String(error) };
		}
	};

	const session = async (token?: string) => {
		const began = await rpc(token, "initialize", {
			protocolVersion: "2025-03-26",
			capabilities: {},
			clientInfo: { name: "door test client", version: "0" },
		});

		if (began.status !== 200) {return { status: began.status, sessionId: undefined, body: began.body };}

		const headers = new Headers({
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		});

		if (began.sessionId) {headers.set("Mcp-Session-Id", began.sessionId);}

		if (token) {headers.set("Authorization", `Bearer ${token}`);}

		await fetch(`${baseUrl}/mcp`, {
			method: "POST",
			headers,
			body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
		});

		return { status: 200, sessionId: began.sessionId, body: began.body };
	};

	const tools: Door["tools"] = async (token) => {
		const began = await session(token);

		if (began.status !== 200) {return { status: began.status, names: [], body: began.body };}

		const listed = await rpc(token, "tools/list", {}, began.sessionId);
		const names: Array<string> = [];

		if (listed.status === 200) {
			const result = promised<{ result?: { tools?: Array<{ name: string }> } }>(dataLine(listed.body)).result;

			for (const tool of result?.tools ?? []) {names.push(tool.name);}
		}

		return { status: listed.status, names, body: listed.body };
	};

	const callState: Door["callState"] = async (token) => {
		const began = await session(token);

		if (began.status !== 200) {return { status: began.status, state: null, body: began.body };}

		const called = await rpc(token, "tools/call", { name: "factory_state", arguments: {} }, began.sessionId);

		if (called.status !== 200) {return { status: called.status, state: null, body: called.body };}

		const result = promised<{ result?: { structuredContent?: DoorState; content?: Array<{ text?: string }> } }>(dataLine(called.body)).result;
		let state: DoorState | null = result?.structuredContent ?? null;

		if (!state && result?.content?.[0]?.text) {state = promised<DoorState>(result.content[0].text);}

		return { status: called.status, state, body: called.body };
	};

	return {
		github: { as: github.as, authorizes: github.authorizes },
		signIn,
		tools,
		callState,
		raw,
	};
};
