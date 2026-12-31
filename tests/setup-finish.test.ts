/**
 * The rest of the guided first run (fac-amz.3): the model roles, the projects folder, the two
 * add-on lists, herdr not blocking the start, and the phone choice. The seam is setup's
 * command, `scripts/setup <step>`, run on a temporary Mac with stand-ins at the system's edges
 * (the install fixture's pi, brew, herdr and the rest), and SETUP.md read the way a newcomer's
 * agent reads it. The test checks what the step prints and what the Mac's Profile holds; it
 * misses what a real pi sign-in and a real phone app do, which a live first run proves.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, preparedMac, profileValue, repoRoot, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Chains a test writes, with models and levels that are not any Mac's shipped example's. */
const testChains = {
	pm: [{ model: "test-provider/pm-model", thinking: "high" }],
	em: [{ model: "test-provider/em-model", thinking: "medium" }],
	eo: [{ model: "test-provider/eo-model", thinking: "low" }],
	gm: [{ model: "test-provider/gm-model", thinking: "low" }],
	work: [{ model: "test-provider/work-model", thinking: "max" }],
	"work-advisor": [{ model: "test-provider/work-advisor-model", thinking: "high" }],
	landing: [{ model: "test-provider/landing-model", thinking: "medium" }],
	review: [{ model: "test-provider/review-model", thinking: "medium" }],
	"spec-check": [{ model: "test-provider/spec-check-model", thinking: "low" }],
	demo: [{ model: "test-provider/demo-model", thinking: "low" }],
	scout: [{ model: "test-provider/scout-model", thinking: "low" }],
};

/** Every Factory role, in the order bin/archon-roles names them and setup asks them. */
const factoryRoles: Array<keyof typeof testChains> = ["pm", "em", "eo", "gm", "work", "work-advisor", "landing", "review", "spec-check", "demo", "scout"];

/** The only models the stand-in pi-chains-config offers, as a signed-in Mac's program would. */
const offeredModels = ["test-provider/alpha-model", "test-provider/beta-model"];

/** The Chains file a Mac with no Profile reads. */
const chainsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "chains.json");

/** Write a Chains file with known models, so a test's expected lines come from itself. */
const writeChains = (mac: Mac, chains: Partial<typeof testChains>): string => {
	const path = chainsFile(mac);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(chains, null, 2)}\n`);

	return path;
};

/** A pi sign-in, as pi keeps one: a non-empty auth.json in the person's pi folder. */
const signIn = (mac: Mac): void => {
	const path = join(mac.home, ".pi", "agent", "auth.json");
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, '{"test-provider":{"type":"oauth","access":"token"}}\n');
};

/** One setup step, as the agent runs it, with the environment the test gives it. */
const setupWith = (mac: Mac, env: NodeJS.ProcessEnv, ...args: Array<string>) =>
	spawnSync(join(repoRoot, "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env });

/** One setup step with the Mac's own environment. */
const setup = (mac: Mac, ...args: Array<string>) => setupWith(mac, mac.env, ...args);

/** One step with the person's yes, which must succeed; a test reads what it printed. */
const setupWithYes = (mac: Mac, step: string, ...rest: Array<string>): string => {
	const result = setup(mac, step, "--yes", ...rest);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** The Profile's value for a key, read by sourcing the file, as a shell would leave it. */
const profile = (mac: Mac, key: string): string => profileValue(mac.home, mac.profile, key);

/** A Mac after the guided run's factory step, as setup leaves it before the person's choices:
 * a copy of the one template this file built with that step. */
const setupMac = (): Mac => preparedMac("factory-step", (template) => {setupWithYes(template, "factory");}, () => makeMac({ bare: true }));

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** A stand-in pi-chains-config program: the settings program another repo ships, at the system's edge. Its get document offers only the given models, and its set records each document it is fed and keeps the roles and Chains it was set, so a later get shows them. Each call also records its arguments and the Chains file it was given. */
type ChainsConfigStandin = { program: string; log: string; calls: string; refreshLog: string };

/** The stand-in program's kept state: the roles it holds, and each role's Chain entries. */
type ChainsConfigState = {
	roles: Array<string>;
	chains: Record<string, Array<{ model: string; thinking: string; seats: Array<string>; fast: boolean }>>;
};

/** Make the stand-in program and its starting Chains state, in the roles the Mac already has. */
const makeChainsConfigStandin = (mac: Mac, initial: ChainsConfigState): ChainsConfigStandin => {
	const program = join(mac.home, "bin", "pi-chains-config");
	const statePath = join(mac.home, "pi-chains-config-state.json");
	const log = join(mac.home, "pi-chains-config.log");
	const calls = join(mac.home, "pi-chains-config-calls.log");
	writeFileSync(statePath, JSON.stringify(initial));

	const body = `import json, os, sys

state_path = ${JSON.stringify(statePath)}
with open(${JSON.stringify(calls)}, "a") as calls:
    calls.write(" ".join(sys.argv[1:]) + " PI_CHAINS_FILE=" + os.environ.get("PI_CHAINS_FILE", "") + "\\n")
state = json.load(open(state_path))
roles, chains = state["roles"], state["chains"]
if next((each for each in sys.argv[1:] if each in ("get", "set")), "") == "set":
    given = sys.stdin.read()
    with open(${JSON.stringify(log)}, "a") as log:
        log.write(given + "\\n---\\n")
    values = json.loads(given).get("values", {})
    if isinstance(values.get("roles"), list):
        roles = [role["name"] for role in values["roles"]]
        for role in roles:
            chains.setdefault(role, [])
    chains.update({key[6:]: value for key, value in values.items() if key.startswith("chain.")})
    with open(state_path, "w") as kept:
        json.dump({"roles": roles, "chains": chains}, kept)


def choices(names):
    return [{"id": name, "text": name} for name in names]


entry_fields = [
    {"id": "model", "name": "Model", "kind": "choice", "choices": choices(${JSON.stringify(offeredModels)})},
    {"id": "thinking", "name": "Thinking", "kind": "choice", "choices": choices(["off", "minimal", "low", "medium", "high", "xhigh", "max"])},
    {"id": "seats", "name": "Seats", "kind": "choices", "choices": []},
    {"id": "fast", "name": "Fast", "kind": "toggle"},
]
fields = [{"id": "roles", "name": "Roles", "kind": "entries", "group": "Chains", "entryFields": [{"id": "name", "name": "Name", "kind": "text"}], "value": [{"name": role} for role in roles]}]
fields += [{"id": "chain." + role, "name": role, "kind": "entries", "group": "Chains", "entryFields": entry_fields, "value": chains.get(role, [])} for role in roles]
print(json.dumps({"schema": "bar-config/1", "source": "pi-chains", "title": "Chains", "fields": fields}, indent=2, ensure_ascii=False))`;

	stub(program, body, "/usr/bin/env -S python3 -E -S");

	// The installed model catalog refresh, where install puts it on a Mac whose Factory is
	// installed: the stand-in only records that the walk ran it after writing the Chains file.
	const refreshLog = join(mac.home, "refresh-models.log");
	stub(join(mac.home, ".local", "share", "factory", "bin", "refresh-models"), `printf '%s\\n' refreshed >> "${refreshLog}"`);

	return { program, log, calls, refreshLog };
};

/** The starting Chains state in which every role already runs on its testChains model. */
const currentState = (): ChainsConfigState => ({
	roles: [...factoryRoles],
	chains: Object.fromEntries(
		factoryRoles.map((role) => [
			role,
			(testChains[role] ?? []).map((entry) => ({ ...entry, seats: [], fast: false })),
		]),
	),
});

/** One models step feeding it the person's answers on standard input, whatever it decides. */
const runModels = (
	mac: Mac,
	standin: ChainsConfigStandin,
	answers: string,
	envExtra: NodeJS.ProcessEnv = {},
	...rest: Array<string>
) =>
	spawnSync(join(repoRoot, "scripts", "setup"), ["models", "--yes", ...rest], {
		cwd: mac.home,
		encoding: "utf8",
		env: { ...mac.env, FACTORY_PI_CHAINS_CONFIG: standin.program, ...envExtra },
		input: answers,
	});

/** One models step that must succeed, and returning what it printed. */
const runModelsAsking = (
	mac: Mac,
	standin: ChainsConfigStandin,
	answers: string,
	envExtra: NodeJS.ProcessEnv = {},
	...rest: Array<string>
): string => {
	const result = runModels(mac, standin, answers, envExtra, ...rest);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** The JSON values a set document can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** One document the stand-in program was fed by a set call. */
type SetDocument = { schema: string; values: Record<string, JsonValue> };

/** A guard that checks one set document before the test compares it whole. */
function isSetDocument(value: unknown): value is SetDocument {
	return (
		typeof value === "object" &&
		value !== null &&
		"schema" in value &&
		"values" in value &&
		typeof value.schema === "string" &&
		typeof value.values === "object" &&
		value.values !== null &&
		!Array.isArray(value.values)
	);
}

/** Every set document the stand-in program was fed, in the order it got them. */
const setDocuments = (standin: ChainsConfigStandin): Array<SetDocument> =>
	logOf(standin.log)
		.split("\n---\n")
		.filter((part) => part.trim() !== "")
		.map((part) => {
			const parsed: unknown = JSON.parse(part);

			if (!isSetDocument(parsed)) {
				throw new Error("the stand-in was fed a document that is not a set document");
			}

			return parsed;
		});

/** A Mac's environment with the provider keys removed, so only its auth.json decides. */
const withoutApiKeys = (mac: Mac): NodeJS.ProcessEnv => {
	const env = { ...mac.env };

	for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "GOOGLE_API_KEY"]) {delete env[key];}

	return env;
};

void test("the models step sends a person with no sign-in to pi's own /login", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setupWith(mac, withoutApiKeys(mac), "models", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /\/login/, "the person is told to sign in through pi");
		assert.match(result.stdout, /then run .*scripts\/setup models --yes again/i, "the step says what to do next");
	});
});

void test("an API key in the shell is not a sign-in, since a Manager that launchd starts may not have it", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setupWith(mac, { ...withoutApiKeys(mac), OPENAI_API_KEY: "test-key" }, "models", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /\/login/, "the person is still sent to pi's own /login");
	});
});

void test("the models step without a yes explains each role with its model, names the Chains file, and changes nothing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const path = writeChains(mac, testChains);
		const before = readFileSync(path, "utf8");
		signIn(mac);
		const result = setup(mac, "models");
		assert.notEqual(result.status, 0, "without a yes the step changes nothing");
		const printed = result.stdout;
		assert.ok(
			printed.includes("pm: leads one project: takes each idea to an Epic and moves finished work to main (test-provider/pm-model at high)"),
			"the Project Manager's role and model are one line",
		);
		assert.ok(
			printed.includes("em: builds one Epic, starting its Runs (test-provider/em-model at medium)"),
			"the Epic Manager's role and model are one line",
		);
		assert.ok(
			printed.includes("eo: plans one Epic and starts its Epic Manager (test-provider/eo-model at low)"),
			"the Epic Owner's role and model are one line",
		);
		assert.ok(
			printed.includes("gm: looks after the whole Mac: admin, the roadmap and questions about the Factory (test-provider/gm-model at low)"),
			"the GM's role and model are one line",
		);
		assert.ok(
			printed.includes("work: builds each Bead (test-provider/work-model at max)"),
			"the work agent's role and model are one line",
		);
		assert.ok(
			printed.includes("work-advisor: advises a builder that knows it is stuck, and changes nothing (test-provider/work-advisor-model at high)"),
			"the work advisor's role and model are one line",
		);
		assert.ok(
			printed.includes("landing: settles a clash between a finished Epic and newer work, so the Epic can land (test-provider/landing-model at medium)"),
			"the landing agent's role and model are one line",
		);
		assert.ok(
			printed.includes("review: reviews a Run against its Bead and the project's written rules (test-provider/review-model at medium)"),
			"the review role and its model are one line",
		);
		assert.ok(
			printed.includes("spec-check: checks a Spec against the person's answers and the project's other plans (test-provider/spec-check-model at low)"),
			"the Spec checker's role and model are one line",
		);
		assert.ok(
			printed.includes("demo: records a demo of the change working (test-provider/demo-model at low)"),
			"the demo's role and model are one line",
		);
		assert.ok(
			printed.includes("scout: looks up one question and hands back a short answer (test-provider/scout-model at low)"),
			"the Scout's role and model are one line",
		);
		assert.ok(printed.includes(chainsFile(mac)), "the person is pointed to the Chains file");
		assert.equal(readFileSync(path, "utf8"), before, "the Chains file is unchanged without a yes");
	});
});

for (const [label, contents] of [
	["not JSON", "not json\n"],
	["a top level that is a list, not each role's Chain", "[]\n"],
	["a role whose Chain is not a list", '{"pm": "test-provider/pm-model"}\n'],
	["a Chain entry that is not an object", '{"pm": [1]}\n'],
] as const) {
	void test(`the models step without a yes refuses a malformed Chains file (${label}) in one sentence, with no traceback and no change`, () => {
		onMac(makeMac({ bare: true }), (mac) => {
			const path = chainsFile(mac);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, contents);
			const result = setup(mac, "models");
			assert.equal(result.status, 1, "a malformed Chains file ends the step with exit code 1, not a crash");
			assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /Traceback/, "no Python traceback is printed");
			assert.equal(result.stderr.trim().split("\n").length, 1, "the refusal is one sentence on one line");
			assert.ok(result.stderr.includes(path), "the refusal names the Chains file");
			assert.match(result.stderr, /repair/i, "the refusal says to repair the file");
			assert.match(result.stderr, /start over/i, "the refusal says how to start over");
			assert.equal(readFileSync(path, "utf8"), contents, "the malformed Chains file is left unchanged");
		});
	});
}

void test("the models step asks for each role's models, offers only the models the Mac is signed in to, and writes each answer through pi-chains-config", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, {});
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, { roles: [], chains: {} });

		const answers = [
			"1 high",
			"test-provider/beta-model medium",
			"1 low",
			"2 low",
			"test-provider/alpha-model max",
			"2 high",
			"2 medium",
			"1 medium",
			"1 high",
			"1 low",
			"2 xhigh",
		].join("\n") + "\n";

		const printed = runModelsAsking(mac, standin, answers);

		for (const role of factoryRoles) {
			assert.ok(printed.includes(`${role}:`), `the person is asked for the ${role} role`);
		}

		assert.ok(printed.includes("work-advisor: advises a builder that knows it is stuck, and changes nothing"), "the walk says what the work advisor role does");
		assert.ok(printed.includes("landing: settles a clash between a finished Epic and newer work, so the Epic can land"), "the walk says what the landing role does");
		assert.ok(printed.includes("review: reviews a Run against its Bead and the project's written rules"), "the walk says what the review role does");
		assert.ok(printed.includes("spec-check: checks a Spec against the person's answers and the project's other plans"), "the walk says what the spec-check role does");
		assert.ok(printed.includes("test-provider/alpha-model"), "the first signed-in model is offered");
		assert.ok(printed.includes("test-provider/beta-model"), "the second signed-in model is offered");
		assert.deepEqual(setDocuments(standin), [
			{ schema: "bar-config/1", values: { roles: factoryRoles.map((name) => ({ name })) } },
			{ schema: "bar-config/1", values: { "chain.pm": [{ model: "test-provider/alpha-model", thinking: "high", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.em": [{ model: "test-provider/beta-model", thinking: "medium", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.eo": [{ model: "test-provider/alpha-model", thinking: "low", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.gm": [{ model: "test-provider/beta-model", thinking: "low", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.work": [{ model: "test-provider/alpha-model", thinking: "max", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.work-advisor": [{ model: "test-provider/beta-model", thinking: "high", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.landing": [{ model: "test-provider/beta-model", thinking: "medium", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.review": [{ model: "test-provider/alpha-model", thinking: "medium", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.spec-check": [{ model: "test-provider/alpha-model", thinking: "high", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.demo": [{ model: "test-provider/alpha-model", thinking: "low", seats: [], fast: false }] } },
			{ schema: "bar-config/1", values: { "chain.scout": [{ model: "test-provider/beta-model", thinking: "xhigh", seats: [], fast: false }] } },
		], "one set adds the roles, then one set writes each role's answer");
		assert.equal(readFileSync(standin.refreshLog, "utf8").trim(), "refreshed", "after writing the Chains file the walk runs the model catalog refresh once, so a model an answer named reaches the Runs' catalog at once (fac-as77.52)");

		// Every call — get and set alike — works on the Chains file the Profile names
		// and discovers signed-in models in the pi folder that holds the sign-in, which
		// is the contract the real pi-chains-config reads (PI_CHAINS_FILE, --agent-dir).
		const calls = logOf(standin.calls).trim().split("\n");
		assert.ok(calls.length > 0, "the settings program was called");

		for (const call of calls) {
			assert.ok(call.includes(`PI_CHAINS_FILE=${chainsFile(mac)}`), "each call names the Profile's Chains file");
			assert.ok(call.includes(`--agent-dir ${join(mac.home, ".pi", "agent")}`), "each call discovers signed-in models in the signed-in pi folder");
		}
	});
});

void test("the models step still saves the roles when the model catalog refresh fails, and says where the catalogs refresh next", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, {});
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, { roles: [], chains: {} });
		stub(join(mac.home, ".local", "share", "factory", "bin", "refresh-models"), `printf '%s\\n' refreshed >> "${standin.refreshLog}"; exit 7`);

		const printed = runModelsAsking(mac, standin, Array(factoryRoles.length).fill("1 high").join("\n") + "\n");

		assert.equal(readFileSync(standin.refreshLog, "utf8").trim(), "refreshed", "the refresh was attempted after the Chains file was written");
		assert.ok(printed.includes("Your model roles are saved"), "the step says plainly that the roles were saved even though the refresh failed");
		assert.ok(printed.includes("they refresh at the next hourly job where one is installed"), "the step says the next hourly job retries the refresh, where one is installed");
	});
});

void test("a blank answer at the models step keeps the role's whole Chain and writes nothing for that role", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, currentState());
		const printed = runModelsAsking(mac, standin, ["", "1 medium", ...Array(factoryRoles.length - 2).fill("")].join("\n") + "\n");
		assert.ok(printed.includes("pm: leads one project: takes each idea to an Epic and moves finished work to main (test-provider/pm-model at high)"), "the kept Project Manager model is shown");
		assert.deepEqual(setDocuments(standin), [
			{ schema: "bar-config/1", values: { "chain.em": [{ model: "test-provider/alpha-model", thinking: "medium", seats: [], fast: false }] } },
		], "only the role the person answered for is written");
	});
});

void test("an answer at the models step names a role's models in order and replaces its whole Chain, and the walk says so before it writes", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const state = currentState();
		state.chains["pm"] = [...state.chains["pm"], { model: "test-provider/old-fallback", thinking: "low", seats: [], fast: false }];
		const standin = makeChainsConfigStandin(mac, state);
		const printed = runModelsAsking(mac, standin, ["2 medium, 1 high", ...Array(factoryRoles.length - 1).fill("")].join("\n") + "\n");
		assert.ok(
			printed.includes("replaces that role's whole Chain"),
			"the walk says plainly before writing that an answer replaces the role's whole Chain",
		);
		assert.ok(
			printed.includes("(test-provider/pm-model at high, then test-provider/old-fallback at low)"),
			"the Chain the person is replacing is shown whole before they answer",
		);
		assert.ok(
			printed.includes("pm: leads one project: takes each idea to an Epic and moves finished work to main (test-provider/beta-model at medium, then test-provider/alpha-model at high)"),
			"the written Chain is shown in the order the person typed it",
		);
		assert.deepEqual(setDocuments(standin), [
			{
				schema: "bar-config/1",
				values: {
					"chain.pm": [
						{ model: "test-provider/beta-model", thinking: "medium", seats: [], fast: false },
						{ model: "test-provider/alpha-model", thinking: "high", seats: [], fast: false },
					],
				},
			},
		], "one set writes exactly the models the person typed, in order, and no other role is written");
	});
});

void test("the models step refuses a model it did not offer and makes no set call", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, currentState());
		const result = runModels(mac, standin, "other/not-signed-in high\n");
		assert.notEqual(result.status, 0, "a model the Mac is not signed in to is refused");
		assert.match(result.stderr, /other\/not-signed-in is not one of the models offered for the pm role/, "the refusal names the model and the role");
		assert.deepEqual(setDocuments(standin), [], "no set call is made for a refused answer");
	});
});

void test("the models step refuses a whole answer when a later model in it was not offered, and writes none of it", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, currentState());
		const result = runModels(mac, standin, "1 high, other/not-signed-in medium\n");
		assert.notEqual(result.status, 0, "an answer naming a model that was not offered is refused whole");
		assert.match(result.stderr, /other\/not-signed-in is not one of the models offered for the pm role/, "the refusal names the model that was not offered");
		assert.deepEqual(setDocuments(standin), [], "no set call writes the part of the answer that was offered");
	});
});

void test("the models step says Claude is used only on a Mac installed with --claude, through the bridge after a Claude Code sign-in, and skipping it leaves Claude unused", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const printed = setup(mac, "models").stdout;
		assert.ok(
			printed.includes("Claude is used only on a Mac installed with --claude, through the Claude bridge, which uses the Claude Code sign-in: run claude auth login once"),
			"the step says Claude is used only on a Mac installed with --claude, and names the bridge and the sign-in that unlocks it",
		);
		assert.ok(
			printed.includes("Without that sign-in Claude is simply not used, and each role runs on the next model in its Chain, with no other harm."),
			"the step says skipping the sign-in leaves Claude unused, with no other harm",
		);
	});
});

void test("a fresh setup's install ships no models, so the Chains file it leaves is blank", () => {
	onMac(setupMac(), (mac) => {
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {}, "the Chains file a fresh Mac gets has no roles");
	});
});

void test("a sign-in made after the Factory installed reaches its Managers and Runs", () => {
	onMac(setupMac(), (mac) => {
		signIn(mac);
		const standin = makeChainsConfigStandin(mac, { roles: [], chains: {} });
		runModelsAsking(mac, standin, Array(factoryRoles.length).fill("1 high").join("\n") + "\n");
		const personal = readFileSync(join(mac.home, ".pi", "agent", "auth.json"), "utf8");
		const factory = join(mac.home, ".local", "share", "factory");
		assert.equal(
			readFileSync(join(factory, "pm-agent", "auth.json"), "utf8"),
			personal,
			"the Project Manager folder reads the sign-in",
		);
		assert.equal(readFileSync(join(factory, "pi-agent", "auth.json"), "utf8"), personal, "the Run folder reads the sign-in");
	});
});

void test("a sign-in made inside the Factory's own pi reaches its Runs", () => {
	onMac(setupMac(), (mac) => {
		const factory = join(mac.home, ".local", "share", "factory");
		const pmAuth = join(factory, "pm-agent", "auth.json");
		mkdirSync(dirname(pmAuth), { recursive: true });
		writeFileSync(pmAuth, '{"test-provider":{"type":"oauth","access":"token"}}\n');
		assert.ok(!existsSync(join(mac.home, ".pi", "agent", "auth.json")), "the person's own pi has no sign-in");
		const standin = makeChainsConfigStandin(mac, { roles: [], chains: {} });
		const printed = runModelsAsking(mac, standin, Array(factoryRoles.length).fill("1 high").join("\n") + "\n");
		assert.match(printed, /now reaches the Factory's Project Managers and Runs/, "the step says the sign-in reaches both folders");
		assert.equal(
			readFileSync(join(factory, "pi-agent", "auth.json"), "utf8"),
			readFileSync(pmAuth, "utf8"),
			"the Run folder reads the Factory pi's sign-in",
		);
	});
});

void test("the models step offers to open the Chains file for editing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const path = writeChains(mac, testChains);
		signIn(mac);
		const editor = join(mac.home, "bin", "editor");
		const editorLog = join(mac.home, "editor.log");
		mkdirSync(dirname(editor), { recursive: true });
		writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${editorLog}"\n`);
		chmodSync(editor, 0o755);
		const standin = makeChainsConfigStandin(mac, currentState());
		runModelsAsking(mac, standin, Array(factoryRoles.length).fill("").join("\n") + "\n", { EDITOR: editor }, "--edit");
		assert.equal(logOf(editorLog).trim(), path, "the offer opens the Chains file, the one place models are set");
	});
});

void test("the projects step suggests and makes ~/Projects", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "projects");
		assert.ok(existsSync(join(mac.home, "Projects")), "the suggested folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), join(mac.home, "Projects"), "the Profile names the folder");
		assert.ok(printed.includes(join(mac.home, "Projects")), "the person is told where new projects will go");
	});
});

void test("the projects step takes the folder the person picks, spaces and all", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const picked = join(mac.home, "work", "my projects");
		setupWithYes(mac, "projects", "--path", picked);
		assert.ok(existsSync(picked), "the picked folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), picked, "the Profile names the picked folder");
	});
});

void test("the projects step with the chooser records the folder the person picks", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const picked = join(mac.home, "work", "my chosen");
		const binDir = String(mac.env.PATH).split(":")[0];
		stub(join(binDir, "osascript"), `printf '%s\\n' '${picked}'`);
		const result = setup(mac, "projects", "--yes", "--choose");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(picked), "the chosen folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), picked, "the Profile names the chosen folder");
		assert.ok(result.stdout.includes(picked), "the person is told where new projects will go");
	});
});

void test("the projects step with the chooser changes nothing when the person cancels", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		const before = "PROJECTS_DIR=/before/path\nPHONE=none\n";
		writeFileSync(mac.profile, before);
		const binDir = String(mac.env.PATH).split(":")[0];
		stub(join(binDir, "osascript"), `printf 'User canceled.\\n' >&2\nexit 1`);
		const result = setup(mac, "projects", "--yes", "--choose");
		assert.notEqual(result.status, 0, "a cancelled chooser exits nonzero");
		assert.equal(readFileSync(mac.profile, "utf8"), before, "an existing Profile is left byte for byte as it was");
		assert.ok(!existsSync(join(mac.home, "Projects")), "no folder is made");
		assert.equal(result.stdout.trim().split("\n").length, 1, "the step prints one line");
		assert.match(result.stdout, /No folder was chosen/, "the line says no folder was chosen");
		assert.match(result.stdout, /scripts\/setup projects --yes --choose/, "the line says how to run the step again");
	});
});

void test("the add-ons step shows the Factory's add-ons ticked except Archon's web page, and the vetted ones unticked", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "addons");
		assert.notEqual(result.status, 0, "the step changes nothing without a yes");
		assert.match(
			result.stdout,
			/\[ \] archon-web — starts Archon's web page at login on this Mac alone, so a Run's page opens from its Bead/,
			"Archon's web page is unticked on a Mac that has not chosen, with the one line saying what ticking it gives",
		);
		assert.match(result.stdout, /\[x\] commands — links the Factory's commands into ~\/\.local\/bin/);
		assert.match(result.stdout, /\[x\] hub — starts the hub page at login/);
		assert.match(result.stdout, /\[x\] login-jobs — starts the herdr server and the Beads board at login, refreshes both model catalogs hourly, and runs the watchdog every 2 minutes/);
		assert.match(result.stdout, /\[ \] pi-herdr-ding — a sound when a pane waits for you/);
		assert.match(result.stdout, /\[ \] pi-soft-delete — keeps what a destructive command would destroy/);
		assert.doesNotMatch(result.stdout, /archon-bar|herdr-click-open/, "a name install does nothing for is not offered");
	});
});

void test("the add-ons step records the Factory's add-ons except Archon's web page, and no vetted package by default", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons");
		assert.equal(profile(mac, "PARTS"), "commands login-jobs hub", "every Factory add-on but Archon's web page is ticked");
		assert.equal(profile(mac, "ADDONS"), "", "no vetted package is ticked");
	});
});

void test("a Mac that has not chosen can tick Archon's web page with --on archon-web", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons", "--on", "archon-web");
		assert.equal(profile(mac, "PARTS"), "commands login-jobs hub archon-web", "the ticked web page is saved with the other Factory add-ons");
	});
});

void test("the add-ons step records the ticks and unticks the person asks for", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons", "--on", "pi-soft-delete", "--off", "hub");
		assert.equal(profile(mac, "PARTS"), "commands login-jobs", "the Factory add-on the person unticked is off, and Archon's web page, unticked by default, stays off");
		assert.equal(profile(mac, "ADDONS"), "git:github.com/bradley-mankoff/pi-soft-delete managers runs person", "the vetted package the person ticked is an add-on");
	});
});

/** Puts one PARTS line on a Mac before setup runs. */
const withParts = (mac: Mac, line: string): void => {
	mkdirSync(dirname(mac.profile), { recursive: true });
	writeFileSync(mac.profile, `${line}\n`);
};

void test("the add-ons step starts from the parts this Mac has saved, and changing a vetted package leaves them", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, "PARTS='commands login-jobs'");

		const listed = setup(mac, "addons").stdout;
		assert.match(listed, /\[x\] commands/);
		assert.match(listed, /\[x\] login-jobs/);
		assert.match(listed, /\[ \] archon-web/, "a part this Mac left out is not ticked");
		assert.match(listed, /\[ \] hub/);

		setupWithYes(mac, "addons");
		assert.equal(profile(mac, "PARTS"), "commands login-jobs", "a run that changes nothing leaves PARTS as it was");
		setupWithYes(mac, "addons", "--on", "pi-soft-delete");
		assert.equal(profile(mac, "PARTS"), "commands login-jobs", "and so does a change to a vetted package");
		setupWithYes(mac, "addons", "--on", "hub", "--off", "commands");
		assert.equal(profile(mac, "PARTS"), "login-jobs hub", "a change to a part changes that part alone");
	});
});

void test("a Mac that already ticked Archon's web page keeps it, and its PARTS line is unchanged by a yes", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, "PARTS='commands login-jobs archon-web hub'");

		assert.match(setup(mac, "addons").stdout, /\[x\] archon-web/, "the saved tick still shows");
		setupWithYes(mac, "addons");
		assert.equal(readFileSync(mac.profile, "utf8"), "PARTS='commands login-jobs archon-web hub'\n", "the line stands as the person wrote it");
	});
});

void test("the add-ons step keeps a name in PARTS that it does not offer", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, "PARTS='commands of-a-later-factory'");
		setupWithYes(mac, "addons", "--on", "hub");
		assert.equal(profile(mac, "PARTS"), "commands of-a-later-factory hub");
	});
});

void test("the add-ons step reads a PARTS value that runs over lines, and leaves it as it was until a part changes", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, 'PARTS="commands\nlogin-jobs"\nPHONE=heeler');
		assert.match(setupWithYes(mac, "addons"), /\[x\] login-jobs/);
		assert.equal(profile(mac, "PARTS"), "commands\nlogin-jobs");
		setupWithYes(mac, "addons", "--on", "hub");
		assert.equal(readFileSync(mac.profile, "utf8"), "PARTS='commands login-jobs hub'\nPHONE=heeler\n", "the whole value is replaced, and nothing else");
	});
});

void test("a Mac whose person unticked every part is not offered them ticked again", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons", "--off", "commands", "--off", "login-jobs", "--off", "archon-web", "--off", "hub");
		assert.doesNotMatch(setup(mac, "addons").stdout, /\[x\]/, "no part is ticked");
		setupWithYes(mac, "addons", "--on", "hub");
		assert.equal(profile(mac, "PARTS"), "hub", "one ticked later is the only one on");
	});
});

void test("the add-ons step neither offers the switches for the usage and memory apps nor changes them", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, "PARTS='commands usage-app'");
		assert.doesNotMatch(setup(mac, "addons").stdout, /usage|memory/, "none is offered");
		assert.notEqual(setup(mac, "addons", "--yes", "--on", "memory-page").status, 0, "nor taken");
		setupWithYes(mac, "addons", "--on", "hub");
		assert.equal(profile(mac, "PARTS"), "commands usage-app hub");
	});
});

void test("unticking every part the add-ons step offers leaves the usage app's switch alone in PARTS", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		withParts(mac, "PARTS='commands login-jobs archon-web hub usage-app'");
		setupWithYes(mac, "addons", "--off", "commands", "--off", "login-jobs", "--off", "archon-web", "--off", "hub");
		assert.equal(profile(mac, "PARTS"), "usage-app");
		assert.doesNotMatch(setup(mac, "addons").stdout, /\[x\]/, "and the next run still has every part unticked");
	});
});

void test("the add-ons step refuses a Profile the shell cannot read, in one plain line and no traceback", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, 'GIT_NAME="Someone\n');

		const result = setup(mac, "addons");

		assert.notEqual(result.status, 0, "the step stops on a Profile it cannot read");
		assert.doesNotMatch(result.stderr, /Traceback/, "no Python traceback reaches the person");
		assert.match(result.stderr, /error: the Profile at .* is not a shell file the shell can read/, "the one refusal the settings list words stands alone");
	});
});

void test("the add-ons step keeps what ADDONS already holds, and a tick adds only the pis a package's own line lacks", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const own = "git:github.com/example/pi-mine managers\ngit:github.com/bradley-mankoff/pi-soft-delete@v1 runs";
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, `ADDONS='${own}'\n`);

		assert.match(setupWithYes(mac, "addons"), /\[x\] pi-soft-delete/, "the list shows the package this Mac has");
		assert.equal(profile(mac, "ADDONS"), own, "a run that ticks and unticks nothing leaves the lines alone");

		setupWithYes(mac, "addons", "--on", "pi-soft-delete");
		assert.equal(
			profile(mac, "ADDONS"),
			"git:github.com/example/pi-mine managers\ngit:github.com/bradley-mankoff/pi-soft-delete@v1 managers runs person",
			"the version the person chose stays, for every pi",
		);

		setupWithYes(mac, "addons", "--off", "pi-soft-delete");
		assert.equal(profile(mac, "ADDONS"), "git:github.com/example/pi-mine managers", "only the unticked package goes");
	});
});

void test("the add-ons step refuses a name it no longer offers and saves nothing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "addons", "--yes", "--on", "archon-bar");
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /archon-bar is not an add-on this step offers/);
		assert.equal(existsSync(mac.profile), false, "no Profile is written");
	});
});

void test("a fresh setup's install ships a Profile with no phone, so none is inherited from the example", () => {
	onMac(setupMac(), (mac) => {
		assert.equal(profile(mac, "PHONE"), "none", "the Profile the install shipped says no phone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the shipped Profile sets no outer layer",
		);
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("CONNECTORS=")),
			"the shipped Profile holds no connector key",
		);
	});
});

void test("the phone step after a fresh setup leaves the phone off by default and names the command for later", () => {
	onMac(setupMac(), (mac) => {
		const printed = setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "none", "the Profile says no phone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the phone step sets no outer layer",
		);
		assert.match(printed, /No phone connection is set up/, "the person is told the phone is off");
		assert.match(printed, /scripts\/setup phone --yes --heeler/, "the command for adding Heeler later is named");
	});
});

void test("the phone step without a yes offers Heeler with its reason and changes nothing", () => {
	onMac(setupMac(), (mac) => {
		const result = setup(mac, "phone");
		assert.notEqual(result.status, 0, "the step changes nothing without a yes");
		assert.match(result.stdout, /Heeler shows each Project Manager on your phone/, "Heeler is offered with its reason");
	});
});

void test("the phone step without a choice keeps the phone the Profile already names", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=heeler\n");
		setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "heeler", "a re-run keeps Heeler");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"Heeler stays a screen, not an outer layer",
		);
	});
});

void test("the phone step with --none turns the phone off on a Mac that had Telegram", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=telegram\nOUTER_LAYER=factoryclaw\n");
		setupWithYes(mac, "phone", "--none");
		assert.equal(profile(mac, "PHONE"), "none", "the person's not-now is recorded");
		// Setup writes no outer-layer key of its own; the stale key stays for the Mac's
		// hand cleanup, and install ignores it (fac-38p.2).
		assert.equal(profile(mac, "OUTER_LAYER"), "factoryclaw", "the stale outer-layer key is left alone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("CONNECTORS=")),
			"turning the phone off writes no connector key",
		);
	});
});

void test("the phone step with no choice on a legacy Telegram Profile turns the phone off", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=telegram\nOUTER_LAYER=factoryclaw\n");
		setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "none", "the legacy Telegram value is read as none");
		assert.equal(profile(mac, "OUTER_LAYER"), "factoryclaw", "a re-run writes no outer-layer key of its own");
	});
});

void test("the phone step prints the Heeler guide for Heeler", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "phone", "--heeler");
		assert.equal(profile(mac, "PHONE"), "heeler", "the Profile records Heeler");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"Heeler is a screen, not an outer layer",
		);
		assert.match(printed, /Tailscale/, "the guide names Tailscale");
		assert.match(printed, /Remote Login/, "the guide names Remote Login");
		assert.match(printed, /pair it with this Mac/, "the guide says how to pair Heeler");
	});
});

void test("the phone step refuses --telegram with the usage line", () => {
	onMac(setupMac(), (mac) => {
		const result = setup(mac, "phone", "--yes", "--telegram");
		assert.notEqual(result.status, 0, "Telegram is gone, so the step refuses it");
		assert.match(result.stderr, /scripts\/setup phone --yes \[--heeler\|--none\]/, "the usage line names the remaining choices");
	});
});

void test("the phone step refuses --both with the usage line", () => {
	onMac(setupMac(), (mac) => {
		const result = setup(mac, "phone", "--yes", "--both");
		assert.notEqual(result.status, 0, "Telegram is gone, so the step refuses both too");
		assert.match(result.stderr, /scripts\/setup phone --yes \[--heeler\|--none\]/, "the usage line names the remaining choices");
	});
});

void test("the factory step finishes when herdr's pi integration fails", () => {
	onMac(makeMac({ bare: true, herdrIntegrationFails: true }), (mac) => {
		setupWithYes(mac, "herdr");
		const result = setup(mac, "factory", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /herdr's pi integration did not install/, "the person is told what is missing");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "factory")), "the Factory still installs");
	});
});

void test("SETUP.md says Claude is used only on a Mac installed with --claude, through the bridge after a Claude Code sign-in, and skipping it leaves Claude unused", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Claude is used only on a Mac installed with --claude/, "SETUP.md says Claude is used only on a Mac installed with --claude");
	assert.match(guide, /through the Claude bridge/, "SETUP.md names the bridge as Claude's only route");
	assert.match(guide, /claude auth login/, "SETUP.md names the Claude Code sign-in");
	assert.match(guide, /Claude is simply not used/, "SETUP.md says skipping the sign-in leaves Claude unused");
});

void test("SETUP.md asks for the projects folder, Projects suggested, and the two add-on lists", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(guide.includes("scripts/setup projects --yes"), "SETUP.md runs the projects step");
	assert.match(guide, /`~\/Projects`/, "SETUP.md suggests Projects");
	assert.ok(guide.includes("scripts/setup addons"), "SETUP.md shows the add-on lists");
	assert.match(guide, /all unticked/, "SETUP.md says the vetted packages start unticked");
});

void test("SETUP.md runs install again after the add-ons, and offers only what install acts on", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /scripts\/install\.sh\n/, "SETUP.md runs install again so the ticked commands and login jobs take effect");
	assert.doesNotMatch(guide, /archon-bar|herdr-click-open/, "SETUP.md names no add-on the step does not offer");
});

void test("SETUP.md says the core is already installed and names no herdr install", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /already installed the core/, "SETUP.md says the one command already installed the core");
	assert.equal(guide.includes("scripts/setup herdr --yes"), false, "SETUP.md names no herdr install");
});

void test("SETUP.md offers Heeler with a reason and a yes, and names the command for later on a no", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Heeler shows each Project Manager on your phone/, "SETUP.md gives Heeler's one-line reason");
	assert.ok(guide.includes("scripts/setup phone --yes --heeler"), "a yes runs the Heeler step");
	assert.ok(guide.includes("scripts/setup phone --yes --none"), "a no leaves the phone off");
	assert.match(guide, /add Heeler later/, "SETUP.md says how a no is changed later");
});

void test("SETUP.md ends by saying the Factory is ready and factory new opens its Project Manager", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Factory is ready/, "SETUP.md says the Factory is ready");
	assert.ok(guide.includes("factory new <name>"), "SETUP.md names factory new as the step after setup");
	assert.match(guide, /opens its Project Manager/, "SETUP.md says the new project opens its Project Manager");
	assert.match(guide, /describes? what they want/, "SETUP.md says the person describes what they want there");
});

