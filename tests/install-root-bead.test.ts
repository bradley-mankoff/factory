/**
 * The root Bead of a project (fac-3s1x.1): one Epic in each project's own Beads standing
 * for the project itself, carrying its priority, due date, tags and whether it is active,
 * paused or retired, with every Epic of the project nested under it. The GM reads
 * these to order projects, and their descriptions to route an idea to the project that
 * owns what it shows or changes: a new root Bead starts with the three empty headings
 * of its ownership statement (Owns; Does not own; Reads from), which its Manager fills
 * in, and a description already there is left alone. Setting a project up for the
 * Factory (the install step for one project, which a full install runs for every listed project and factory new runs for a
 * new one) makes the root Bead when the project has none, and moves every open top-level
 * Epic under it keeping their ids. It is safe to run again, and never resets a root Bead
 * the person or the GM already set. The seam is the installed setup step and the
 * installed factory new, run on the stand-in Mac with scratch projects: git is
 * the real one, bd, herdr and GitHub are stand-ins at the system's edge. The test misses
 * what the real herdr does with the Manager, which a live run proves.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { putStandInBd } from "./fixtures/copy-template.ts";
import { installedMac, squashProfile, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";

// The bd this file calls itself is the stand-in too, as on each Mac it makes.
const bin = scratchDir("factory-root-bead-bin-");

putStandInBd(bin);

process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;

/** The label the root Bead carries, which names it as its project's root. */
const rootLabel = "project-root";

/** The commit identity the Profile names, as setup github writes it: GitHub's private address. */
const identity = "GIT_NAME='Test Newcomer'\nGIT_EMAIL=4242+test-newcomer@users.noreply.github.com\n";

/** The Factory root on the stand-in Mac, where install keeps its copies. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** A Mac with the Factory installed, keeping its work local, signed in to GitHub: a copy of
 * the one template home install built for this Profile, not a fresh install per test. */
const signedInMac = (): Mac => installedMac({ profile: squashProfile, profileExtra: identity, ghSignedIn: true });

/** One scratch project on the Mac: git, a commit identity, and its Beads. */
const scratchProject = (mac: Mac, name: string): string => {
	const repo = join(mac.home, "projects", name);
	mkdirSync(repo, { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.name", "Test Newcomer"]);
	execFileSync("git", ["-C", repo, "config", "user.email", "4242+test-newcomer@users.noreply.github.com"]);
	execFileSync("bd", ["init", "--non-interactive", "--quiet"], { cwd: repo });

	return repo;
};

/** The JSON values a parsed Bead can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed Bead, whose fields the test reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the test reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks a number before the test reads it as one. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** A guard that checks the labels before the test reads which ones a Bead carries. */
function isStringList(value: unknown): value is Array<string> {
	return Array.isArray(value) && value.every(isString);
}

/** Run `bd` in a project and read its JSON answer, which is always a list of Beads. */
const bdBeads = (repo: string, args: Array<string>): Array<JsonRecord> => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);
	const parsed: unknown = JSON.parse(result.stdout);
	assert.ok(Array.isArray(parsed) && parsed.every(isRecord), `bd ${args.join(" ")} answered a list of Beads`);

	return parsed;
};

/** Every Bead in a project, including closed ones. */
const allBeads = (repo: string): Array<JsonRecord> => bdBeads(repo, ["list", "--all", "--json", "-n", "0"]);

/** The project's root Beads: the Epics labelled as its root. */
const rootBeads = (repo: string): Array<JsonRecord> =>
	allBeads(repo).filter((bead) => isStringList(bead["labels"]) && bead["labels"].includes(rootLabel));

/** Make one Bead in a project from the extra `bd create` arguments, handing back its id. */
const makeBead = (repo: string, ...args: Array<string>): string => {
	const result = spawnSync("bd", ["create", "--silent", "--type=epic", ...args], {
		cwd: repo,
		encoding: "utf8",
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout.trim();
};

/** Make one open Epic in a project, handing back its id. */
const makeEpic = (repo: string, title: string): string => {
	const result = spawnSync("bd", ["create", "--silent", "--type=epic", `--title=${title}`], {
		cwd: repo,
		encoding: "utf8",
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);

	assert.match(result.stdout.trim(), /^[a-z]+-[a-z0-9]+$/, "bd hands back the new Epic's id");

	return result.stdout.trim();
};

/** Run `bd` in a project for its side effect, failing the test when bd exits non-zero. */
const runBd = (repo: string, args: Array<string>): void => {
	const result = spawnSync("bd", args, { cwd: repo, encoding: "utf8" });
	assert.equal(result.status, 0, `bd ${args.join(" ")}: ${result.stderr || result.stdout}`);
};

/** herdr, as far as `factory new` can tell: it logs each call, answers a workspace create with a pane, and on `pane run` touches
 * HERDR_STATUS_FILE, as a started Manager's session taking its Notices would. */
const herdrStub = (mac: Mac) => {
	const dir = join(mac.home, "herdr-stub");
	const log = join(mac.home, "herdr.log");
	stub(
		join(dir, "herdr"),
		`printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"workspace create")
		printf '{"result":{"root_pane":{"pane_id":"w1-1"}}}\\n'
		;;
	"pane run")
		if [ -n "$HERDR_STATUS_FILE" ]; then mkdir -p "$(dirname "$HERDR_STATUS_FILE")"; touch "$HERDR_STATUS_FILE"; fi
		;;
esac
exit 0`,
	);

	return { dir, log };
};

/** Run the installed `factory new` with the herdr stand-in first on PATH. */
const factoryNew = (mac: Mac, name: string) => {
	const herdr = herdrStub(mac);

	return spawnSync(join(factoryRoot(mac), "bin", "factory"), ["new", name], {
		cwd: mac.home,
		encoding: "utf8",
		env: {
			...mac.env,
			PATH: `${herdr.dir}:${mac.env.PATH}`,
			HERDR_LOG: herdr.log,
			HERDR_STATUS_FILE: join(factoryRoot(mac), "notices", `pm-${name}.status`),
		},
	});
};

/** Run the installed setup step for one project, the way a full install runs it per project. */
const setupProject = (mac: Mac, repo: string, checkCommand = "true") =>
	spawnSync(join(factoryRoot(mac), "scripts", "install.sh"), [repo, checkCommand], {
		cwd: mac.home,
		encoding: "utf8",
		env: mac.env,
	});

/** A stable snapshot of a project's Beads: each Bead's id, title, type, status, priority,
 * due date, labels and parent, sorted by id, so two snapshots read equal when setup changed
 * no Bead. */
const beadSnapshot = (repo: string): string => {
	const beads = allBeads(repo).map((bead) =>
		JSON.stringify({
			id: bead["id"],
			title: bead["title"],
			type: bead["issue_type"],
			status: bead["status"],
			priority: bead["priority"],
			due: bead["due_at"] ?? null,
			labels: bead["labels"] ?? [],
			parent: bead["parent"] ?? null,
		}),
	);

	beads.sort();

	return beads.join("\n");
};

void test("setting up a scratch project with open top-level Epics gives it one root Bead and moves the Epics under it with their ids unchanged", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const first = makeEpic(repo, "First Epic");
		const second = makeEpic(repo, "Second Epic");

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "the project holds exactly one root Bead");
		assert.equal(roots[0]["title"], "demo", "the root Bead is titled with the project's name");
		assert.equal(roots[0]["issue_type"], "epic", "the root Bead is an Epic");

		const byId = new Map(allBeads(repo).map((bead) => [bead["id"], bead]));
		assert.equal(byId.get(first)?.["parent"], roots[0]["id"], "the first Epic moved under the root");
		assert.equal(byId.get(second)?.["parent"], roots[0]["id"], "the second Epic moved under the root");
		assert.ok(byId.has(first) && byId.has(second), "both Epics kept their ids");
	});
});

void test("a new project's root Bead starts with the three empty ownership statement headings, not the old boilerplate sentence", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "the project holds exactly one root Bead");
		assert.equal(
			roots[0]["description"],
			"Owns:\n\nDoes not own:\n\nReads from:",
			"the new root Bead carries the three empty statement headings, in order",
		);
	});
});

void test("setting up a project whose root Bead already has a description leaves that description unchanged", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const root = makeBead(repo, "--title=demo", `--labels=${rootLabel}`, "-d", "Owns: the demo thing.");
		const descriptionBeforeSetup = bdBeads(repo, ["show", root, "--json"])[0]?.["description"];

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "setup makes no second root Bead");
		assert.equal(roots[0]["id"], root, "the root Bead is the one the project already held");
		assert.equal(roots[0]["description"], descriptionBeforeSetup, "its existing description is left unchanged");
	});
});

void test("factory new gives a new project its root Bead", () => {
	onMac(signedInMac(), (mac) => {
		const result = factoryNew(mac, "demo-project");
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const repo = join(mac.home, "Projects", "demo-project");
		assert.ok(existsSync(join(repo, ".beads")), "the new project has a Beads database");
		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "the new project holds exactly one root Bead");
		assert.equal(roots[0]["title"], "demo-project", "the root Bead is titled with the new project's name");
		assert.equal(roots[0]["issue_type"], "epic", "the root Bead is an Epic");
	});
});

void test("a project whose Beads already hold a root Bead keeps it as it is", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const root = makeBead(repo, "--title=Roadmap", "--labels=project-root,roadmap", "--priority=0", "--due=2026-12-31");

		runBd(repo, ["update", root, "--status=deferred"]);

		const orphan = makeEpic(repo, "Later Epic");

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "setup makes no second root Bead");
		assert.equal(roots[0]["id"], root, "the root Bead is the one the project already held");
		assert.ok(isString(roots[0]["title"]), "its title reads back as text");
		assert.equal(roots[0]["title"], "Roadmap", "its title is not reset to the project's name");
		assert.ok(isNumber(roots[0]["priority"]), "its priority reads back as a number");
		assert.equal(roots[0]["priority"], 0, "its priority is not reset");
		assert.match(String(roots[0]["due_at"] ?? ""), /2026-12-31/, "its due date is not reset");
		const labels = roots[0]["labels"];
		assert.ok(isStringList(labels), "its labels read back as a list");
		assert.deepEqual([...labels].sort(), ["project-root", "roadmap"], "its labels are not reset");
		assert.equal(roots[0]["status"], "deferred", "its status is not reset");

		const after = allBeads(repo);
		assert.equal(
			after.find((bead) => bead["id"] === orphan)?.["parent"],
			root,
			"an open top-level Epic still nests under the kept root",
		);
	});
});

void test("setting up a project whose only project-root-labelled Epic is a child gives it a root Bead with no parent", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const parentEpic = makeEpic(repo, "Parent Epic");
		// A child carrying the root's label is not the root: the root Bead is the
		// project-root Epic with no parent (fac-mre8.31). Made under the parent with
		// the label set the way an inherited one reads.
		const child = makeBead(repo, `--parent=${parentEpic}`, "--title=Child Epic", `--labels=${rootLabel}`);

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const byId = new Map(allBeads(repo).map((bead) => [bead["id"], bead]));
		const roots = rootBeads(repo).filter((bead) => bead["parent"] === null || bead["parent"] === undefined);
		assert.equal(roots.length, 1, "the project holds exactly one root Bead with no parent");
		assert.notEqual(roots[0]["id"], child, "the labelled child is not taken for the root Bead");
		assert.equal(byId.get(child)?.["parent"], parentEpic, "the labelled child stays under its parent Epic");
		assert.equal(byId.get(parentEpic)?.["parent"], roots[0]["id"], "the top-level Epic nests under the new root Bead");
	});
});

void test("setting up leaves a second project-root-labelled top-level Epic top-level", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const first = makeEpic(repo, "First Root Epic");
		runBd(repo, ["update", first, `--add-label=${rootLabel}`]);
		const second = makeEpic(repo, "Second Root Epic");
		runBd(repo, ["update", second, `--add-label=${rootLabel}`]);
		const plain = makeEpic(repo, "Plain Epic");

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// A root the person or the GM already set is never changed (fac-mre8.31): setup
		// nests plain top-level Epics under the root it keeps, and moves no labelled
		// top-level Epic, so a second labelled Epic stays where it was.
		const byId = new Map(allBeads(repo).map((bead) => [bead["id"], bead]));
		assert.equal(rootBeads(repo).length, 2, "setup makes no third root Bead");
		assert.equal(byId.get(second)?.["parent"] ?? null, null, "the second labelled Epic stays top-level");
		assert.equal(byId.get(plain)?.["parent"], first, "a plain top-level Epic still nests under the kept root");
	});
});

void test("setting up leaves a closed top-level Epic top-level", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		const open = makeEpic(repo, "Open Epic");
		const closed = makeEpic(repo, "Closed Epic");
		runBd(repo, ["close", closed]);

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const roots = rootBeads(repo);
		assert.equal(roots.length, 1, "the project holds exactly one root Bead");
		const byId = new Map(allBeads(repo).map((bead) => [bead["id"], bead]));
		assert.equal(byId.get(open)?.["parent"], roots[0]["id"], "the open Epic moves under the root");
		assert.ok(byId.has(closed), "the closed Epic keeps its id");
		const closedAgain = bdBeads(repo, ["show", closed, "--json"])[0];
		assert.equal(closedAgain["parent"] ?? null, null, "the closed Epic stays top-level");
	});
});

void test("setting the same project up a second time changes no Bead", () => {
	onMac(signedInMac(), (mac) => {
		const repo = scratchProject(mac, "demo");
		makeEpic(repo, "First Epic");
		makeEpic(repo, "Second Epic");
		assert.equal(setupProject(mac, repo).status, 0);
		const before = beadSnapshot(repo);

		const result = setupProject(mac, repo);
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(beadSnapshot(repo), before, "no Bead changed on the second setup");
		assert.equal(rootBeads(repo).length, 1, "the second setup makes no second root Bead");
	});
});
