/**
 * The page that tells a newcomer what the Factory runs, contacts and records before
 * saying yes (fac-as77.218.3, fac-as77.218.4): one Markdown file at the repo root, named by the
 * installer, the README and the setup guide. The seam is installation, as for the
 * other install tests: scripts/install.sh runs on a stand-in Mac with every part
 * on, and the test reads the login jobs it leaves behind, the ports install pins
 * and the assistant door's job label, and holds each one against the page. It
 * checks that what exists is named, never how the page words it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, pinnedValue, profileValue, profileWithParts, repoRoot } from "./fixtures/install-mac.ts";

/** The disclosure page at the repo root. */
const pagePath = join(repoRoot, "PRIVACY.md");

/** The page's words, once read. */
const page = (): string => {
	assert.ok(existsSync(pagePath), "PRIVACY.md stands at the repo root");

	return readFileSync(pagePath, "utf8");
};

/** One pin from the assistant door's control module, read where it pins it. */
const doorPin = (name: string): string => {
	const line = readFileSync(join(repoRoot, "bin", "factory_core", "door", "control.py"), "utf8")
		.split("\n")
		.find((each) => each.startsWith(`${name} = `));

	assert.ok(line, `the door module pins ${name}`);

	return line.slice(name.length + 4).replaceAll(/^"|"$/g, "");
};

void test("every login job install leaves with every part on is named on the page, with the assistant door's job and each pinned port", () => {
	const mac = installedMac({
		profile: profileWithParts("commands login-jobs archon-web hub usage-app usage-page memory-app memory-page"),
		profileExtra: "DEMOS_SERVE=tailscale\n",
	});

	try {
		const text = page();
		const agentsDir = join(mac.home, "Library", "LaunchAgents");

		const labels = readdirSync(agentsDir)
			.filter((each) => each.startsWith("factory.") && each.endsWith(".plist"))
			.map((each) => each.slice(0, -".plist".length))
			.sort();

		assert.ok(labels.length > 0, "install left login jobs on the stand-in Mac");

		for (const label of labels) {
			assert.ok(text.includes(label), `the page names the login job ${label}`);
		}

		assert.ok(text.includes(doorPin("LABEL")), "the page names the assistant door's login job");

		const pinNames = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8")
			.split("\n")
			.filter((line) => /^[a-z_]+_port=/.test(line))
			.map((line) => line.split("=")[0]);

		assert.ok(pinNames.length > 0, "install.sh pins at least one port at its top");

		for (const name of pinNames) {
			assert.ok(text.includes(pinnedValue(name)), `the page names the pinned port ${name} carries`);
		}

		assert.ok(text.includes(profileValue(mac.home, mac.profile, "BOARD_PORT")), "the page names the Beads board's port");

		for (const name of ["PUBLIC_PORT", "DEFAULT_LOCAL_PORT"]) {
			assert.ok(text.includes(doorPin(name)), `the page names the assistant door's port ${name} carries`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Every Markdown link in `file` that leads to the page, as written. */
const pageLinksIn = (file: string): Array<string> =>
	[...readFileSync(join(repoRoot, file), "utf8").matchAll(/\]\(([^)]*PRIVACY\.md[^)]*)\)/g)].map((match) => match[1]);

/** The page between two headings, the first heading included. */
const section = (text: string, from: string, to: string): string => {
	const start = text.indexOf(from);
	assert.ok(start >= 0, `the page has the part starting ${from}`);
	const end = text.indexOf(to, start);
	assert.ok(end > start, `the page has the part starting ${to}`);

	return text.slice(start, end);
};

void test("the page names the Factory's public GitHub repo in what leaves this Mac", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");
	assert.ok(leaves.includes("github.com/bradley-mankoff/factory"), "what leaves this Mac names the Factory's public GitHub repo");
});

void test("the page names ~/.claude/projects in what is recorded and in what install changes outside the Factory's folders, with Claude Code's directory documentation linked", () => {
	const text = page();
	const recorded = section(text, "## What is recorded, and where", "### Whether you are at the Mac");
	assert.ok(recorded.includes("~/.claude/projects"), "what is recorded names ~/.claude/projects");
	assert.ok(recorded.includes("https://code.claude.com/docs/en/claude-directory"), "Claude Code's directory documentation is linked");
	const outside = section(text, "## What install changes outside the Factory's own folders", "## Turning things off");
	assert.ok(outside.includes("~/.claude/projects"), "what install changes outside the Factory's folders names ~/.claude/projects");
});

void test("the page links GitHub's telemetry page in the GitHub tool's usage-count entry", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");
	const entry = leaves.slice(leaves.indexOf("*The GitHub tool* \u2014 switched off"), leaves.indexOf("*Archon* \u2014 off"));
	assert.ok(entry.includes("https://docs.github.com/en/github-cli/github-cli/github-cli-telemetry"), "the entry links GitHub's telemetry page");
});

void test("the page names the variable the pinned Claude bridge sets in Claude Code's usage-count entry", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");
	const entry = leaves.slice(leaves.indexOf("*Claude Code* \u2014"), leaves.indexOf("- **Only when you ask"));
	assert.ok(entry.includes("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1"), "the entry names the variable the pinned bridge sets");
});

void test("the page names the code-review-graph and demo picture packages in its downloads entry", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");
	const entry = leaves.slice(leaves.indexOf("- **Installing and updating, the downloads themselves.**"), leaves.indexOf("- **Update checks"));
	assert.match(entry, /code-review-graph/, "the downloads entry names code-review-graph");
	assert.match(entry, /playwright-core/, "the downloads entry names the playwright-core package");
	assert.match(entry, /@xterm\/xterm/, "the downloads entry names the xterm package");
	assert.match(entry, /@xterm\/addon-unicode11/, "the downloads entry names the xterm Unicode add-on package");
});

void test("the page names where council files and soft-delete copies are kept in what is recorded", () => {
	const recorded = section(page(), "## What is recorded, and where", "### Whether you are at the Mac");
	assert.ok(recorded.includes("~/.local/state/factory/gm/councils/"), "what is recorded names where council files are kept");
	assert.ok(recorded.includes("~/.local/share/soft-delete/"), "what is recorded names where soft-delete copies are kept");
});

void test("every shipped or offered add-on is named on the page by its package name", () => {
	const names = execFileSync(
		"python3",
		[
			"-c",
			String.raw`import sys; sys.path.insert(0, sys.argv[1]); from factory_core.addons import VETTED, merged_entries; print("\n".join([each.full_name for each in merged_entries([])] + list(VETTED)))`,
			join(repoRoot, "bin"),
		],
		{ cwd: repoRoot, encoding: "utf8" },
	)
		.split("\n")
		.filter((each) => each.length > 0);

	assert.ok(names.length > 0, "the one add-on list names shipped and offered add-ons");

	const text = page();

	for (const name of names) {
		assert.ok(text.includes(name), `the page names the add-on ${name}`);
	}
});

void test("the page names agy's conversation folders and the assistant door's kept messages in what is recorded and outside the Factory's folders", () => {
	const text = page();
	const recorded = section(text, "## What is recorded, and where", "### Whether you are at the Mac");
	const outside = section(text, "## What install changes outside the Factory's own folders", "## Turning things off");

	for (const folder of ["~/.gemini/antigravity-cli/brain/", "~/.gemini/antigravity-cli/conversations/", "~/.gemini/antigravity-cli/conversation_summaries.db"]) {
		assert.ok(recorded.includes(folder), `what is recorded names ${folder}`);
		assert.ok(outside.includes(folder), `what install changes outside the Factory's folders names ${folder}`);
	}

	assert.ok(outside.includes("~/.gemini/antigravity-cli/settings.json"), "what install changes outside the Factory's folders names where the Gemini bridge writes its queuedMessages setting");

	assert.ok(recorded.includes("~/.local/share/factory/assistant-messages.jsonl"), "what is recorded names where assistant-door messages are kept");
});

void test("the short answer at the top names OpenCode Go", () => {
	const shortest = section(page(), "## The shortest true answer", "## What starts at login");
	assert.ok(shortest.includes("OpenCode Go"), "the short answer names OpenCode Go");
});

void test("the short answer at the top names Meta", () => {
	const shortest = section(page(), "## The shortest true answer", "## What starts at login");
	assert.ok(shortest.includes("Meta"), "the short answer names Meta");
});

void test("what leaves this Mac names @pipod/pi-muse-subscription", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");
	assert.ok(leaves.includes("@pipod/pi-muse-subscription"), "what leaves this Mac names @pipod/pi-muse-subscription");
});

void test("what is recorded names ~/.local/share/factory/pm-agent/bd-capture-waiting/", () => {
	const recorded = section(page(), "## What is recorded, and where", "### Whether you are at the Mac");
	assert.ok(recorded.includes("~/.local/share/factory/pm-agent/bd-capture-waiting/"), "what is recorded names ~/.local/share/factory/pm-agent/bd-capture-waiting/");
});

void test("what leaves this Mac names git ls-remote, sharkdp/fd and BurntSushi/ripgrep", () => {
	const leaves = section(page(), "## What leaves this Mac, and when", "## What is recorded, and where");

	for (const name of ["git ls-remote", "sharkdp/fd", "BurntSushi/ripgrep"]) {
		assert.ok(leaves.includes(name), `what leaves this Mac names ${name}`);
	}
});

void test("what is recorded names bd-capture.log", () => {
	const recorded = section(page(), "## What is recorded, and where", "### Whether you are at the Mac");
	assert.ok(recorded.includes("bd-capture.log"), "what is recorded names bd-capture.log");
});

void test("~/.gemini/antigravity-cli/settings.json stands in a bullet that names no other path in what install changes outside the Factory's folders", () => {
	const outside = section(page(), "## What install changes outside the Factory's own folders", "## Turning things off");
	const bullets = outside.split("\n").filter((line) => line.startsWith("- "));
	const matching = bullets.filter((line) => line.includes("~/.gemini/antigravity-cli/settings.json"));

	assert.ok(matching.length > 0, "what install changes outside the Factory's folders names ~/.gemini/antigravity-cli/settings.json");

	for (const bullet of matching) {
		assert.strictEqual(bullet.split("~/").length - 1, 1, "the bullet naming ~/.gemini/antigravity-cli/settings.json names no other path");
	}
});

void test("the README's install part and the setup guide's add-ons step link to the page, and the file it leads to exists", () => {
	page();

	for (const file of ["README.md", "SETUP.md"]) {
		const links = pageLinksIn(file);
		assert.ok(links.length >= 1, `${file} links to the page`);

		for (const link of links) {
			const local = link.startsWith("http") ? pagePath : join(repoRoot, dirname(file), link);

			assert.ok(existsSync(local), `${file}'s link ${link} leads to a file that exists`);
		}
	}

	const setup = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(setup.indexOf("PRIVACY.md") > setup.indexOf("## 5. Add-ons"), "the setup guide's link stands in its add-ons step");
	assert.ok(setup.indexOf("PRIVACY.md") < setup.indexOf("## 6. The phone"), "the setup guide's link stands in its add-ons step, before the phone step");

	const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
	assert.ok(readme.indexOf("PRIVACY.md") > readme.indexOf("## Install"), "the README's link stands in its install part");
	assert.ok(readme.indexOf("PRIVACY.md") < readme.indexOf("## Set up a project"), "the README's link stands in its install part, before setting up a project");
});
