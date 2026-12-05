/**
 * FactoryClaw's settings and instructions, read from the workspace install fills: it checks
 * nothing about Claude usage and cannot run such a check even if told to, because the Chains
 * carry a Project Manager and its reviews past an account that runs out, and the model-roles
 * skill holds the Human's model preferences (fac-vse). It reaches its Project Managers
 * through herdr's default server, the one the Human's own windows attach to, so it finds the
 * Project Manager he started himself instead of opening a second (fac-6l8). The seam is
 * installation: scripts/install.sh runs against a temporary Mac, and the test reads back the
 * allowlist it sent OpenClaw, the model catalog it wrote there, the helpers it installed and
 * the instructions it put in FactoryClaw's workspace.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, projectRepo } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** A Profile that opts into FactoryClaw on the default paths; the shipped example stays neutral. */
const clawProfile = [
	"OUTER_LAYER=factoryclaw",
	"CONNECTORS=factoryclaw",
	"LANDING=pull-request",
	"WORKSPACE=project",
	"PM_MODEL=chain/pm",
	"BOARD_PORT=3917",
	"CHAINS=$HOME/.config/factory/chains.json",
	"ARCHON_HOME=$HOME/.local/share/factory/archon",
	"LIBRARY=$HOME/.local/share/factory/archon/workflows",
	"FACTORYCLAW_MODEL=opencode-go/muse-spark-1.3-contributor",
	"FACTORYCLAW_THINKING=high",
	'FACTORY_ADDONS="commands login-jobs"',
].join("\n") + "\n";

/** Install into a fresh Mac whose Profile names FactoryClaw as the outer layer. */
const installedMac = (): Mac => {
	const mac = makeMac({ profile: clawProfile });
	const result = mac.install();

	if (result.status !== 0) {
		// The test's own finally has not started yet, so this path tidies up after a failed
		// install itself rather than leaving the temporary Mac behind.
		rmSync(dirname(mac.home), { recursive: true, force: true });
		assert.fail(result.stderr || result.stdout);
	}

	return mac;
};

/** FactoryClaw's own instruction files: its three files and the skills install copies beside them. */
const instructionFiles = (mac: Mac): Array<{ file: string; text: string }> => {
	const workspace = join(mac.home, ".openclaw", "workspace-factoryclaw");
	const files = ["AGENTS.md", "BOOT.md", "HEARTBEAT.md"].map((name) => join(workspace, name));

	for (const skill of readdirSync(join(workspace, "skills"))) {
		// plain-voice is the Human's skill for writing messages, not FactoryClaw's routing.
		if (skill !== "plain-voice") {files.push(join(workspace, "skills", skill, "SKILL.md"));}
	}

	return files.map((file) => ({ file, text: readFileSync(file, "utf8") }));
};

/**
 * FactoryClaw's plugin reload fails when OpenClaw's gateway is not loaded or still draining
 * admitted work, and the old plugin generation staying active is safe (fac-hdc). Install
 * says so and carries on, so the projects after that step are still set up.
 */
void test("a FactoryClaw plugin reload that fails warns and leaves every project set up", () => {
	const mac = makeMac({ profile: clawProfile, pluginReloadFails: true });

	try {
		const repo = projectRepo(mac);
		const result = mac.install();
		assert.match(result.stderr, /note: workshop-catch's reload/, "install says the reload did not finish");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(
			readFileSync(join(repo, ".archon", ".env"), "utf8"),
			/FACTORY_PM_AGENT=pm-repo/,
			"the listed project is set up after the failed reload",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install registers FactoryClaw's model in OpenClaw's catalog with the route OpenCode Go serves it on", () => {
	const mac = installedMac();

	try {
		const config = JSON.parse(readFileSync(join(mac.home, ".openclaw", "openclaw.json"), "utf8"));
		assert.equal(config.agents.entries.factoryclaw.model, "opencode-go/muse-spark-1.3-contributor", "the registered model is the one the Profile names");
		const models: Array<{ id: string }> = config.models.providers["opencode-go"].models;
		// The route is the one OpenCode Go publishes for Muse Spark 1.3 Contributor: an OpenAI
		// Responses model on its Go endpoint, with reasoning on so the Profile's high level
		// still applies (fac-s0q).
		assert.deepEqual(
			models.find((model) => model.id === "muse-spark-1.3-contributor"),
			{
				id: "muse-spark-1.3-contributor",
				name: "Muse Spark 1.3 Contributor",
				api: "openai-responses",
				baseUrl: "https://opencode.ai/inference/go/openai/v1",
				reasoning: true,
			},
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("OpenClaw resolves FactoryClaw's model after install, so its turns no longer fail with Unknown model", () => {
	const mac = installedMac();

	try {
		const resolved = spawnSync("openclaw", ["models", "list", "--agent", "factoryclaw", "--json"], { encoding: "utf8", env: mac.env });
		assert.equal(resolved.status, 0, resolved.stderr || resolved.stdout);
		const listed: Array<{ key: string }> = JSON.parse(resolved.stdout).models;
		assert.ok(
			listed.some((model) => model.key === "opencode-go/muse-spark-1.3-contributor"),
			"the model FactoryClaw runs is among those OpenClaw resolves for it",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install keeps a model the Mac already registered under OpenCode Go's account", () => {
	const mac = makeMac({ profile: clawProfile });
	const alreadyRegistered = { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", api: "openai-completions", baseUrl: "https://opencode.ai/zen/go/v1" };
	writeFileSync(join(mac.home, ".openclaw", "openclaw.json"), JSON.stringify({ models: { providers: { "opencode-go": { models: [alreadyRegistered] } } } }));

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const models: Array<{ id: string }> = JSON.parse(readFileSync(join(mac.home, ".openclaw", "openclaw.json"), "utf8")).models.providers["opencode-go"].models;
		assert.deepEqual(models.map((model) => model.id), ["deepseek-v4.1-flash", "muse-spark-1.3-contributor"]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The JSON values a parsed approval can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed approval, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one allowlist entry before the test reads its command. */
function isAllowEntry(value: unknown): value is { pattern: string; argPattern?: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("pattern" in value) || !isString(value.pattern)) {
		return false;
	}

	if ("argPattern" in value && !isString(value.argPattern)) {
		return false;
	}

	return true;
}

/** A guard that checks the allowlist before the test reads the commands it names. */
function isAllowlist(value: unknown): value is Array<{ pattern: string; argPattern?: string }> {
	return Array.isArray(value) && value.every(isAllowEntry);
}

/** The allowlist install sends OpenClaw for FactoryClaw: the four commands it may run, and nothing else. */
const factoryclawAllowlist = (mac: Mac): Array<{ pattern: string; argPattern?: string }> => {
	const parsed: unknown = JSON.parse(logOf(mac.logs.approvals));

	if (!isRecord(parsed) || !("agents" in parsed)) {
		throw new Error("the approvals log holds no agents section");
	}

	const agents: unknown = parsed.agents;

	if (!isRecord(agents) || !("factoryclaw" in agents)) {
		throw new Error("the approvals log holds no factoryclaw entry");
	}

	const entry: unknown = agents.factoryclaw;

	if (!isRecord(entry) || !("allowlist" in entry)) {
		throw new Error("the factoryclaw entry holds no allowlist");
	}

	if (!isAllowlist(entry.allowlist)) {
		throw new Error("the approvals log holds no allowlist");
	}

	return entry.allowlist;
};

void test("install gives FactoryClaw exactly the four commands, with no Claude usage check among them", () => {
	const mac = installedMac();

	try {
		// The four commands, and no Claude usage check among them (fac-vse).
		const allowed = factoryclawAllowlist(mac);
		assert.deepEqual(allowed, [
			{ pattern: "herdr" },
			{ pattern: "launchctl", argPattern: String.raw`^start factory\.herdr$` },
			{ pattern: "bd", argPattern: String.raw`^-C \S+ (show|list|ready|comments)( |$)` },
			{ pattern: realpathSync(join(mac.home, ".local", "bin", "archon")), argPattern: "^workflow (status|runs|attention)( |$)" },
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install leaves no Claude usage helper among the installed helpers", () => {
	const mac = installedMac();

	try {
		const bin = join(mac.home, ".local", "share", "factory", "bin");
		assert.equal(existsSync(join(bin, "claude-usage")), false, "the Claude usage helper is not installed");

		// The helpers the Workflows and the Project Manager call are installed too, so the check
		// above is about this one helper rather than an install that copied no helper.
		for (const helper of ["node-prompts", "land"]) {assert.ok(existsSync(join(bin, helper)), `${helper} is installed`);}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("FactoryClaw's installed instructions say nothing about Claude", () => {
	const mac = installedMac();

	try {
		for (const { file, text } of instructionFiles(mac)) {
			assert.doesNotMatch(text, /claude/i, `${file} says nothing about Claude`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** One skill as install leaves it in FactoryClaw's workspace. */
const skillText = (mac: Mac, skill: string): string => {
	const found = instructionFiles(mac).find(({ file }) => file.endsWith(join("skills", skill, "SKILL.md")));
	assert.ok(found, `install puts the ${skill} skill in FactoryClaw's workspace`);

	return found.text;
};

/** The part of a skill under one heading, so a check reads the steps that carry the behaviour. */
const skillSection = (text: string, heading: string): string => {
	const from = text.indexOf(`## ${heading}`);
	assert.ok(from >= 0, `the skill has a ${heading} section`);
	const to = text.indexOf("\n## ", from + 1);

	return text.slice(from, to === -1 ? undefined : to);
};

/** Where one step sits in a section, so a step the section lacks fails here rather than in an order check. */
const stepAt = (text: string, step: string): number => {
	const at = text.indexOf(step);
	assert.ok(at >= 0, `the steps name ${step}`);

	return at;
};

void test("the panes skill finds a running Project Manager by its pane label and pi agent in herdr pane list", () => {
	const mac = installedMac();

	try {
		const start = skillSection(skillText(mac, "panes"), "Start");
		// herdr names an agent only once it has detected pi, which is after the launcher has
		// exec'd pi, so no launcher can name one before it starts (fac-jke). project-manager/start
		// labels its pane before pi starts, so the pane's label together with the agent on it
		// is what says a Project Manager is running (fac-2gy). The Human's own `pm` starts a
		// Project Manager in this same server and labels the pane the same way, so this look
		// finds his too (fac-6l8).
		assert.match(start, /herdr pane list/, "Start reads herdr pane list");
		assert.match(start, /`label`/, "Start finds the pane by its label");
		assert.match(start, /`agent` is `pi`/, "Start checks for the pi agent on that pane");
		assert.ok(
			stepAt(start, "herdr pane list") < stepAt(start, 'as "Open" below says'),
			"Start looks in the list before it opens a pane",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the panes skill prompts the Project Manager it found, instead of opening a second for the project", () => {
	const mac = installedMac();

	try {
		const start = skillSection(skillText(mac, "panes"), "Start");
		assert.ok(
			stepAt(start, "herdr agent prompt <pane id>") < stepAt(start, 'as "Open" below says'),
			"Start prompts the pane it found before it opens one",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the panes skill lists a project as running when its labelled pane has the pi agent", () => {
	const mac = installedMac();

	try {
		const list = skillSection(skillText(mac, "panes"), "List");
		assert.match(list, /herdr pane list/, "List reads herdr pane list");
		assert.match(list, /`label`/, "List finds each project by its pane's label");
		assert.match(list, /`agent`/, "List checks the agent on that pane");
		assert.match(list, /`pi`/, "List counts a project as running only when pi runs in its pane");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/**
 * One relay skill finds its Project Manager's pane in `herdr pane list`, by the pane's `label`
 * and the `pi` agent on it, before it types into that pane. A pane carries its label from
 * before pi starts, so the label and the agent on that pane are what say the Project Manager
 * is running, never an agent's name (fac-jke, fac-2gy).
 */
const assertRelayFindsThePane = (skill: string, prompt: string): void => {
	const mac = installedMac();

	try {
		const text = skillText(mac, skill);
		assert.match(text, /herdr pane list/, `${skill} reads herdr pane list`);
		assert.match(text, /`label`/, `${skill} finds the pane by its label`);
		assert.match(text, /`agent` is `pi`/, `${skill} checks for the pi agent on that pane`);
		assert.ok(
			stepAt(text, "herdr pane list") < stepAt(text, prompt),
			`${skill} looks the pane up before it types into it`,
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

void test("relay-idea finds the Project Manager's pane by its label in herdr pane list", () => {
	// The Idea goes into the pane the project runs in.
	assertRelayFindsThePane("relay-idea", "herdr agent prompt <pane id>");
});

void test("relay-message finds the Project Manager's pane by its label in herdr pane list", () => {
	// The Human's answer goes back into the pane that asked, found the same way.
	assertRelayFindsThePane("relay-message", "herdr agent prompt <pane id>");
});

void test("FactoryClaw's installed instructions never look a Project Manager up by an agent name", () => {
	const mac = installedMac();

	try {
		for (const { file, text } of instructionFiles(mac)) {
			// herdr gives an agent a name only once it has detected pi, after the launcher has
			// exec'd it, so a name can never say whether a Project Manager runs (fac-jke). The
			// pane's label and its pi agent are what say that instead (fac-2gy).
			assert.doesNotMatch(text, /herdr agent (get|list)/, `${file} finds a Project Manager by its pane, not its agent`);
			assert.doesNotMatch(text, /(agent|Project Manager)'s `name`/, `${file} names no agent's name field for a Project Manager`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("FactoryClaw's installed instructions name no herdr session", () => {
	const mac = installedMac();

	try {
		for (const { file, text } of instructionFiles(mac)) {
			assert.doesNotMatch(
				text,
				/--session|session attach factory|session `factory`/,
				`${file} names no herdr session, so FactoryClaw sees the panes the Human sees`,
			);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The relay-message skill's steps for an answer coming back, where its checks live. */
const answerSteps = (mac: Mac): string =>
	skillSection(skillText(mac, "relay-message"), "From the Human back to a Project Manager");

/**
 * What waits on the Human exists as state in two places, and the Human may answer an item in a
 * Project Manager's pane rather than through this chat, so an answer relayed without a look at
 * that state lands on a question that is gone (fac-auj). A Human gate lives in the Run's
 * attention queue, which Archon lists in the project's repo.
 */
void test("relay-message checks a Human gate is still open before it types the answer into the pane", () => {
	const mac = installedMac();

	try {
		const answer = answerSteps(mac);
		assert.match(answer, /archon workflow attention --json/, "the answer step names the attention queue's command");
		assert.match(answer, /working folder/, "the answer step runs it in the project's repo, which is what scopes it to that project");
		assert.match(answer, /`runId` is that one/, "the answer step compares the Run the gate belongs to with the item's `runId`, the field archon lists it under");
		assert.ok(
			stepAt(answer, "archon workflow attention --json") < stepAt(answer, "herdr agent prompt <pane id>"),
			"the answer step checks the gate before it types anything into the pane",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Every Ask but a gate is held by its Bead's label, which `factory answer` swaps and the
 * Project Manager removes once it has acted (fac-3mz.6). */
void test("relay-message checks an Ask is still open on its Bead's label before it types the answer into the pane", () => {
	const mac = installedMac();

	try {
		const answer = answerSteps(mac);
		assert.match(answer, /bd -C <repo> show/, "the answer step reads the Bead");
		assert.match(answer, /`waiting-on-human`/, "the answer step names the label that says the Ask is open");
		assert.match(answer, /`answered`/, "the answer step names the label that shows it was answered");
		assert.ok(
			stepAt(answer, "bd -C <repo> show") < stepAt(answer, "herdr agent prompt <pane id>"),
			"the answer step checks the Ask before it types anything into the pane",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** An item answered before means the answer is already in the record, so nothing is relayed. */
void test("relay-message tells the Human where an answered item was answered instead of typing into the pane", () => {
	const mac = installedMac();

	try {
		const answer = answerSteps(mac);
		assert.match(answer, /type nothing into the pane/, "the answer step types no answer for an item already answered");
		assert.match(answer, /`→ <Product>: already answered in its window/, "the answer step replies with the one line that says where it was answered");
		assert.ok(
			stepAt(answer, "already answered in its window") < stepAt(answer, "herdr agent prompt <pane id>"),
			"the answer step says what to reply before it gets to typing into the pane",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** FactoryClaw's own rules, where what it may tell the Human lives. */
const agentsRules = (mac: Mac): string => {
	const agents = instructionFiles(mac).find(({ file }) => file.endsWith("AGENTS.md"));
	assert.ok(agents, "install puts AGENTS.md in FactoryClaw's workspace");

	return skillSection(agents.text, "Rules");
};

void test("FactoryClaw's instructions never tell the Human an answer is queued", () => {
	const mac = installedMac();

	try {
		const rules = agentsRules(mac);
		assert.match(rules, /never tell the Human that a message or an answer is queued/i, "the rules forbid calling an answer queued");
		assert.match(rules, /nothing queues/, "the rules say why: nothing queues, so an undelivered message is dropped");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A pane that cannot be reached means nothing was delivered, so the Human must hear it. */
void test("FactoryClaw's instructions say so plainly when a Project Manager's pane cannot be reached", () => {
	const mac = installedMac();

	try {
		const rules = agentsRules(mac);
		assert.match(rules, /`→ <Product>: I could not reach its Project Manager/, "the rules give the line that says the pane was not reached");
		assert.match(rules, /send it again in a while/, "the rules ask the Human to send it again later rather than promising it will arrive");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** FactoryClaw can look at the queue that says whether a gate still waits, and nothing more of it. */
void test("install lets FactoryClaw read a Run's attention queue but not answer a gate itself", () => {
	const mac = installedMac();

	try {
		const allowed = factoryclawAllowlist(mac);
		const archon = allowed.find(({ pattern }) => pattern === realpathSync(join(mac.home, ".local", "bin", "archon")));
		assert.ok(archon?.argPattern, "the archon entry carries arguments, so FactoryClaw reaches only the commands install allows");
		assert.match("workflow attention --json", new RegExp(archon.argPattern), "the queue the relay-message skill reads is allowed");
		assert.doesNotMatch("workflow approve 3f2a", new RegExp(archon.argPattern), "answering a gate is not: the Human's answer goes through the Project Manager");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The instructions and the allowlist are two halves of one contract, so both name the check. */
void test("FactoryClaw's instructions name the attention queue among the commands it may run", () => {
	const mac = installedMac();

	try {
		assert.match(agentsRules(mac), /archon workflow[^.]*attention/, "the rules let FactoryClaw read the attention queue its answer check needs");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A check that could not be made is not the same as an item that was answered. */
void test("relay-message says it could not check when the attention queue fails, rather than calling a gate answered", () => {
	const mac = installedMac();

	try {
		const answer = answerSteps(mac);
		assert.match(answer, /could not check/, "the answer step says when the check itself failed");
		assert.ok(
			stepAt(answer, "could not check") < stepAt(answer, "herdr agent prompt <pane id>"),
			"the answer step says that before it gets to typing into the pane",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
