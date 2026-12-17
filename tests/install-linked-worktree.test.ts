/**
 * A linked worktree on the projects list (fac-uf8d.1): a Manager's start adds the
 * checkout it leads, so after `pm` runs in a person's own linked worktree the list
 * names that worktree beside its main checkout. The next install must not stop at
 * it: a linked worktree's `.git` is a file, not a folder, and its `.archon/.env`
 * is a link to the main checkout's file, so setting it up writes the shared
 * settings without overwriting the main checkout's Manager pane name through the
 * link. The seam is installation on a temporary Mac (see tests/fixtures/install-mac.ts):
 * git and bd are the real ones, the outside world is stand-ins at the edge, and the
 * test reads back whether install finished, the `.env` files it left, and the
 * Managers' trust list.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The JSON values a parsed trust list can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its keys. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The file naming every project on a temporary Mac. */
const projectsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "projects");

/** One project repo install can set up: git with a commit, a Beads folder, and a `.env`
 * holding its check command and its Manager's pane name. */
const makeProject = (mac: Mac, name: string, pane: string): string => {
	const repo = join(mac.home, "Developer", name);
	mkdirSync(join(repo, ".beads"), { recursive: true });
	mkdirSync(join(repo, ".archon"), { recursive: true });
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	execFileSync("git", ["-C", repo, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", repo, "config", "user.email", "factory-test@example.com"]);
	writeFileSync(join(repo, "README.md"), "the repo\n");
	execFileSync("git", ["-C", repo, "add", "README.md"]);
	execFileSync("git", ["-C", repo, "commit", "-q", "-m", "first"]);
	writeFileSync(join(repo, ".archon", ".env"), `FACTORY_CHECK=true\nFACTORY_PM_AGENT=${pane}\n`);

	return repo;
};

/** The values a project's `.env` holds, as install left them. */
const envValues = (repo: string): Map<string, string> =>
	new Map(
		readFileSync(join(repo, ".archon", ".env"), "utf8")
			.split("\n")
			.filter((line) => line.includes("="))
			.map((line) => {
				const at = line.indexOf("=");

				return [line.slice(0, at), line.slice(at + 1)];
			}),
	);

void test("install sets up every listed project when a linked worktree sits on the list between its main checkout and another project", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const main = makeProject(mac, "demo", "pm-demo");
		const other = makeProject(mac, "other", "pm-other");
		// The person's own linked worktree, as `pm` in it leaves things: its `.git` is
		// a file naming the main checkout's git folder, it holds a Beads folder, and
		// its `.archon/.env` links to the main checkout's file.
		const linked = join(mac.home, "Developer", "demo-build");
		execFileSync("git", ["-C", main, "worktree", "add", "-q", "--detach", linked]);
		mkdirSync(join(linked, ".beads"), { recursive: true });
		mkdirSync(join(linked, ".archon"), { recursive: true });
		symlinkSync(join(main, ".archon", ".env"), join(linked, ".archon", ".env"));
		writeFileSync(projectsFile(mac), `${main}\n${linked}\n${other}\n`);

		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(
			envValues(main).get("FACTORY_PM_AGENT"),
			"pm-demo",
			"the main checkout's `.env` still names its own Manager, not the linked worktree's",
		);
		assert.equal(
			envValues(other).get("FACTORY_PM_AGENT"),
			"pm-other",
			"the project listed after the linked worktree was still set up",
		);
		const trust = join(mac.home, ".local", "share", "factory", "pm-agent", "trust.json");
		assert.ok(existsSync(trust), "install left the Managers' trust list");
		const trusted: unknown = JSON.parse(readFileSync(trust, "utf8"));
		assert.ok(
			isRecord(trusted) && linked in trusted,
			"the linked checkout is trusted, so its Manager starts without pi's trust prompt",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
