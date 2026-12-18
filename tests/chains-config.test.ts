/**
 * Install ships no models (fac-as77.29.2): the repo holds no Chains file to copy to a Mac,
 * and the Scout's definition names the scout role in the Chains file each Mac owns. The
 * blank file a fresh Mac gets, and the setup walk that fills it, are proven at their own
 * seams (tests/profile.test.ts and tests/setup-finish.test.ts); nothing here loads the
 * pi-chains package. The /chains template is checked by its text (fac-as77.28.1): it
 * edits a project's Chains through pi-chains-config by default, this Mac's with
 * --holistic, and this Mac's in the GM, and it names the project exactly as
 * pi-chains' ownerRepoOfOrigin and its git-common-dir fallback do, case by case;
 * the wrapper link itself is proven in the install harness
 * (tests/install-packages.test.ts).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** The /chains prompt template's text, read fresh for the test that checks it. */
const chainsTemplate = (): string => readFileSync(join(root, "project-manager", "chains.md"), "utf8");

void test("the repo ships no Chains file: install ships no models for a fresh Mac to copy", () => {
	assert.equal(existsSync(join(root, "config", "chains.json")), false, "no config/chains.json ships in the repo");
});

void test("/chains edits the project's Chains through pi-chains-config set --project by default", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("pi-chains-config set --project"), "/chains saves through pi-chains-config set --project, so the change holds for the whole project");
	assert.ok(template.includes("pi-chains-config get --project"), "/chains reads the project's effective Chains through pi-chains-config get --project");
	assert.doesNotMatch(template, /PI_CHAINS_FILE|scoped|pane's own/i, "/chains names no pane file and no scoped edit: the per-pane copies are gone");
});

void test("/chains edits this Mac's Chains with --holistic and in the GM", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("--holistic"), "/chains passes --holistic through its $ARGUMENTS to the Mac-wide edit");
	assert.match(template, /pi-chains-config set(?!--project)/s, "/chains also saves this Mac's Chains through pi-chains-config set with no --project");
	assert.match(template, /GM[^.]*this Mac's|this Mac's[^.]*GM/s, "in the GM /chains edits this Mac's Chains, because the GM leads no project");
});

void test("/chains names owner/repo only from an https, ssh or scp-style origin with exactly two path parts", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("https, ssh or scp-style remote whose path has exactly two parts"), "as pi-chains' ownerRepoOfOrigin, only an https, ssh or scp-style remote of exactly two path parts names an owner/repo");
	assert.match(template, /for a `:\/\/` URL other than a `file:` URL, the URL's path/, "an https or ssh `://` origin names owner/repo from its URL path, as pi-chains reads url.pathname");
	assert.match(template, /scp-style remote with a colon/, "a scp-style origin is named in the template");
	assert.ok(template.includes("the part after the first colon"), "a scp-style `user@host:owner/repo` (or a bare `host:owner/repo`) names owner/repo from the part after the colon, as pi-chains reads it");
	assert.ok(template.includes("a plain `owner/repo` with no scheme and no colon is read the same way"), "a plain two-part origin with no scheme or colon names owner/repo, as pi-chains' last branch reads the whole string");
	assert.ok(template.includes("trailing `.git` is taken off the repo part only"), "a trailing .git comes off the repo part only, as pi-chains strips it");
	assert.doesNotMatch(template, /its host, its path prefix/, "the loose host-and-prefix trimming that invited cutting a longer path down to two parts is gone");
});

void test("/chains names no owner/repo for a local path, a file: URL, an unparseable URL, a wrong part count or no origin", () => {
	const template = chainsTemplate();

	assert.match(template, /A local path \(starting with `\/`, `\.` or `~`/, "a local-path origin (starting with /, . or ~) names no owner/repo, as pi-chains returns undefined for one, so a project factory new made on a local bare remote uses the fallback");
	assert.ok(template.includes("a `file:` URL, an unparseable `://` URL, a path with one part or with three or more parts, and no origin at all name no owner/repo"), "a file: URL, an unparseable URL, a one-part or three-or-more-part path, and no origin each name no owner/repo, as pi-chains' ownerRepoOfOrigin and findProjectChainsPath treat them");
	assert.ok(template.includes("never trim a longer path down to its first two parts"), "a three-or-more-part path is never trimmed to its first two parts, so a nested group cannot collide with a real owner/repo project's file");
});

void test("/chains falls back to the main checkout's folder from git-common-dir, never a worktree's own top folder", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("git rev-parse --path-format=absolute --git-common-dir"), "the fallback runs git rev-parse --path-format=absolute --git-common-dir, as pi-chains' findProjectChainsPath does");
	assert.ok(template.includes("when it ends in `/.git`, take the last part of its parent folder"), "when the common dir ends in /.git the name is the last part of its parent folder, the main checkout's folder");
	assert.ok(template.includes("never this worktree's own top folder"), "the fallback never uses a linked worktree's own top folder, whose name in an Epic Manager's worktree is the Epic id and would name a file no session reads");
	assert.ok(template.includes("the `<name>` is the main checkout's folder"), "the fallback names the main checkout's folder, so a Project Manager, Epic Managers and Runs find the same project file");
	assert.ok(template.includes("when that command gives nothing or its answer does not end in `/.git`, the `<name>` is the last part of `git rev-parse --show-toplevel`"), "only when the common dir gives nothing or does not end in /.git does the template fall back to the last part of --show-toplevel, as pi-chains does");
	assert.doesNotMatch(template, /name of the checkout's top folder \(`git rev-parse --show-toplevel`/, "the old fallback to the checkout's own top folder is gone");
});

void test("/chains opens without the old pane words", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("Edit the chains file with the Human."), "the opening line still opens the template as the model-roles prompt expects");
	assert.doesNotMatch(template, /beside the current pane/, "the opening line no longer says beside the current pane, a leftover of the old pane editor");
});

void test("/chains says a saved edit applies at the next request with no restart", () => {
	const template = chainsTemplate();

	assert.ok(template.includes("re-reads both Chains files before each request"), "step 7 says pi-chains re-reads both Chains files before each request, as the installed pi-chains does");
	assert.match(template, /no restart and no new session/, "a saved edit needs no restart and no new session to reach running panes");
	assert.doesNotMatch(template, /reads the chains file once when the extension loads|tell the person to run \/reload|applied after one \/reload/, "no step tells the person to run /reload or reads the file only at load");
});

void test("the Scout runs on the Scout Chain: its agent definition names the role, not a model", () => {
	const definition = readFileSync(join(root, "pi-agent", "agents", "scout.md"), "utf8");
	const model = /^model:\s*(\S+)\s*$/m.exec(definition)?.[1];
	assert.equal(model, "chain/scout", "the Scout's agent definition names the Scout Chain");
});
