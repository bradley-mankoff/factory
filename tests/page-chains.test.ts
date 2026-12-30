/**
 * The status page's Chains screen (chains_screen.py, chains.html and chains.js in
 * bin/factory_core/page/): what the server reads and saves through pi-chains-config on a
 * scratch Chains file, with a stand-in for that program at the system's edge, and what the
 * screen shows and sends in a stand-in browser. The installed pi-chains-config is proved
 * once by hand on a scratch copy (see the Bead), never by these tests.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised, root } from "./fixtures/factory-home.ts";
import type { Home, Json } from "./fixtures/factory-home.ts";
import { all, button, keyIn, openScreen, seen, tap, the, withClass } from "./fixtures/page-browser.ts";
import type { PageElement } from "./fixtures/page-browser.ts";
import { servePage } from "./fixtures/page-server.ts";
import { openPage, until } from "./fixtures/chrome.ts";
import type { PageServer } from "./fixtures/page-server.ts";


/** The Factory's roles, read from the one list bin/archon-roles names, never held here. */
const factoryRoles = (): Array<string> => {
	const listed = spawnSync(join(root, "bin", "archon-roles"), ["--list"], { encoding: "utf8" });
	assert.equal(listed.status, 0, listed.stderr);

	return listed.stdout.split("\n").filter(Boolean);
};

/** The only models the stand-in pi-chains-config offers, as a signed-in Mac's program would. */
const offeredModels = ["other-provider/seat-model", "test-provider/alpha", "test-provider/beta", "test-provider/gamma", "test-provider/seat-model"];

/** The thinking levels an offered entry may use, as pi-chains offers them. */
const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

type ShownEntry = { model: string; thinking: string; seats: Array<string>; fast: boolean; unavailable?: boolean };

/** One save as the screen sends it: a role, what it held when the page opened, and its edited Chain. */
type SavePayload = { role: string; expected: Array<ShownEntry>; entries: Array<ShownEntry> };

/** One set document the stand-in was fed. */
type SetDocument = { schema: string; values: Record<string, Json> };

/** What the stand-in works on: a scratch Chains file, its program, and where its calls and sets are recorded. */
type Scratch = { file: string; program: string; calls: string; sets: string; before: Record<string, Json> };

type ChainsData = {
	title: string;
	pages: Array<{ title: string; href: string; current: boolean }>;
	chains: { models: Array<string>; thinking: Array<string>; roles: Array<{ name: string; label?: string; entries: Array<ShownEntry> }> } | null;
	message: string | null;
};

/** A scratch Chains file and the stand-in settings program that works on it, exactly as the installed pi-chains-config works on this Mac's: get repeats the offered models for every role, set refuses a model it does not offer and a role it does not hold in its own words, and writes nothing else in the file. `offered` is the models the program offers, empty when this Mac can use none. */
const scratchChains = (mac: Home, roles: Array<string>, offered: Array<string> = offeredModels): Scratch => {
	const file = join(mac.home, ".config", "factory", "chains.json");
	mkdirSync(dirname(file), { recursive: true });
	mkdirSync(join(mac.home, "bin"), { recursive: true });
	const first = roles[0];

	const before = {
		[first]: [
			{ model: "test-provider/alpha", thinking: "high" },
			{ model: "gone-provider/old", thinking: "low" },
			{ model: "seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
		],
		[roles[1]]: [],
		"extra-role": [{ model: "test-provider/beta", thinking: "medium" }],
		accounts: { "test-provider": 90 },
		note: "keep me",
	};

	writeFileSync(file, `${JSON.stringify(before, null, 2)}\n`);

	const program = join(mac.home, "bin", "pi-chains-config");
	const calls = join(mac.home, "pi-chains-config-calls.log");
	const sets = join(mac.home, "pi-chains-config-sets.log");

	const body = String.raw`#!/usr/bin/env python3
import json, os, sys
PANE = os.environ.get("PI_CHAINS_FILE", "")
CHAINS = PANE if os.path.isfile(PANE) else __FILE__
OFFERED = __OFFERED__
LEVELS = __LEVELS__
with open(__CALLS__, "a") as log:
    log.write(" ".join(sys.argv[1:]) + " PI_CHAINS_FILE=" + os.environ.get("PI_CHAINS_FILE", "<absent>") + "\n")
def load():
    try:
        with open(CHAINS) as handle:
            return json.load(handle)
    except Exception:
        return {}
def shown(entry):
    if not isinstance(entry, dict):
        return {"model": "", "thinking": "", "seats": [], "fast": False}
    model = entry.get("model", "")
    seats = [seat for seat in entry.get("seats", []) if isinstance(seat, str)] if isinstance(entry.get("seats"), list) else []
    if "/" not in model and seats:
        return {"model": seats[0] + "/" + model, "thinking": entry.get("thinking", ""), "seats": seats if len(seats) > 1 else [], "fast": entry.get("fast") is True}
    return {"model": model, "thinking": entry.get("thinking", ""), "seats": [], "fast": entry.get("fast") is True}
def getdoc(data):
    roles = [key for key, value in data.items() if key != "accounts" and isinstance(value, list)]
    fields = [{"id": "roles", "name": "Roles", "kind": "entries", "group": "Chains", "entryFields": [{"id": "name", "name": "Name", "kind": "text"}], "value": [{"name": role} for role in roles]}]
    entry_fields = [
        {"id": "model", "name": "Model", "kind": "choice", "choices": [{"id": name, "text": name} for name in OFFERED]},
        {"id": "thinking", "name": "Thinking", "kind": "choice", "choices": [{"id": name, "text": name} for name in LEVELS]},
        {"id": "seats", "name": "Seats", "kind": "choices", "choices": [{"id": name, "text": name} for name in ["other-provider", "test-provider"]]},
        {"id": "fast", "name": "Fast", "kind": "toggle"},
    ]
    for role in roles:
        fields.append({"id": "chain." + role, "name": role, "kind": "entries", "group": "Chains", "entryFields": entry_fields, "value": [shown(entry) for entry in data.get(role) or []]})
    return {"schema": "bar-config/1", "source": "pi-chains", "title": "Chains", "fields": fields}
def refuse(field, text):
    print(json.dumps({"schema": "bar-config/1", "error": {"field": field, "text": text}}))
    sys.exit(1)
data = load()
if "get" in sys.argv[1:]:
    print(json.dumps(getdoc(data), indent=2))
    sys.exit(0)
given = sys.stdin.read()
with open(__SETS__, "a") as log:
    log.write(given + "\n---\n")
values = json.loads(given).get("values", {})
file_roles = [key for key, value in data.items() if key != "accounts" and isinstance(value, list)]
final_roles = [role["name"] for role in values["roles"]] if isinstance(values.get("roles"), list) else file_roles
for key in values:
    if key == "roles":
        continue
    if key.startswith("chain.") and key[6:] in final_roles:
        continue
    refuse(key, "The " + key + " field is not one pi-chains-config offers for this Mac.")
converted = {}
for role in final_roles:
    field = "chain." + role
    if field not in values:
        continue
    entries = []
    for index, raw in enumerate(values[field]):
        where = "entry " + str(index + 1) + " of the " + field + " field"
        model = raw.get("model")
        seats = raw.get("seats") or []
        if model not in OFFERED:
            refuse(field, "The " + where + " names the model " + json.dumps(model) + ", which is not a model every pi folder on this Mac knows.")
        if raw.get("thinking") not in LEVELS:
            refuse(field, "The " + where + " names the thinking level " + json.dumps(raw.get("thinking")) + ", which pi-chains does not offer.")
        if len(seats) > 1:
            entry = {"model": model.split("/", 1)[1], "thinking": raw["thinking"], "seats": list(seats)}
        else:
            entry = {"model": model, "thinking": raw["thinking"]}
        if raw.get("fast") is True:
            entry["fast"] = True
        entries.append(entry)
    converted[role] = entries
result = dict(data)
if "roles" in values:
    kept = {role: data[role] for role in file_roles if role in final_roles}
    for role in file_roles:
        result.pop(role, None)
    for role in final_roles:
        result[role] = converted.get(role, kept.get(role, []))
for role, entries in converted.items():
    result[role] = entries
import time
time.sleep(float(os.environ.get("CHAINS_SET_DELAY", "0")))
with open(CHAINS, "w") as handle:
    json.dump(result, handle, indent=2)
    handle.write("\n")
print(json.dumps(getdoc(result), indent=2))
`;

	writeFileSync(program, body.replace("__FILE__", JSON.stringify(file)).replace("__OFFERED__", JSON.stringify(offered)).replace("__LEVELS__", JSON.stringify(thinkingLevels)).replace("__CALLS__", JSON.stringify(calls)).replace("__SETS__", JSON.stringify(sets)), { mode: 0o755 });

	return { file, program, calls, sets, before };
};

/** The first role's Chain as the page shows it, from the scratch file above. */
const firstShown = (): Array<ShownEntry> => [
	{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
	{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
	{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
];

/** The page's server on a scratch home, its settings program the stand-in, and a pane's own Chains file named in the server's environment, as a Manager's pane sets it. */
const serveChains = async (mac: Home, program: string, env: NodeJS.ProcessEnv = {}) => {
	const paneChains = join(mac.home, "pane-chains.json");
	writeFileSync(paneChains, '{"pane":true}\n');

	return { page: await servePage(mac, { FACTORY_PI_CHAINS_CONFIG: program, PI_CHAINS_FILE: paneChains, ...env }), paneChains };
};

/** Posts one Chains save as the screen sends it, with the page's key unless the headers say otherwise. */
const save = async (page: PageServer, payload: SavePayload, headers: Record<string, string> = {}) => {
	const key = await page.key();
	const reply = await page.ask("/chains/save", { method: "POST", body: JSON.stringify(payload), headers: { "Content-Type": "application/json", "X-Hub-Key": key, ...headers } });

	return { status: reply.status, body: promised<{ message: string; chains?: ChainsData["chains"] }>(reply.body) };
};

/** Every set document the stand-in was fed, in order. */
const setDocuments = (sets: string): Array<SetDocument> =>
	existsSync(sets) ? readFileSync(sets, "utf8").split("\n---\n").filter((part) => part.trim() !== "").map((part) => promised<SetDocument>(part)) : [];

/** The Chains facts the page answers with, as parsed. */
const chainsAt = async (page: PageServer): Promise<ChainsData> => promised<ChainsData>((await page.ask("/chains/data.json")).body);

void test("the Chains page lists each Factory role in the one list's order with its models and thinking levels, a role with no models saying so, an unusable model marked, and every other role after", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const data = await chainsAt(page);
	assert.deepEqual(data.chains?.roles.map((each) => each.name), [...roles, "extra-role"], "the Factory's roles in their list's order, then the file's own");
	const [first, second] = data.chains?.roles ?? [];
	assert.deepEqual(first.entries.map(({ model, thinking, unavailable }) => [model, thinking, unavailable]), [
		["test-provider/alpha", "high", false],
		["gone-provider/old", "low", true],
		["test-provider/seat-model", "medium", false],
	]);
	assert.deepEqual([first.entries[2].seats, first.entries[2].fast], [["test-provider", "other-provider"], true], "the seat group and its fast switch ride along as shown");
	assert.deepEqual(second.entries, [], "a role with no models holds none");
	assert.equal(data.chains?.roles.find((each) => each.name === "extra-role")?.label, "Extra role", "a role only the file holds reads as words");
	assert.deepEqual(data.chains?.models, offeredModels, "the offered models are sent once, not once for each role");
	assert.doesNotMatch((await page.ask("/chains/data.json")).body, /choices/, "no role repeats the list of models");
});

void test("Chains stands in the sidebar of every screen, marked on its own page and nowhere else", async () => {
	const mac = factoryHome();
	const scratch = scratchChains(mac, factoryRoles());
	const { page } = await serveChains(mac, scratch.program);
	const main = await page.data();
	assert.deepEqual(main.pages?.map((each) => [each.title, each.href, each.current]), [["Main", "./", true], ["Epics", "epics/", false], ["Runs", "runs/", false], ["Settings", "settings/", false], ["Chains", "chains/", false]]);
	const runs = promised<ChainsData>((await page.ask("/runs/data.json")).body);
	assert.deepEqual(runs.pages.map((each) => [each.title, each.href, each.current]), [["Main", "../", false], ["Epics", "../epics/", false], ["Runs", "../runs/", true], ["Settings", "../settings/", false], ["Chains", "../chains/", false]]);
	const chains = await chainsAt(page);
	assert.deepEqual(chains.pages.map((each) => [each.title, each.href, each.current]), [["Main", "../", false], ["Epics", "../epics/", false], ["Runs", "../runs/", false], ["Settings", "../settings/", false], ["Chains", "../chains/", true]]);
});

void test("the page asks about both of the Factory's pi folders and never passes a pane's PI_CHAINS_FILE on", async () => {
	const mac = factoryHome();
	const scratch = scratchChains(mac, factoryRoles());
	const { page, paneChains } = await serveChains(mac, scratch.program);
	await chainsAt(page);
	const saved = await save(page, { role: factoryRoles()[0], expected: firstShown(), entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] });
	assert.equal(saved.status, 200, saved.body.message);
	const calls = readFileSync(scratch.calls, "utf8").trim().split("\n");
	assert.ok(calls.some((call) => call.startsWith("get ")), "the settings program was asked to read");
	assert.ok(calls.some((call) => call.startsWith("set ")), "and to save");

	for (const call of calls) {
		assert.ok(call.includes(`--agent-dir ${join(mac.home, ".local", "share", "factory", "pm-agent")} --agent-dir ${join(mac.home, ".local", "share", "factory", "pi-agent")}`), call);
		assert.ok(call.endsWith("PI_CHAINS_FILE=<absent>"), call);
	}

	assert.equal(readFileSync(paneChains, "utf8"), '{"pane":true}\n', "the pane's own Chains file is untouched");
});

/** The page's server run from a copied bin/ whose archon-roles `mutate` has changed, as the one list is the only seam a new or unreadable list of roles can be shown through. */
const serveCopiedChains = async (mac: Home, program: string, mutate: (copiedBin: string) => void): Promise<PageServer> => {
	const copied = join(dirname(mac.home), "copied-bin");
	cpSync(join(root, "bin"), copied, { recursive: true, filter: (from) => !from.includes("__pycache__") });
	mutate(copied);

	return servePage(mac, { FACTORY_PI_CHAINS_CONFIG: program }, copied);
};

void test("a role added to the one list of the Factory's roles appears on the page with no other change", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);

	const page = await serveCopiedChains(mac, scratch.program, (copied) => {
		const rolesScript = join(copied, "archon-roles");
		const listed = readFileSync(rolesScript, "utf8").replace(/all_roles="([^"]*)"/, (_all, names: string) => `all_roles="${names} landing-check-role"`);
		writeFileSync(rolesScript, listed, { mode: 0o755 });
	});

	const data = promised<ChainsData>((await page.ask("/chains/data.json")).body);
	assert.deepEqual(data.chains?.roles.map((each) => each.name), [...roles, "landing-check-role", "extra-role"], "the new role stands with the Factory's, holding no models yet");
});

void test("when the list of the Factory's roles cannot be read, the page says so and does not show the file's roles as if they were all", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);

	const page = await serveCopiedChains(mac, scratch.program, (copied) => {
		writeFileSync(join(copied, "archon-roles"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
	});

	const firstBody = (await page.ask("/chains/data.json")).body;
	const data = promised<ChainsData>(firstBody);
	assert.equal(data.chains, null, "no Chains are shown");
	assert.match(data.message ?? "", /list of the Factory's roles could not be read/, "and the unreadable list is said to be unreadable");
	assert.doesNotMatch(firstBody, /extra-role/, "the file's own roles are not shown as if they were all");
	const before = readFileSync(scratch.file, "utf8");
	const refused = await page.ask("/chains/save", { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Key": await page.key() }, body: JSON.stringify({ role: roles[0], expected: firstShown(), entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] }) });
	assert.equal(refused.status, 502, refused.body);
	assert.match(promised<{ message: string }>(refused.body).message, /list of the Factory's roles could not be read/);
	assert.equal(readFileSync(scratch.file, "utf8"), before, "nothing was saved");
	assert.deepEqual(setDocuments(scratch.sets), []);
});

void test("adding, removing and reordering models and changing a thinking level, then saving, changes that role and nothing else in the file", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const role = roles[0];
	const { page } = await serveChains(mac, scratch.program);

	const entries = [
		{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
		{ model: "test-provider/alpha", thinking: "xhigh", seats: [], fast: false },
		{ model: "test-provider/gamma", thinking: "low", seats: [], fast: false },
	];

	const saved = await save(page, { role, expected: firstShown(), entries });
	assert.equal(saved.status, 200, saved.body.message);
	assert.deepEqual(setDocuments(scratch.sets), [{ schema: "bar-config/1", values: { [`chain.${role}`]: entries } }], "only that role is sent");

	const expectedFile = {
		...scratch.before,
		[role]: [
			{ model: "seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "test-provider/alpha", thinking: "xhigh" },
			{ model: "test-provider/gamma", thinking: "low" },
		],
	};

	assert.deepEqual(promised<Record<string, Json>>(readFileSync(scratch.file, "utf8")), expectedFile, "compared as parsed JSON, nothing else in the file changed, and the moved entry kept its logins and fast switch");
	assert.deepEqual(saved.body.chains?.roles.find((each) => each.name === role)?.entries.map((each) => each.model), ["test-provider/seat-model", "test-provider/alpha", "test-provider/gamma"]);
});

void test("plain names are written for the roles a Chains file holds, whatever the Factory list holds", async () => {
	const mac = factoryHome();
	const scratch = scratchChains(mac, factoryRoles());
	writeFileSync(scratch.file, `${JSON.stringify({ gm: [{ model: "test-provider/alpha", thinking: "high" }], pm: [], eo: [], em: [], "spec-review": [{ model: "test-provider/beta", thinking: "low" }] }, null, 2)}\n`);
	const { page } = await serveChains(mac, scratch.program);
	const data = await chainsAt(page);
	const labelOf = (name: string) => data.chains?.roles.find((each) => each.name === name)?.label;
	assert.equal(labelOf("gm"), "GM", "gm reads GM");
	assert.equal(labelOf("pm"), "Project Manager", "pm reads Project Manager");
	assert.equal(labelOf("eo"), "Epic Owner", "eo reads Epic Owner");
	assert.equal(labelOf("em"), "Epic Manager", "em reads Epic Manager");
	assert.equal(labelOf("spec-review"), "Spec review", "spec-review reads Spec review");
	assert.equal(labelOf("extra-role"), undefined, "a role the file no longer holds is not listed");
	const saved = await save(page, { role: "pm", expected: [], entries: [{ model: "test-provider/beta", thinking: "low", seats: [], fast: false }] });
	assert.equal(saved.status, 200, saved.body.message);
	assert.equal(saved.body.message, "Project Manager saved.", "the save answers with the role's plain name, never its code");
});

void test("a model this Mac cannot use is refused with the settings program's own reason, and nothing is saved", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const before = readFileSync(scratch.file, "utf8");

	const refused = await save(page, {
		role: roles[0],
		expected: firstShown(),
		entries: [{ model: "test-provider/not-offered", thinking: "high", seats: [], fast: false }],
	});

	assert.equal(refused.status, 409);
	assert.match(refused.body.message, /names the model "test-provider\/not-offered", which is not a model every pi folder on this Mac knows\./);
	assert.equal(readFileSync(scratch.file, "utf8"), before, "the file is byte for byte as it was");
});

void test("a role left with no model is refused by the page itself, and nothing is saved", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const before = readFileSync(scratch.file, "utf8");
	const refused = await save(page, { role: roles[0], expected: firstShown(), entries: [] });
	assert.deepEqual([refused.status, /keeps at least one model/.test(refused.body.message)], [400, true], refused.body.message);
	assert.equal(readFileSync(scratch.file, "utf8"), before);
	assert.deepEqual(setDocuments(scratch.sets), [], "the settings program was never asked to save it");
});

void test("a role that changed in the file since the page was opened is not saved over, and what is there now is handed back", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const role = roles[0];
	const { page } = await serveChains(mac, scratch.program);
	await chainsAt(page);
	const changed = promised<Record<string, Array<{ model: string; thinking: string }>>>(readFileSync(scratch.file, "utf8"));
	changed[role] = [{ model: "test-provider/alpha", thinking: "max" }];
	writeFileSync(scratch.file, `${JSON.stringify(changed, null, 2)}\n`);

	const refused = await save(page, {
		role,
		expected: firstShown(),
		entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }],
	});

	assert.deepEqual([refused.status, /changed since this page was opened/.test(refused.body.message), /nothing was saved/.test(refused.body.message)], [409, true, true], refused.body.message);
	assert.deepEqual(promised<unknown>(readFileSync(scratch.file, "utf8")), changed, "the other change stands, byte for byte in parsed terms");
	assert.deepEqual(refused.body.chains?.roles.find((each) => each.name === role)?.entries, [
		{ model: "test-provider/alpha", thinking: "max", seats: [], fast: false, unavailable: false },
	], "what the role holds now rides with the refusal");
	assert.deepEqual(setDocuments(scratch.sets), [], "nothing was sent to the settings program");
});

void test("a role that held no models and left the file is handed back as gone, not refused in silence", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const held = promised<Record<string, Json>>(readFileSync(scratch.file, "utf8"));
	held["empty-extra"] = [];
	writeFileSync(scratch.file, `${JSON.stringify(held, null, 2)}\n`);
	const data = await chainsAt(page);
	assert.deepEqual(data.chains?.roles.find((each) => each.name === "empty-extra")?.entries, [], "the empty role is listed with no models");
	const goneFile = promised<Record<string, Json>>(readFileSync(scratch.file, "utf8"));
	delete goneFile["empty-extra"];
	writeFileSync(scratch.file, `${JSON.stringify(goneFile, null, 2)}\n`);

	const refused = await save(page, { role: "empty-extra", expected: [], entries: [{ model: "test-provider/beta", thinking: "low", seats: [], fast: false }] });
	assert.equal(refused.status, 400, refused.body.message);
	assert.match(refused.body.message, /Roles are not added here/);
	assert.ok(refused.body.chains, "what the file holds now rides with the refusal, so the screen can mark the role gone");
	assert.equal(refused.body.chains?.roles.some((each) => each.name === "empty-extra"), false, "and it no longer lists the role");
	assert.deepEqual(promised<unknown>(readFileSync(scratch.file, "utf8")), goneFile, "nothing was saved");
	assert.deepEqual(setDocuments(scratch.sets), []);
});

void test("two saves of different roles at the same moment both land", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program, { CHAINS_SET_DELAY: "0.3" });

	const [first, second] = await Promise.all([
		save(page, { role: roles[0], expected: firstShown(), entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] }),
		save(page, { role: roles[1], expected: [], entries: [{ model: "test-provider/gamma", thinking: "low", seats: [], fast: false }] }),
	]);

	assert.equal(first.status, 200, first.body.message);
	assert.equal(second.status, 200, second.body.message);
	const file = promised<Record<string, Json>>(readFileSync(scratch.file, "utf8"));
	assert.deepEqual(file[roles[0]], [{ model: "test-provider/beta", thinking: "high" }], "the first role's save is in the file");
	assert.deepEqual(file[roles[1]], [{ model: "test-provider/gamma", thinking: "low" }], "and so is the second's, neither overwriting the other");
});

void test("a save without the page's key, or from another login, is refused and changes nothing", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	mac.profile("HUB_TAILSCALE_LOGIN=person@example.com\nHUB_TAILSCALE_NAME=mac.tailnet.ts.net\n");
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const before = readFileSync(scratch.file, "utf8");
	const payload = { role: roles[0], expected: firstShown(), entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] };
	assert.equal((await save(page, payload, { "X-Hub-Key": "" })).status, 403, "no key");
	assert.equal((await save(page, payload, { Host: "mac.tailnet.ts.net", "X-Forwarded-For": "100.64.0.1", "Tailscale-User-Login": "other@example.com" })).status, 403, "another login");
	assert.equal(readFileSync(scratch.file, "utf8"), before);
	assert.deepEqual(setDocuments(scratch.sets), []);
});

void test("a Factory role the file does not hold is listed with no models and can be given some", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const missing = roles.at(-1);
	assert.ok(missing);
	const scratch = scratchChains(mac, roles);
	const { page } = await serveChains(mac, scratch.program);
	const data = await chainsAt(page);
	assert.deepEqual(data.chains?.roles.find((each) => each.name === missing)?.entries, [], "listed, holding no models");
	const saved = await save(page, { role: missing, expected: [], entries: [{ model: "test-provider/beta", thinking: "low", seats: [], fast: false }] });
	assert.equal(saved.status, 200, saved.body.message);
	const expectedFile = { ...scratch.before, [missing]: [{ model: "test-provider/beta", thinking: "low" }] };
	assert.deepEqual(promised<Record<string, Json>>(readFileSync(scratch.file, "utf8")), expectedFile);
	assert.deepEqual(setDocuments(scratch.sets).at(-1)?.values, {
		roles: [roles[0], roles[1], "extra-role", missing].map((name) => ({ name })),
		[`chain.${missing}`]: [{ model: "test-provider/beta", thinking: "low", seats: [], fast: false }],
	}, "the same save names every role the file holds, which is how the program accepts a new one");
});

void test("on a fresh Mac, whose Chains file holds no role, the models are offered and a role can be given one", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	writeFileSync(scratch.file, "{}\n");
	const { page } = await serveChains(mac, scratch.program);
	const data = await chainsAt(page);
	assert.deepEqual(data.chains?.models, offeredModels, "the models this Mac can use are offered");
	assert.deepEqual(data.chains?.thinking, thinkingLevels);
	assert.deepEqual(data.chains?.roles.map((each) => [each.name, each.entries]), roles.map((name) => [name, []]), "the Factory's roles alone, each with no models");
	assert.equal(readFileSync(scratch.file, "utf8"), "{}\n", "looking at the page writes nothing");
	const saved = await save(page, { role: roles[0], expected: [], entries: [{ model: "test-provider/beta", thinking: "low", seats: [], fast: false }] });
	assert.equal(saved.status, 200, saved.body.message);
	assert.deepEqual(promised<unknown>(readFileSync(scratch.file, "utf8")), { [roles[0]]: [{ model: "test-provider/beta", thinking: "low" }] });
});

// The screen in a stand-in browser.

type ScreenChains = {
	models: Array<string>;
	thinking: Array<string>;
	roles: Array<{ name: string; label?: string; entries: Array<ShownEntry> }>;
};

const screenFacts = (chains: ScreenChains): ChainsData => ({
	title: "Chains",
	pages: [{ title: "Main", href: "../", current: false }, { title: "Chains", href: "../chains/", current: true }],
	chains,
	message: null,
});

const workFacts = (): ScreenChains => ({
	models: offeredModels,
	thinking: thinkingLevels,
	roles: [
		{ name: "work", label: "Work", entries: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false, unavailable: true },
		] },
		{ name: "pm", label: "Project Manager", entries: [] },
	],
});

/** A role's plain name as the Bead writes it, for finding its section by its heading. */
const headingOf = (name: string): string => ({ gm: "GM", pm: "Project Manager", eo: "Epic Owner", em: "Epic Manager" })[name] ?? name.split("-").map((word, place) => (place === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word)).join(" ");

const roleSection = (screen: { body: PageElement }, name: string): PageElement =>
	the(screen.body, `the ${name} role`, (each) => each.className.split(" ").includes("chain-role") && all(each).some((kid) => kid.className.split(" ").includes("chain-role-name") && kid.textContent === headingOf(name)));

const entryOf = (screen: { body: PageElement }, role: string, model: string): PageElement =>
	the(roleSection(screen, role), `the ${model} entry`, (each) => each.className.split(" ").includes("chain-entry") && seen(each).join(" ").includes(model));

const findBox = (entry: PageElement): PageElement => the(entry, "its model finder", (each) => each.tagName === "INPUT");

/** Every button standing in an entry, by the words on it. */
const moveWords = (entry: PageElement) => all(entry).filter((each) => each.tagName === "BUTTON" && !each.hidden && !each.className.split(" ").includes("chain-model")).map((each) => each.textContent);

/** The button that folds and opens a role, by the class the page gives it. */
const foldButton = (section: PageElement): PageElement => the(section, "its fold button", (each) => each.tagName === "BUTTON" && each.className.split(" ").includes("chain-fold"));

/** Whether a role stands open, by its fold button's expanded state. */
const isOpen = (section: PageElement): boolean => foldButton(section).attributes.get("aria-expanded") === "true";

/** Taps a role's folded row, opening it or folding it again as a thumb would. */
const tapRole = async (screen: { body: PageElement }, name: string): Promise<void> => {
	await tap(foldButton(roleSection(screen, name)));
};

/** Whether an entry's model finder is showing: the box that holds it stands unhidden. */
const finderShown = (entry: PageElement): boolean => !withClass(entry, "chain-find-box")[0]?.hidden;

/** Taps a model's name so its finder shows, as the page asks. */
const revealFinder = async (entry: PageElement): Promise<void> => {
	if (!finderShown(entry)) {await tap(the(entry, "its model name", (each) => each.tagName === "BUTTON" && each.className.split(" ").includes("chain-model")));}
};

const pickModel = async (entry: PageElement, words: string, model: string): Promise<void> => {
	await revealFinder(entry);
	const box = findBox(entry);
	box.value = words;
	box.oninput?.();

	await tap(button(withClass(entry, "chain-matches")[0], model));
};

void test("the Chains screen shows every role with its models in order and each thinking level, seats and fast switch in words, an unusable model marked, and a role with none saying so", async () => {
	const screen = await openScreen("chains", { "data.json": () => screenFacts(workFacts()) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	const work = roleSection(screen, "work");
	assert.deepEqual(withClass(work, "chain-model").map((each) => each.textContent), ["test-provider/alpha", "test-provider/seat-model", "gone-provider/old"]);
	assert.deepEqual(withClass(work, "chain-entry").map((each) => the(each, "its thinking choice", (part) => part.tagName === "SELECT").value), ["high", "medium", "low"]);
	assert.match(seen(entryOf(screen, "work", "test-provider/seat-model")).join(" "), /several logins/);
	assert.match(seen(entryOf(screen, "work", "test-provider/seat-model")).join(" "), /[Ff]ast switch on/);
	assert.match(seen(entryOf(screen, "work", "gone-provider/old")).join(" "), /can no longer be used on this Mac/);
	assert.match(seen(roleSection(screen, "pm")).join(" "), /No models/);
	const entries = withClass(work, "chain-entry");
	assert.deepEqual(entries.map((each) => each.className.split(" ").includes("chain-entry-first")), [true, false, false], "the model in use stands first");
	assert.deepEqual(entries.map((each) => each.className.split(" ").includes("chain-entry-later")), [false, true, true], "the ones that take over stand after it");
	assert.deepEqual(entries.map((each) => each.className.split(" ").includes("chain-entry-unavailable")), [false, false, true], "an entry whose model this Mac can no longer use carries the refused colour on its edge, never the in-use one");
	assert.deepEqual(moveWords(entries[0]), ["Move down", "Remove"], "the first entry has nowhere to move up to, so no live Move up stands there");
	assert.deepEqual(moveWords(entries[1]), ["Move up", "Move down", "Remove"], "the middle entry can move both ways");
	assert.deepEqual(moveWords(entries[2]), ["Move up", "Remove"], "and the last has nowhere to move down to");
});

void test("a role with one model shows no move buttons at all, only Remove", async () => {
	const facts: ScreenChains = { models: offeredModels, thinking: thinkingLevels, roles: [{ name: "work", label: "Work", entries: [{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false }] }] };

	const screen = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	assert.deepEqual(moveWords(entryOf(screen, "work", "test-provider/alpha")), ["Remove"], "nowhere to move, so nothing dead to tap");
});

void test("every role is headed by its plain name, never a code, and a hyphenated role reads as words", async () => {
	const facts: ScreenChains = { models: offeredModels, thinking: thinkingLevels, roles: [
		{ name: "gm", label: "GM", entries: [] },
		{ name: "pm", label: "Project Manager", entries: [] },
		{ name: "eo", label: "Epic Owner", entries: [] },
		{ name: "em", label: "Epic Manager", entries: [] },
		{ name: "spec-review", label: "Spec review", entries: [] },
	] };

	const screen = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/");
	assert.deepEqual(withClass(screen.body, "chain-role-name").map((each) => each.textContent), ["GM", "Project Manager", "Epic Owner", "Epic Manager", "Spec review"]);
	assert.doesNotMatch(seen(screen.body).join("\n"), /(^|\n)(gm|pm|eo|em|spec-review)(\n|$)/, "no heading is a code");
});

void test("moving, thinking, finding by typing and removing on one role, then saving, sends that role's new Chain with what it held when the page opened", async () => {
	const savedAnswer = { message: "Work saved." };

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => savedAnswer,
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	const seat = entryOf(screen, "work", "test-provider/seat-model");
	await tap(button(seat, "Move up"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"], "moved up");
	await pickModel(entryOf(screen, "work", "test-provider/seat-model"), "gamma", "test-provider/gamma");
	const picked = entryOf(screen, "work", "test-provider/gamma");
	assert.doesNotMatch(seen(picked).join(" "), /several logins|[Ff]ast switch on/, "choosing another model clears the logins and the fast switch");
	const alphaThinking = the(entryOf(screen, "work", "test-provider/alpha"), "its thinking choice", (part) => part.tagName === "SELECT");
	alphaThinking.value = "low";
	await alphaThinking.onchange?.();
	await tap(button(entryOf(screen, "work", "gone-provider/old"), "Remove"));
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [
			{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
			{ model: "test-provider/alpha", thinking: "low", seats: [], fast: false },
		],
	}], "one save for the one role, carrying what it held when the page opened");
	assert.equal(screen.sent[0].key, keyIn("chains"), "with the page's key");
	assert.equal(screen.sent[0].path, "save");
	assert.match(seen(roleSection(screen, "work")).join(" "), /Work saved\./, "the server's words stand beside the role");
});

void test("adding a model to a role with none, the model found by typing part of its name", async () => {
	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => ({ message: "Project Manager saved." }),
	}, "http://mac.test/chains/");

	await tapRole(screen, "pm");
	await tap(button(roleSection(screen, "pm"), "Add model"));
	const added = withClass(roleSection(screen, "pm"), "chain-entry")[0];
	assert.ok(added);
	assert.equal(withClass(added, "chain-model")[0]?.textContent, "No model chosen yet.", "a model nobody chose is never put in as a finished entry");
	assert.ok(added.className.split(" ").includes("chain-entry-empty"), "and its edge is the empty state's, not the in-use green it would wear as first entry");
	await pickModel(added, "bet", "test-provider/beta");
	const thinking = the(entryOf(screen, "pm", "test-provider/beta"), "its thinking choice", (part) => part.tagName === "SELECT");
	assert.equal(thinking.value, "high", "a new model starts at high thinking, as setup gives a role with none");
	await tap(button(roleSection(screen, "pm"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{
		role: "pm",
		expected: [],
		entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }],
	}]);
});

void test("a refused save says why beside the role and keeps what the person edited", async () => {
	const reason = 'The entry 1 of the chain.work field names the model "test-provider/not-offered", which is not a model every pi folder on this Mac knows.';

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => ({ status: 409, message: reason }),
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.match(seen(roleSection(screen, "work")).join(" "), /not a model every pi folder/);
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"], "the person's order stands");
});

void test("a save refused because the role changed elsewhere shows what is there now", async () => {
	const now: ScreenChains = { ...workFacts(), roles: [{ name: "work", entries: [{ model: "test-provider/beta", thinking: "max", seats: [], fast: false }] }, { name: "pm", entries: [] }] };

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => ({ status: 409, message: "That role changed since this page was opened, so nothing was saved.", chains: now }),
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/beta"], "what is there now is shown in its place");
	assert.match(seen(roleSection(screen, "work")).join(" "), /changed since this page was opened/);
	assert.ok(withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-refused"), "in the refused colour after the refusal");
});

void test("a save that refuses to leave a role with no model says so beside it and keeps the empty list", async () => {
	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => ({ status: 400, message: "A role keeps at least one model, so nothing was saved." }),
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	const alpha = entryOf(screen, "work", "test-provider/alpha");
	await tap(button(alpha, "Remove"));
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Remove"));
	await tap(button(entryOf(screen, "work", "gone-provider/old"), "Remove"));
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.match(seen(roleSection(screen, "work")).join(" "), /keeps at least one model/);
	assert.match(seen(roleSection(screen, "work")).join(" "), /No models/);
	assert.deepEqual(screen.sent.map((each) => each.body), [{
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [],
	}]);
});

void test("saving one role leaves another role's unsaved edits, and the refusal beside them, where they were", async () => {
	const reason = "The entry 1 of the chain.work field names a model this Mac does not know.";
	const pmSaved: ScreenChains = { ...workFacts(), roles: [workFacts().roles[0], { name: "pm", entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] }] };

	const workEdited = [
		{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
		{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
		{ model: "gone-provider/old", thinking: "low", seats: [], fast: false, unavailable: true },
	];

	const workSaved: ScreenChains = { ...workFacts(), roles: [{ name: "work", entries: workEdited }, { name: "pm", entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] }] };

	const answers = [
		{ status: 409, message: reason },
		{ status: 200, message: "Project Manager saved.", chains: pmSaved },
		{ status: 200, message: "Work saved.", chains: workSaved },
	];

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => answers.shift() ?? { message: "saved." },
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await pickModel(entryOf(screen, "work", "test-provider/seat-model"), "gamma", "test-provider/gamma");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.match(seen(roleSection(screen, "work")).join(" "), /does not know/, "the refusal stands beside the edited role");
	await tapRole(screen, "pm");
	await tap(button(roleSection(screen, "pm"), "Add model"));
	await pickModel(withClass(roleSection(screen, "pm"), "chain-entry")[0], "bet", "test-provider/beta");
	await tap(button(roleSection(screen, "pm"), "Save"));
	assert.match(seen(roleSection(screen, "pm")).join(" "), /Project Manager saved\./);
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/gamma", "test-provider/alpha", "gone-provider/old"], "the other role's unsaved edits survive the save");
	assert.match(seen(roleSection(screen, "work")).join(" "), /does not know/, "and its refusal sentence still describes them");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{
			role: "work",
			expected: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
			entries: [
				{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
		},
		{ role: "pm", expected: [], entries: [{ model: "test-provider/beta", thinking: "high", seats: [], fast: false }] },
		{
			role: "work",
			expected: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
			entries: [
				{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
		},
	], "each role still carries what it held when the page opened, beside its own edits");
	assert.match(seen(roleSection(screen, "work")).join(" "), /Work saved\./);
	assert.match(seen(roleSection(screen, "pm")).join(" "), /test-provider\/beta/, "and the role saved before still shows its saved model");
});

void test("the model finder says when more models match than it shows, and typing more finds them", async () => {
	const models = Array.from({ length: 25 }, (_each, place) => `test-provider/model-${String(place + 1).padStart(2, "0")}`);
	const facts: ScreenChains = { models, thinking: thinkingLevels, roles: [{ name: "work", label: "Work", entries: [{ model: models[0], thinking: "high", seats: [], fast: false }] }] };

	const screen = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	const entry = entryOf(screen, "work", models[0]);
	await revealFinder(entry);
	const finder = findBox(entry);
	finder.value = "model";
	finder.oninput?.();

	assert.equal(withClass(entry, "chain-matches")[0].kids.filter((each) => each.tagName === "BUTTON").length, 20, "the matches shown are capped for a thumb");
	assert.match(seen(entry).join(" "), /More models match/, "and the person is told more exist");
	await pickModel(entry, "model-25", "test-provider/model-25");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/model-25"], "typing more of the name reaches past the cap");
});

void test("when no model is offered, the page says so instead of offering an empty finder", async () => {
	const facts: ScreenChains = { models: [], thinking: thinkingLevels, roles: [{ name: "work", label: "Work", entries: [] }] };

	const screen = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	assert.match(seen(screen.body).join(" "), /No models to choose from are shown right now/);
	assert.match(seen(roleSection(screen, "work")).join(" "), /No models yet\./);
});

void test("while a role's save is on its way every control of that role is disabled and it says it is saving, another role's are not, and they work again when the answer comes", async () => {
	const changedElsewhere: ScreenChains = { ...workFacts(), roles: [{ name: "work", entries: [{ model: "test-provider/gamma", thinking: "max", seats: [], fast: false }] }, { name: "pm", entries: [] }] };
	const resaved: ScreenChains = { ...workFacts(), roles: [{ name: "work", entries: [{ model: "test-provider/gamma", thinking: "max", seats: [], fast: false }, { model: "test-provider/beta", thinking: "max", seats: [], fast: false }] }, { name: "pm", entries: [] }] };

	type HeldSave = { status: number; message: string; chains: ScreenChains };

	const waiting: Array<(answer: HeldSave) => void> = [];
	let calls = 0;

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => (calls++ === 0 ? new Promise<HeldSave>((resolve) => {
			waiting.push(resolve);
		}) : { status: 200, message: "Work saved.", chains: resaved }),
	}, "http://mac.test/chains/");

	const controlsOf = (role: string) => all(roleSection(screen, role)).filter((each) => ["BUTTON", "SELECT", "INPUT"].includes(each.tagName));

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await revealFinder(entryOf(screen, "work", "test-provider/alpha"));
	const alphaFinder = findBox(entryOf(screen, "work", "test-provider/alpha"));
	alphaFinder.value = "bet";
	alphaFinder.oninput?.();
	const saving = tap(button(roleSection(screen, "work"), "Save"));
	assert.ok(controlsOf("work").length > 0 && controlsOf("work").every((each) => each.disabled), "every button, select and finder of the saving role is disabled");
	assert.ok(controlsOf("pm").length > 0 && controlsOf("pm").every((each) => !each.disabled), "the other role's controls stay live");
	assert.match(seen(roleSection(screen, "work")).join(" "), /Saving/, "and the page says it is saving");
	assert.ok(withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-saving"), "in the saving colour while it waits");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.equal(screen.sent.length, 1, "a second tap on Save sends nothing more");
	await tap(button(entryOf(screen, "work", "test-provider/alpha"), "Remove"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"], "no edit can be made during the wait");
	waiting.shift()?.({ status: 409, message: "That role changed since this page was opened, so nothing was saved. What it holds now is shown here.", chains: changedElsewhere });
	await saving;
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/gamma"], "the refused save shows what the file holds now");
	assert.match(seen(roleSection(screen, "work")).join(" "), /changed since this page was opened/);
	assert.ok(controlsOf("work").every((each) => !each.disabled), "the controls work again when the answer comes, whatever it is");
	await tap(button(roleSection(screen, "work"), "Add model"));
	await pickModel(withClass(roleSection(screen, "work"), "chain-entry")[1], "bet", "test-provider/beta");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{
			role: "work",
			expected: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
			entries: [
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			],
		},
		{
			role: "work",
			expected: [{ model: "test-provider/gamma", thinking: "max", seats: [], fast: false }],
			entries: [
				{ model: "test-provider/gamma", thinking: "max", seats: [], fast: false },
				{ model: "test-provider/beta", thinking: "max", seats: [], fast: false },
			],
		},
	], "the next save carries what the file held when the refusal came, beside the edits made after it");
	assert.match(seen(roleSection(screen, "work")).join(" "), /Work saved\./);
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/gamma", "test-provider/beta"], "and the saved Chain is what stands");
	assert.ok(withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-saved"), "in the saved colour after the save");
});

void test("a role no longer in the file is shown as gone, and every other role's edits stand", async () => {
	const facts: ScreenChains = {
		...workFacts(),
		roles: [
			{ name: "work", label: "Work", entries: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			] },
			{ name: "extra", label: "Extra", entries: [{ model: "test-provider/beta", thinking: "medium", seats: [], fast: false }] },
		],
	};

	const withoutExtra: ScreenChains = { ...facts, roles: [facts.roles[0]] };
	const workSaved: ScreenChains = { ...facts, roles: [{ name: "work", entries: [{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false }] }] };

	const answers = [
		{ status: 409, message: "That role changed since this page was opened, so nothing was saved. What it holds now is shown here.", chains: withoutExtra },
		{ status: 200, message: "Work saved.", chains: workSaved },
	];

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(facts),
		"save": () => answers.shift() ?? { message: "saved." },
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await tapRole(screen, "extra");
	await tap(button(entryOf(screen, "extra", "test-provider/beta"), "Remove"));
	await tap(button(roleSection(screen, "extra"), "Save"));
	assert.match(seen(roleSection(screen, "extra")).join(" "), /no longer in the Chains file/, "the role that left the file says so where it stood");
	assert.equal(withClass(roleSection(screen, "extra"), "chain-role-actions")[0]?.hidden, true, "and its Add model and Save buttons are hidden");
	assert.doesNotMatch(seen(roleSection(screen, "extra")).join(" "), /changed since this page was opened/, "nor does a sentence stand there claiming what the file holds is shown, when the role is gone");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha"], "the other role's unsaved order stands");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Remove"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/alpha"], "and editing it goes on from what is shown");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [
		{ role: "extra", expected: [{ model: "test-provider/beta", thinking: "medium", seats: [], fast: false }], entries: [] },
		{
			role: "work",
			expected: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			],
			entries: [{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false }],
		},
	], "the other role saves its shown edits, with what it held when the page opened");
});

void test("when the settings program offers no model at all, every model already in a Chain is marked as one this Mac can no longer use", async () => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles, []);
	const { page } = await serveChains(mac, scratch.program);
	const data = await chainsAt(page);
	assert.deepEqual(data.chains?.models, [], "the program offers no model at all");
	const first = data.chains?.roles.find((each) => each.name === roles[0]);
	assert.deepEqual(first?.entries.map((each) => each.model), ["test-provider/alpha", "gone-provider/old", "test-provider/seat-model"], "the Chain's models still stand as the file holds them");
	const held = data.chains?.roles.flatMap((each) => each.entries) ?? [];
	assert.equal(held.length, 4, "every role's models are there to be marked");
	assert.ok(held.every((each) => each.unavailable === true), "every one is marked as a model this Mac can no longer use, the first included, so none takes the colour of the model in use");
});

void test("a role's sentence goes at its next edit and another role's sentence stays", async () => {
	const alphaHigh: ShownEntry = { model: "test-provider/alpha", thinking: "high", seats: [], fast: false };
	const alphaLow: ShownEntry = { model: "test-provider/alpha", thinking: "low", seats: [], fast: false };
	const seatEntry: ShownEntry = { model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true };
	const goneEntry: ShownEntry = { model: "gone-provider/old", thinking: "low", seats: [], fast: false, unavailable: true };
	const gammaEntry: ShownEntry = { model: "test-provider/gamma", thinking: "medium", seats: [], fast: false };
	const betaEntry: ShownEntry = { model: "test-provider/beta", thinking: "high", seats: [], fast: false };

	const asSaved = (workEntries: Array<ShownEntry>, pmEntries: Array<ShownEntry>): ScreenChains => ({
		models: offeredModels,
		thinking: thinkingLevels,
		roles: [{ name: "work", label: "Work", entries: workEntries }, { name: "pm", label: "Project Manager", entries: pmEntries }],
	});

	const answers = [
		{ status: 200, message: "Work saved.", chains: asSaved([alphaHigh, seatEntry, goneEntry], []) },
		{ status: 200, message: "Project Manager saved.", chains: asSaved([alphaHigh, seatEntry, goneEntry], [betaEntry]) },
		{ status: 200, message: "Work saved.", chains: asSaved([alphaLow, seatEntry, goneEntry], [betaEntry]) },
		{ status: 200, message: "Work saved.", chains: asSaved([seatEntry, alphaLow, goneEntry], [betaEntry]) },
		{ status: 200, message: "Work saved.", chains: asSaved([gammaEntry, alphaLow, goneEntry], [betaEntry]) },
		{ status: 200, message: "Work saved.", chains: asSaved([gammaEntry, alphaLow], [betaEntry]) },
		{ status: 400, message: "Each model in a Chain needs its name and a thinking level." },
	];

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => answers.shift() ?? { message: "Work saved." },
	}, "http://mac.test/chains/");

	const workWords = () => seen(roleSection(screen, "work")).join(" ");
	const pmWords = () => seen(roleSection(screen, "pm")).join(" ");
	const saveWork = async () => { await tap(button(roleSection(screen, "work"), "Save")); };

	await tapRole(screen, "work");
	const firstThinking = the(entryOf(screen, "work", "test-provider/alpha"), "its thinking choice", (part) => part.tagName === "SELECT");
	firstThinking.value = "low";
	await firstThinking.onchange?.();

	const savedWork = () => {
		assert.match(workWords(), /Work saved\./, "the work role's save is said beside it");
		assert.ok(withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-saved"), "in the saved colour, as a save answered with the Chains shows it");
	};

	const editedWork = async (what: string) => {
		assert.doesNotMatch(workWords(), /Work saved\./, what);
		assert.ok(!withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-saved"), what + ", and not in the saved colour");

		if (!isOpen(roleSection(screen, "pm"))) {await tapRole(screen, "pm");}

		assert.match(pmWords(), /Project Manager saved\./, "the other role's sentence stays");
	};

	await saveWork();
	savedWork();

	await tapRole(screen, "pm");
	await tap(button(roleSection(screen, "pm"), "Add model"));
	await pickModel(withClass(roleSection(screen, "pm"), "chain-entry")[0], "bet", "test-provider/beta");
	await tap(button(roleSection(screen, "pm"), "Save"));
	assert.match(pmWords(), /Project Manager saved\./, "and the other role's save is said beside it");
	assert.ok(withClass(roleSection(screen, "pm"), "chain-message")[0]?.className.split(" ").includes("chain-message-saved"), "in the saved colour beside it too");

	await tapRole(screen, "work");
	const alphaThinking = the(entryOf(screen, "work", "test-provider/alpha"), "its thinking choice", (part) => part.tagName === "SELECT");
	alphaThinking.value = "low";
	await alphaThinking.onchange?.();
	await editedWork("changing a thinking level takes the edited role's sentence away");
	await saveWork();
	savedWork();

	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await editedWork("moving a model takes the edited role's sentence away");
	await saveWork();
	savedWork();

	await pickModel(entryOf(screen, "work", "test-provider/seat-model"), "gamma", "test-provider/gamma");
	await editedWork("choosing another model takes the edited role's sentence away");
	await saveWork();
	savedWork();

	await tap(button(entryOf(screen, "work", "gone-provider/old"), "Remove"));
	await editedWork("removing a model takes the edited role's sentence away");
	await saveWork();
	savedWork();

	await tap(button(roleSection(screen, "work"), "Add model"));
	await editedWork("adding a model takes the edited role's sentence away");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/gamma", "test-provider/alpha", "No model chosen yet."]);
	await saveWork();
	assert.match(workWords(), /needs its name and a thinking level/, "the refusal is said beside the role");
	assert.ok(withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-refused"), "in the refused colour");
	assert.match(pmWords(), /Project Manager saved\./, "the other role's sentence stays");
	await pickModel(withClass(roleSection(screen, "work"), "chain-entry")[2], "bet", "test-provider/beta");
	assert.doesNotMatch(workWords(), /needs its name/, "choosing a model takes a refusal away too, as it takes a save away");
	assert.ok(!withClass(roleSection(screen, "work"), "chain-message")[0]?.className.split(" ").includes("chain-message-refused"), "and not in the refused colour");
	assert.match(pmWords(), /Project Manager saved\./, "the other role's sentence still stays");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/gamma", "test-provider/alpha", "test-provider/beta"]);
});

void test("choosing the model an entry already holds keeps its logins and its fast switch, and choosing another model clears both and the mark on the old one", async () => {
	const savedWithSeats: ScreenChains = { ...workFacts(), roles: [workFacts().roles[0], { name: "pm", label: "Project Manager", entries: [] }] };

	const savedCleared: ScreenChains = { ...workFacts(), roles: [{ name: "work", label: "Work", entries: [
		{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
		{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
		{ model: "test-provider/beta", thinking: "low", seats: [], fast: false },
	] }, { name: "pm", label: "Project Manager", entries: [] }] };

	const answers = [
		{ status: 200, message: "Work saved.", chains: savedWithSeats },
		{ status: 200, message: "Work saved.", chains: savedCleared },
	];

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => answers.shift() ?? { message: "Work saved." },
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await pickModel(entryOf(screen, "work", "test-provider/seat-model"), "seat", "test-provider/seat-model");
	assert.match(seen(entryOf(screen, "work", "test-provider/seat-model")).join(" "), /several logins/, "choosing the model it already holds keeps the logins it takes turns between");
	assert.match(seen(entryOf(screen, "work", "test-provider/seat-model")).join(" "), /[Ff]ast switch on/, "and its fast switch");
	const goneThinking = the(entryOf(screen, "work", "gone-provider/old"), "its thinking choice", (part) => part.tagName === "SELECT");
	goneThinking.value = "medium";
	await goneThinking.onchange?.();
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent[0]?.body, {
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "medium", seats: [], fast: false },
		],
	}, "the save the screen sends keeps the logins and the fast switch, exactly as they stood");

	await pickModel(entryOf(screen, "work", "test-provider/seat-model"), "gamma", "test-provider/gamma");
	await pickModel(entryOf(screen, "work", "gone-provider/old"), "bet", "test-provider/beta");
	assert.doesNotMatch(seen(entryOf(screen, "work", "test-provider/gamma")).join(" "), /several logins|[Ff]ast switch on/, "choosing another model clears the logins and the fast switch");
	assert.doesNotMatch(seen(entryOf(screen, "work", "test-provider/beta")).join(" "), /can no longer be used/, "and choosing another model for an unusable one clears its mark");
	assert.ok(!entryOf(screen, "work", "test-provider/beta").className.split(" ").includes("chain-entry-unavailable"), "in none of its colours");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent[1]?.body, {
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/gamma", thinking: "medium", seats: [], fast: false },
			{ model: "test-provider/beta", thinking: "low", seats: [], fast: false },
		],
	}, "the save the screen sends for the other choices has neither logins nor fast switch on either");
});

void test("Move down puts a model one place lower, and the save sends it there", async () => {
	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => ({ message: "Work saved." }),
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/alpha"), "Move down"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"], "the first model falls one place, and the one below it rises into its place");
	await tap(button(entryOf(screen, "work", "test-provider/alpha"), "Move down"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "gone-provider/old", "test-provider/alpha"], "and again, one place lower");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.deepEqual(screen.sent.map((each) => each.body), [{
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
		],
	}], "the save sends the models in the order the moves left them");
});

void test("a save that gets no answer keeps the edits, says so, and gives the controls back", async () => {
	const savedEdited: ScreenChains = { ...workFacts(), roles: [{ name: "work", label: "Work", entries: [
		{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
		{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
		{ model: "gone-provider/old", thinking: "low", seats: [], fast: false, unavailable: true },
	] }, { name: "pm", label: "Project Manager", entries: [] }] };

	let calls = 0;

	const screen = await openScreen("chains", {
		"data.json": () => screenFacts(workFacts()),
		"save": () => {
			if (calls++ === 0) {throw new Error("the save got no answer");}

			return { status: 200, message: "Work saved.", chains: savedEdited };
		},
	}, "http://mac.test/chains/");

	await tapRole(screen, "work");
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.match(seen(roleSection(screen, "work")).join(" "), /Chains could not be saved right now\./, "the unanswered save is said beside the role");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"], "the edits stand");
	const controls = all(roleSection(screen, "work")).filter((each) => ["BUTTON", "SELECT", "INPUT"].includes(each.tagName));
	assert.ok(controls.length > 0 && controls.every((each) => !each.disabled), "every control of the role works again");
	await tap(button(roleSection(screen, "work"), "Save"));
	assert.equal(screen.sent.length, 2, "saving again sends again");
	assert.deepEqual(screen.sent[1]?.body, {
		role: "work",
		expected: [
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
		entries: [
			{ model: "test-provider/seat-model", thinking: "medium", seats: ["test-provider", "other-provider"], fast: true },
			{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
			{ model: "gone-provider/old", thinking: "low", seats: [], fast: false },
		],
	}, "the second save sends the kept edits against what the role held when the page opened");
	assert.match(seen(roleSection(screen, "work")).join(" "), /Work saved\./);
});

void test("when the server sends no Chains, the screen shows the server's sentence", async () => {
	const screen = await openScreen("chains", {
		"data.json": () => ({ title: "Chains", pages: [{ title: "Main", href: "../", current: false }, { title: "Chains", href: "../chains/", current: true }], chains: null, message: "The list of the Factory's roles could not be read, so the Chains are not shown." }),
	}, "http://mac.test/chains/");

	assert.match(seen(screen.body).join(" "), /The list of the Factory's roles could not be read, so the Chains are not shown\./, "the server's own sentence stands where the Chains would, not a plainer one of the screen's");
});

void test("folded, the page is a list to read: each role's name, first model and thinking level, how many more follow, an unusable model marked wherever it stands, and no editing controls showing", async () => {
	const facts: ScreenChains = {
		models: offeredModels,
		thinking: thinkingLevels,
		roles: [
			{ name: "work", label: "Work", entries: [
				{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false },
				{ model: "test-provider/beta", thinking: "medium", seats: [], fast: false },
				{ model: "test-provider/gamma", thinking: "low", seats: [], fast: false, unavailable: true },
			] },
			{ name: "eo", label: "Epic Owner", entries: [{ model: "gone-provider/old", thinking: "max", seats: [], fast: false, unavailable: true }] },
			{ name: "pm", label: "Project Manager", entries: [] },
		],
	};

	const screen = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/");
	const workWords = seen(roleSection(screen, "work")).join("");
	assert.match(workWords, /Work/);
	assert.match(workWords, /test-provider\/alpha/);
	assert.match(workWords, /high/);
	assert.match(workWords, /2 more/, "three models are said as the first and two more");
	assert.match(workWords, /1 unavailable/, "a later model this Mac cannot use is counted in the folded row, without opening the role");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-summary-unavailable").map((each) => each.textContent), [" · 1 unavailable"], "in the mark's own span, where the refused colour stands");
	assert.doesNotMatch(workWords, /test-provider\/beta/, "the models after the first are not shown folded");
	assert.equal(isOpen(roleSection(screen, "work")), false, "every role starts folded");
	const eoWords = seen(roleSection(screen, "eo")).join("");
	assert.match(eoWords, /Epic Owner/);
	assert.match(eoWords, /gone-provider\/old/);
	assert.match(eoWords, /max/);
	assert.match(eoWords, /1 unavailable/, "a first model this Mac cannot use is marked in the folded row");
	assert.match(seen(roleSection(screen, "pm")).join(" "), /No models/);

	for (const name of ["work", "eo", "pm"]) {
		const words = seen(roleSection(screen, name)).join(" ");
		assert.doesNotMatch(words, /Add model|Remove|Move up|Move down/, `${name} shows no editing controls while folded`);
		assert.ok(withClass(roleSection(screen, name), "chain-save").every((each) => each.hidden), `${name} shows no Save while folded`);
	}
});

void test("a tap opens a role and closes the clean one that was open, a role with unsaved changes stays open, and folding it by its own tap says so in its row with its edits standing", async () => {
	const screen = await openScreen("chains", { "data.json": () => screenFacts(workFacts()) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	assert.ok(isOpen(roleSection(screen, "work")), "a tap opens the tapped role");
	await tapRole(screen, "pm");
	assert.ok(isOpen(roleSection(screen, "pm")), "the tapped role opens");
	assert.equal(isOpen(roleSection(screen, "work")), false, "and the clean role that was open closes");
	await tap(button(roleSection(screen, "pm"), "Add model"));
	assert.match(seen(roleSection(screen, "pm")).join(" "), /No model chosen yet\./, "the added model stands in the open role");
	await tapRole(screen, "work");
	assert.ok(isOpen(roleSection(screen, "work")), "the other role opens");
	assert.ok(isOpen(roleSection(screen, "pm")), "but the role with unsaved changes stays open");
	await tapRole(screen, "pm");
	assert.equal(isOpen(roleSection(screen, "pm")), false, "a tap on the dirty role itself folds it");
	assert.match(seen(roleSection(screen, "pm")).join(" "), /Unsaved changes/, "and its folded row says changes are not saved");
	await tapRole(screen, "pm");
	assert.ok(isOpen(roleSection(screen, "pm")), "tapping it again reopens it");
	assert.match(seen(roleSection(screen, "pm")).join(" "), /No model chosen yet\./, "with the unsaved edit still standing");
	await tapRole(screen, "pm");
	assert.equal(isOpen(roleSection(screen, "pm")), false, "folded again");
});

void test("Save and Undo changes show only while a role differs from what is saved, and Undo brings back what was saved", async () => {
	const screen = await openScreen("chains", { "data.json": () => screenFacts(workFacts()) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	const saveShown = () => !withClass(roleSection(screen, "work"), "chain-save")[0]?.hidden;
	const undoShown = () => !withClass(roleSection(screen, "work"), "chain-undo")[0]?.hidden;
	assert.equal(saveShown(), false, "no Save stands before any change");
	assert.equal(undoShown(), false, "and no Undo changes");
	assert.doesNotMatch(seen(roleSection(screen, "work")).join(" "), /Undo changes/);
	await tap(button(entryOf(screen, "work", "test-provider/seat-model"), "Move up"));
	assert.equal(saveShown(), true, "Save shows once a model moves");
	assert.equal(undoShown(), true, "Undo changes shows beside it");
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/seat-model", "test-provider/alpha", "gone-provider/old"]);
	await tap(button(roleSection(screen, "work"), "Undo changes"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/alpha", "test-provider/seat-model", "gone-provider/old"], "Undo brings back what was saved");
	assert.equal(saveShown(), false, "and Save goes once nothing differs");
	assert.equal(undoShown(), false, "and Undo changes goes with it");
	const alphaThinking = the(entryOf(screen, "work", "test-provider/alpha"), "its thinking choice", (part) => part.tagName === "SELECT");
	alphaThinking.value = "low";
	await alphaThinking.onchange?.();
	assert.equal(saveShown(), true, "changing a thinking level shows Save");
	alphaThinking.value = "high";
	await alphaThinking.onchange?.();
	assert.equal(saveShown(), false, "changing it back to what is saved hides Save again");
	assert.equal(undoShown(), false, "and hides Undo changes");
	await tap(button(entryOf(screen, "work", "gone-provider/old"), "Move up"));
	assert.deepEqual(withClass(roleSection(screen, "work"), "chain-model").map((each) => each.textContent), ["test-provider/alpha", "gone-provider/old", "test-provider/seat-model"]);
	await tap(button(roleSection(screen, "work"), "Undo changes"));
	const gone = entryOf(screen, "work", "gone-provider/old");
	assert.ok(gone.className.split(" ").includes("chain-entry-unavailable"), "undo brings back what was saved, the unusable model's mark included");
	assert.match(seen(gone).join(" "), /can no longer be used on this Mac/);
});

void test("the model finder shows only after a tap on the model's name, and an added model's finder shows at once", async () => {
	const screen = await openScreen("chains", { "data.json": () => screenFacts(workFacts()) }, "http://mac.test/chains/");
	await tapRole(screen, "work");
	const alpha = entryOf(screen, "work", "test-provider/alpha");
	assert.equal(finderShown(alpha), false, "no finder stands before any tap on a model");
	assert.equal(withClass(alpha, "chain-find-box")[0]?.hidden, true, "the finder itself is hidden");
	await revealFinder(alpha);
	assert.equal(finderShown(alpha), true, "a tap on the model's name shows its finder");
	await tapRole(screen, "pm");
	await tap(button(roleSection(screen, "pm"), "Add model"));
	const added = withClass(roleSection(screen, "pm"), "chain-entry")[0];
	assert.ok(added);
	assert.equal(finderShown(added), true, "Add model shows the new model's finder at once");
	await pickModel(added, "bet", "test-provider/beta");
	const picked = entryOf(screen, "pm", "test-provider/beta");
	assert.equal(finderShown(picked), false, "choosing a model puts its finder away");
});

void test("chains/#eo opens the Epic Owner's role and scrolls to it, and an unknown name opens the page with every role folded", async () => {
	const facts: ScreenChains = {
		models: offeredModels,
		thinking: thinkingLevels,
		roles: [
			{ name: "work", label: "Work", entries: [{ model: "test-provider/alpha", thinking: "high", seats: [], fast: false }] },
			{ name: "eo", label: "Epic Owner", entries: [{ model: "test-provider/beta", thinking: "xhigh", seats: [], fast: false }] },
			{ name: "pm", label: "Project Manager", entries: [] },
		],
	};

	const linked = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/#eo");
	assert.ok(isOpen(roleSection(linked, "eo")), "the named role stands open");
	assert.equal(isOpen(roleSection(linked, "work")), false, "and the others stay folded");
	assert.equal(isOpen(roleSection(linked, "pm")), false);
	assert.ok(roleSection(linked, "eo").scrolls > 0, "and the page scrolled to it");
	assert.match(seen(roleSection(linked, "eo")).join(" "), /test-provider\/beta/);
	const unknown = await openScreen("chains", { "data.json": () => screenFacts(facts) }, "http://mac.test/chains/#nosuchrole");

	for (const name of ["work", "eo", "pm"]) {
		assert.equal(isOpen(roleSection(unknown, name)), false, `${name} stays folded for an unknown address`);
		assert.equal(roleSection(unknown, name).scrolls, 0, "and nothing scrolls");
	}
});

void test("in Chrome at 375 by 812, eleven folded roles fit one screen, each showing its first model and thinking level, the three-model role saying how many more follow", async (t) => {
	const mac = factoryHome();
	const roles = factoryRoles().slice(0, 11);
	assert.equal(roles.length, 11, "the eleven roles this Mac lists");
	const scratch = scratchChains(mac, factoryRoles());
	const held: Record<string, Json> = {};
	roles.forEach((role, place) => {
		held[role] = place === 0
			? [{ model: "test-provider/alpha", thinking: "high" }, { model: "test-provider/beta", thinking: "medium" }, { model: "test-provider/gamma", thinking: "low" }]
			: [{ model: "test-provider/alpha", thinking: "high" }];
	});
	writeFileSync(scratch.file, `${JSON.stringify(held, null, 2)}\n`);
	const { page } = await serveChains(mac, scratch.program);
	const opened = await openPage(t, `http://127.0.0.1:${page.port}/chains/`);

	if (opened === null) {return;}

	const chromePage = opened.page;
	await until("the eleven folded roles", async () => (await chromePage.locator(".chain-role").count()) === 11);

	type Measured = { height: number; modelsAt: Array<number>; sections: Array<{ bottom: number; text: string }>; visibleSaves: number };

	const measured: Measured = await chromePage.evaluate((_before: string) => ({
		height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
		modelsAt: [...new Set([...document.querySelectorAll(".chain-summary")].map((summary) => Math.round(summary.getBoundingClientRect().left)))],
		sections: [...document.querySelectorAll(".chain-role")].map((section) => {
			const box = section.getBoundingClientRect();

			return { bottom: box.bottom, text: section.textContent ?? "" };
		}),
		visibleSaves: [...document.querySelectorAll(".chain-save")].filter((button) => button.getClientRects().length > 0).length,
	}), "");

	assert.ok(measured.height <= 812, `the folded page is no higher than one phone screen: ${measured.height}px`);
	assert.equal(measured.modelsAt.length, 1, "the models of all roles begin at one line down the page, to be read as a column");
	assert.ok(measured.sections.every((section) => section.bottom <= 812), "every role stands within the one screen, nothing below the fold");
	roles.forEach((role, place) => {
		assert.ok(measured.sections[place]?.text.includes(headingOf(role)), `${role} is named in its folded row`);
		assert.ok(measured.sections[place]?.text.includes("test-provider/alpha"), `${role} shows its first model folded`);
		assert.ok(measured.sections[place]?.text.includes("high"), `${role} shows its first model's thinking level`);
	});
	assert.match(measured.sections[0]?.text ?? "", /2 more/, "the role with three models says how many more follow");
	assert.equal(measured.visibleSaves, 0, "and no Save stands anywhere folded");
	await chromePage.goto("about:blank");
	await chromePage.goto(`http://127.0.0.1:${page.port}/chains/#eo`);
	await until("the Epic Owner folded row open", async () => (await chromePage.locator("#eo .chain-fold").evaluate((button) => button.getAttribute("aria-expanded") === "true")) === true);
	const eoBox = await chromePage.locator("#eo").boundingBox();
	assert.ok(eoBox && eoBox.y >= 0 && eoBox.y < 812, "chains/#eo lands on the Epic Owner's role in view");
	assert.ok(await chromePage.locator("#eo .chain-entry .chain-model").first().isVisible(), "its models stand open there");
});

void test("in Chrome, an open role with ten models keeps its folded row at the top while its later entries scroll under it", async (t) => {
	const mac = factoryHome();
	const roles = factoryRoles();
	const scratch = scratchChains(mac, roles);
	const held: Record<string, Json> = {};

	for (const role of roles) {
		held[role] = role === "eo"
			? Array.from({ length: 10 }, (_each, place) => ({ model: offeredModels[place % offeredModels.length], thinking: "high" }))
			: [{ model: "test-provider/alpha", thinking: "high" }];
	}

	writeFileSync(scratch.file, `${JSON.stringify(held, null, 2)}\n`);
	const { page } = await serveChains(mac, scratch.program);
	const opened = await openPage(t, `http://127.0.0.1:${page.port}/chains/#eo`);

	if (opened === null) {return;}

	const chromePage = opened.page;
	await until("the Epic Owner's ten models", async () => (await chromePage.locator("#eo .chain-entry").count()) === 10);
	const seventh = chromePage.locator("#eo .chain-entry").nth(6);
	const seventhBox = await seventh.boundingBox();
	assert.ok(seventhBox, "the seventh entry stands on the page");

	await chromePage.evaluate((where: string) => window.scrollTo(0, window.scrollY + Number(where)), String(seventhBox.y - 250));

	const foldBox = await until("the open role's row held at the top", async () => {
		const box = await chromePage.locator("#eo .chain-fold").boundingBox();

		return box && box.y >= 0 && box.y <= 2 ? {y: box.y} : false;
	}, 5);

	assert.ok(foldBox.y >= 0 && foldBox.y <= 2, "the row naming the role stands at the top, not scrolled away");
	const shownSeventh = await seventh.boundingBox();
	assert.ok(shownSeventh && shownSeventh.y > foldBox.y && shownSeventh.y < 812, "the seventh entry reads under the held row");
});
