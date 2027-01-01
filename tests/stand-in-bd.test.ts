/**
 * Every other test asks tests/fixtures/stand-in-bd.py for its Beads, so this one holds the stand-in to
 * bd: the same calls, in the same order, on one real Beads database and on the stand-in's, and the two
 * answers compared. It is the only test that makes a real database, which costs seconds.
 *
 * An answer is its exit code, what it printed, and what a refusal said. Ids are compared by the Bead they
 * name. What each database makes up for itself, a moment, an author or a revision, is compared by its form
 * alone, and a list without regard to its order. Not compared are the answers a test asks the stand-in to
 * fail with, which its own top names.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { putStandInBd } from "./fixtures/copy-template.ts";
import { promised } from "./fixtures/factory-home.ts";
import type { Bead, Json } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";

/** One of the two: a folder of its own holding the project, and the bd first on its PATH. */
type Side = {
	dir: string;
	project: string;
	bd: (folder: string, ...args: Array<string>) => { status: number | null; stdout: string; stderr: string };
	git: (folder: string, ...args: Array<string>) => string;
	/** The ids this side gave, by the name the calls below use for each. */
	ids: Map<string, string>;
};

const makeSide = (prepare: (bin: string) => void): Side => {
	const dir = scratchDir("factory-stand-in-bd-");
	const project = join(dir, "alpha");
	const bin = join(dir, "bin");
	mkdirSync(project);
	mkdirSync(bin);
	mkdirSync(join(dir, "home"));
	prepare(bin);
	const env = { ...process.env, HOME: join(dir, "home"), PATH: `${bin}:${process.env.PATH ?? ""}` };

	// The metrics calls below compare each side's saved setting, which a DO_NOT_TRACK this
	// shell exports would override on the real bd alone.
	delete env.DO_NOT_TRACK;
	const git: Side["git"] = (folder, ...args) => execFileSync("git", ["-C", folder, ...args], { env, encoding: "utf8" }).trim();
	git(dir, "init", "-q", project);

	return {
		dir,
		project,
		bd: (folder, ...args) => {
			const { status, stdout, stderr } = spawnSync("bd", args, { cwd: folder, env, encoding: "utf8" });

			return { status, stdout, stderr };
		},
		git,
		ids: new Map(),
	};
};

/** Fields a database fills in for itself, so that only their form can be the same on both. */
const ownWords = new Set(["owner", "created_by", "author", "revision", "id of a comment"]);

/** A guard that checks a printed value before its words are read. */
function isText(value: Json): value is string {
	return typeof value === "string";
}

/** A guard that checks a printed value before its fields are read. */
function isRecord(value: Json): value is { readonly [name: string]: Json } {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a printed value before its entries are read. */
function isList(value: Json): value is ReadonlyArray<Json> {
	return Array.isArray(value);
}

/** A printed value with this side's own ids, moments and people taken out of it. */
const plain = (value: Json, field = ""): Json => {
	if (isText(value)) {
		if (ownWords.has(field)) {return `<${field}>`;}

		return field !== "due_at" && /^\d{4}-\d\d-\d\dT[\d:]+Z$/.test(value) ? "<moment>" : value;
	}

	if (isList(value)) {
		return value.map((each) => plain(each)).sort((one, other) => (JSON.stringify(one) < JSON.stringify(other) ? -1 : 1));
	}

	if (!isRecord(value)) {return value;}

	const comment = "author" in value;

	return Object.fromEntries(
		Object.entries(value)
			.sort(([one], [other]) => (one < other ? -1 : 1))
			.map(([name, each]) => [name, plain(each, comment && name === "id" ? "id of a comment" : name)]),
	);
};

const isJson = (text: string): boolean => /^\s*[[{]/.test(text);

/** A call's word with this side's own ids in the place of the `$names`. */
const withIds = (side: Side, word: string): string =>
	word.replaceAll(/\$(\w+)/g, (_, name: string) => side.ids.get(name) ?? assert.fail(`no Bead is called ${name}`));

/** What one side answered to a call whose `$names` stand for its own ids. */
const answer = (side: Side, folder: string, call: Array<string>) => {
	const { status, stdout, stderr } = side.bd(folder, ...call.map((word) => withIds(side, word)));

	/** The longest id first, because a child's begins with its parent's. */
	const named = (text: string): string =>
		[...side.ids].sort(([, one], [, other]) => other.length - one.length).reduce((said, [name, id]) => said.replaceAll(id, `$${name}`), text);

	const printed = named(stdout).trim();
	const lines = call.includes("export") ? printed.split("\n").filter(Boolean).map((line) => promised<Json>(line)) : undefined;

	return { status, printed: plain(lines ?? (isJson(printed) ? promised<Json>(printed) : printed)), refused: status === 0 ? "" : named(stderr).trim() };
};

const real = makeSide(() => {});
const standIn = makeSide(putStandInBd);

/** Makes one call on both and holds the second answer to the first. */
const same = (...call: Array<string>): void => {
	assert.deepEqual(answer(standIn, standIn.project, call), answer(real, real.project, call), `bd ${call.join(" ")}`);
};

/** Makes a Bead on both, and gives it the name later calls use. */
const create = (name: string, ...options: Array<string>): void => {
	const made = [real, standIn].map((side) => {
		const { status, stdout, stderr } = side.bd(side.project, "create", "--silent", ...options.map((word) => withIds(side, word)));
		assert.equal(status, 0, stderr);
		side.ids.set(name, stdout.trim());

		// The part of an id bd draws at random is as long as it finds it needs.
		return stdout.replace(/^alpha-[a-z0-9]+/, "alpha-<drawn>");
	});

	assert.equal(made[1], made[0], `the id of ${name}`);
};

/** Defers the Epic, on real bd by its own update and on the stand-in by the store it keeps. */
const defer = (until: string): void => {
	assert.equal(real.bd(real.project, "update", withIds(real, "$deferred_epic"), `--defer=${until}`).status, 0);
	const store = join(standIn.project, ".beads", "stand-in.json");
	const held = promised<Array<Bead>>(readFileSync(store, "utf8"));
	const epic = standIn.ids.get("deferred_epic");

	writeFileSync(store, JSON.stringify(held.map((bead) => bead.id === epic ? { ...bead, status: "deferred", defer_until: `${until}T06:00:00Z` } : bead)));
};

/** Shows a Bead as a person sees it on both, and compares the heading, all that the stand-in prints. */
const sameHeading = (name: string): void => {
	const [ours, bds] = [standIn, real].map((side) => String(answer(side, side.project, ["show", `$${name}`]).printed).split("\n")[0]);

	assert.equal(ours, bds, `bd show ${name}`);
};

/** Shows a Bead on both by its id without the project's name before it. */
const sameShortened = (name: string): void => {
	const [ours, bds] = [standIn, real].map((side) => answer(side, side.project, ["show", withIds(side, `$${name}`).replace(/^alpha-/, ""), "--json"]));

	assert.deepEqual(ours, bds, `bd show ${name}, shortened`);
};

/** Every reading call, so that what a write left is compared in each shape it is read in. */
const sameReads = (): void => {
	same("export");
	same("list", "--all", "--json", "--limit", "0");
	same("ready", "--json", "--limit", "0");
};

/** What beginning a project left in its repo. */
const begun = ({ git, project }: Pick<Side, "git" | "project">) => ({
	commits: git(project, "log", "--format=%an %s"),
	files: git(project, "ls-files"),
	uncommitted: git(project, "status", "--short"),
	role: git(project, "config", "--local", "beads.role"),
});

void test("the stand-in bd begins a project as bd does", () => {
	same("list", "--json");

	for (const side of [real, standIn]) {
		writeFileSync(join(side.project, "README.md"), "# alpha\n");
		side.git(side.project, "add", "README.md");
		side.git(side.project, "commit", "-qm", "Start alpha");
		const { status, stderr } = side.bd(side.project, "init", "--non-interactive", "--quiet");
		assert.equal(status, 0, stderr);
	}

	assert.deepEqual(begun(standIn), begun(real));
	same("export");
	same("list", "--json");
});

void test("the stand-in bd answers every read and write as bd does", () => {
	create("root", "--type=epic", "--title=alpha", "--labels=project-root,big", "-p=1", "--due=2099-06-30", "-d", "Owns:\n\nReads from:");
	create("heir", "--title=A child that inherits", "--parent", "$root");
	create("plain", "--title=A child that does not", "--parent", "$root", "--no-inherit-labels", "--priority=0");
	create("later", "--title=A follow-up", "--parent", "$root", "--no-inherit-labels", "--labels=follow-up", "--defer=2099-01-15", "--description", "Look again later");
	create("earlier", "--title=A follow-up already due", "--parent", "$root", "--no-inherit-labels", "--labels=follow-up", "--defer=2020-01-15");
	create("loose", "--type=task", "--title=Loose work", "--description", "Some words");
	create("deep", "--title=A piece of a piece", "--parent", "$plain");
	create("needy", "--type=epic", "--title=Waits for the loose work");
	sameReads();
	// The Factory never makes a Bead wait for another, so the stand-in is told of it in its store.
	const { needy, loose } = Object.fromEntries(standIn.ids);
	const store = join(standIn.project, ".beads", "stand-in.json");
	const held = promised<Array<Bead>>(readFileSync(store, "utf8"));
	writeFileSync(store, JSON.stringify(held.map((bead) => (bead.id === needy ? { ...bead, waits_for: [loose] } : bead))));
	assert.equal(real.bd(real.project, "dep", "add", withIds(real, "$needy"), withIds(real, "$loose")).status, 0);

	same("comments", "add", "$plain", "Ask: decision\nQuestion: Shall we?");
	same("comments", "$plain", "--json");
	same("comments", "$loose", "--json");
	same("label", "add", "$plain", "waiting-on-human");
	same("label", "add", "$plain", "answered");
	same("label", "add", "$plain", "answered");
	same("label", "remove", "$plain", "waiting-on-human");
	same("label", "remove", "$plain", "waiting-on-human");
	same("label", "list", "$plain", "--json");
	same("label", "list", "$loose", "--json");
	same("show", "$plain", "--json", "--include-comments");
	same("remember", "Always test the zephyr path first", "--key=zephyr-lesson");
	same("remember", "unrelated lesson about marmalade", "--key=marmalade-lesson");
	same("memories", "--json");
	same("memories", "zephyr", "--json");
	same("memories", "absentword", "--json");
	same("memories");
	same("memories", "zephyr");

	for (const name of ["root", "plain", "needy", "loose"]) {same("show", `$${name}`, "--json");}

	same("show", "$plain", "$loose", "--json");
	sameShortened("loose");
	sameShortened("plain");
	sameHeading("root");
	sameHeading("plain");
	sameReads();
	same("ready", "--exclude-type=spike,epic", "--json", "--limit", "0");
	same("list", "--label", "answered", "--json", "-n", "0");
	same("list", "--parent", "$root", "--status=open,in_progress,blocked", "--json", "--limit", "0");
	same("list", "--no-parent", "-t", "epic", "--json", "-n", "0");
	same("list", "--type", "epic", "--status", "open", "--json", "--limit", "0");
	same("list", "--all", "--json", "--limit", "0", "--flat", "--brief");

	same("update", "$needy", "-s", "in_progress");
	same("update", "$loose", "--parent", "$root");
	same("update", "$loose", "--parent", "");
	same("update", "$heir", "--parent", "$needy", "--add-label", "one", "--add-label=two", "--remove-label", "big", "-p=3");
	same("update", "$plain", "--status", "deferred", "--priority", "4");
	same("update", "$heir", "--set-metadata", "epic_order=one,two");
	same("show", "$heir", "--json");
	sameHeading("needy");
	sameHeading("plain");
	sameReads();
	same("close", "$needy", "--reason", "not yet");
	same("close", "$heir");
	same("close", "$loose", "--reason", "Landed: a, b");
	same("update", "$plain", "--status=closed");
	same("close", "$deep");
	same("update", "$plain", "--status=closed");
	same("list", "--json", "--limit", "0");
	same("show", "$heir", "--json");
	sameHeading("heir");
	same("update", "$heir", "-s", "open");
	sameReads();
});

void test("the stand-in bd refuses a Bead that is not there as bd does", () => {
	same("show", "nope", "--json");
	same("show", "nope");
	same("show", "$plain", "nope", "--json");
	same("comments", "nope", "--json");
	same("comments", "add", "nope", "words");
	same("label", "list", "nope", "--json");
	same("label", "add", "nope", "answered");
	same("label", "remove", "nope", "answered");
	same("update", "nope", "-s", "open");
	same("update", "$plain", "--parent", "nope");
	same("close", "nope");
	same("create", "--silent", "--title=An orphan", "--parent", "nope");
	same("create", "--silent");
});

void test("the stand-in bd reads a project from elsewhere as bd does", () => {
	const linked = [standIn, real].map((side) => {
		const worktree = join(side.dir, "linked");
		side.git(side.project, "worktree", "add", "-q", "--detach", worktree);

		return answer(side, worktree, ["list", "--all", "--json", "--limit", "0"]);
	});

	assert.deepEqual(linked[0], linked[1], "from a linked worktree");

	// bd sends a contributor's lists to a store of their own, where the project names one.
	const planning = join(real.dir, "planning");

	const plannings = [standIn, real].map(({ dir, bd, git }) => {
		const project = join(dir, "planning");
		git(dir, "init", "-q", project);
		// The first commit of its repo, and with the role named, as the tests of `factory live` begin a project.
		assert.equal(bd(project, "init", "--role", "maintainer", "--quiet").status, 0);

		return begun({ git, project });
	});

	assert.deepEqual(plannings[0], plannings[1], "a project begun with a role");
	assert.equal(real.bd(real.project, "config", "set", "routing.mode", "auto").status, 0);
	assert.equal(real.bd(real.project, "config", "set", "routing.contributor", planning).status, 0);

	const [standInAnswers, realAnswers] = [standIn, real].map((side) => {
		const caller = join(side.dir, "caller");
		side.git(side.dir, "init", "-q", caller);
		side.git(caller, "config", "beads.role", "contributor");

		return [["list", "--json"], ["ready", "--json"], ["export"], ["show", "$plain", "--json"]].map((call) => answer(side, caller, ["-C", side.project, ...call]));
	});

	assert.deepEqual(standInAnswers, realAnswers, "from another repo, with -C");
});

void test("the stand-in bd switches its usage metrics as bd does", () => {
	same("metrics");
	same("metrics", "off");
	same("metrics");
	same("metrics", "on");
	same("metrics");
});

void test("a child under an Epic deferred to a date is not ready on either bd, and is ready again once the date passes", () => {
	create("deferred_epic", "--type=epic", "--title=Deferred epic");
	create("deferred_child", "--title=Held child", "--parent", "$deferred_epic", "--no-inherit-labels");

	defer("2099-01-01");
	same("ready", "--exclude-type=spike,epic", "--json", "--limit", "0");

	defer("2020-01-01");
	same("ready", "--exclude-type=spike,epic", "--json", "--limit", "0");
});
