/**
 * The Profile is one Mac's settings file (GLOSSARY.md, `Profile`; fac-qpv.6.3, fac-qpv.6.7).
 * The seam is installation: scripts/install.sh runs with a temporary HOME and stand-ins at
 * the system's edges (OpenClaw, Archon, herdr, tailscale, launchd, pi and npm), and the test
 * reads back the files install leaves on that Mac and the log each stand-in wrote. Nothing
 * here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promised } from "./fixtures/factory-home.ts";
import { installedMac, logOf, makeMac, pinnedValue, profileValue, repoRoot as root, shippedProfile, squashProfile, stub, unpackedCopy } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/**
 * The commit identity the tests expect a Run to use: a name and GitHub's private address,
 * the only address a public repo may carry, because the Human's work email must never reach
 * one (fac-woi).
 */
const gitName = "Bradley Mankoff";
const gitEmail = "52721920+bradley-mankoff@users.noreply.github.com";
const runIdentity = `${gitName} <${gitEmail}>`;

/**
 * A project repo on this Mac, ready for install: git and Beads as `bd init` leaves them, a
 * .env holding the check command, and an entry in the one list of projects.
 */
const projectRepo = (mac: Mac): string => {
	const repo = join(mac.home, "repo");
	mkdirSync(join(repo, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", repo]);
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_CHECK=true\n");
	writeFileSync(join(mac.home, ".config", "factory", "projects"), `${repo}\n`);

	return repo;
};

/** The demo folder install makes, ~/.local/share/factory/demos. */
const demosFolder = (mac: Mac): string => join(mac.home, ".local", "share", "factory", "demos");

/** A Profile left from before the claws retired, on the default paths, with the outside
 * add-ons named so its install keeps the command links and login jobs. Install reads none
 * of the retired keys, so it installs as the neutral example does (fac-38p.2). */
const legacyClawProfile = [
	"OUTER_LAYER=factoryclaw",
	"CONNECTORS=factoryclaw",
	"LANDING=pull-request",
	"PM_MODEL=chain/pm",
	"BOARD_PORT=3917",
	"CHAINS=$HOME/.config/factory/chains.json",
	"ARCHON_HOME=$HOME/.local/share/factory/archon",
	"LIBRARY=$HOME/.local/share/factory/archon/workflows",
	"FACTORYCLAW_MODEL=opencode-go/muse-spark-1.3-contributor",
	"FACTORYCLAW_THINKING=high",
	'PARTS="commands login-jobs"',
].join("\n") + "\n";

/** What a person chose for his own Mac: where the Chains file and the Workflow library are, and the demo folder on the tailnet. */
const chosenProfile = `${squashProfile.replace("CHAINS=$HOME/.config/factory/chains.json", "CHAINS=$HOME/my-chains/chains.json")}LIBRARY=$HOME/factory-local/library\nDEMOS_SERVE=tailscale\n`;

const chosenMac = (): Mac => installedMac({ profile: chosenProfile });

/** A value the project's own repo holds in its local git config. */
const gitConfig = (repo: string, key: string): string =>
	execFileSync("git", ["-C", repo, "config", "--local", key], { encoding: "utf8" }).trim();

/** One value install wrote into the project's .env, or undefined when the key is absent. */
const envValue = (repo: string, key: string): string | undefined =>
	readFileSync(join(repo, ".archon", ".env"), "utf8")
		.split("\n")
		.find((line) => line.startsWith(`${key}=`))
		?.slice(key.length + 1);

void test("install copies the one example Profile when none exists", () => {
	const mac = installedMac();

	try {
		// This stand-in Mac starts with the bridge in its Run pi folder, as a Mac an earlier
		// install reached does, so it counts as having chosen Claude: install ships the example
		// Profile and records CLAUDE=yes in it, changing no other line (fac-as77.19.1).
		assert.equal(
			readFileSync(mac.profile, "utf8"),
			shippedProfile().replace(/^CLAUDE=no$/m, "CLAUDE=yes"),
			"install ships the example Profile, recording the Claude choice this Mac already held",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install still runs when the Profile returns ARCHON_HOME, LIBRARY and CHAINS to their defaults", () => {
	const mac = installedMac();

	try {
		for (const key of ["ARCHON_HOME", "LIBRARY", "CHAINS"]) {
			const reset = spawnSync(join(root, "bin", "factory"), ["settings", key, "--default"], { encoding: "utf8", env: mac.env });

			assert.equal(reset.status, 0, reset.stderr || reset.stdout);
			assert.doesNotMatch(readFileSync(mac.profile, "utf8"), new RegExp(`^${key}=`, "m"), `${key}: returning it to its default removes its line`);
		}

		const second = mac.install();

		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.ok(existsSync(join(mac.home, ".config", "factory", "chains.json")), "install keeps the Chains file at the default path");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "archon", "workflows", "factory")), "install keeps the Workflow library at the default path");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Every file and link under a stand-in Mac's home, sorted, with the home written ~ and an
 * installed version folder's content name written V, compiled Python and the insides of git
 * folders left out. */
const homeListing = (home: string): Array<string> => {
	const out: Array<string> = [];

	const visit = (prefix: string): void => {
		for (const name of readdirSync(join(home, prefix)).sort()) {
			if (name === "__pycache__" || name === "library.git") {
				continue;
			}

			const rel = prefix ? `${prefix}/${name}` : name;
			const abs = join(home, rel);
			const link = lstatSync(abs).isSymbolicLink();

			out.push(link ? `${rel} -> ${readlinkSync(abs)}` : rel);

			if (!link && lstatSync(abs).isDirectory() && name !== ".git") {
				visit(rel);
			}
		}
	};

	visit("");

	return out.map((each) => each.split(home).join("~").split(dirname(home)).join("~").replaceAll(/versions\/[0-9a-f]{12}(?=\/|$| ->)/g, "versions/V").replaceAll(/in-use -> [0-9a-f]{12}/g, "in-use -> V")).sort();
};

/** This repo's files and links as a release copy of it holds them: the tree install syncs,
 * minus the folders a release never ships. */
const repoListing = (): Array<string> => {
	const skipped = new Set(["__pycache__", ".git", ".beads", ".archon", "node_modules", ".code-review-graph"]);
	const out: Array<string> = [];

	const visit = (prefix: string): void => {
		for (const name of readdirSync(join(root, prefix)).sort()) {
			if (skipped.has(name)) {
				continue;
			}

			const rel = prefix ? `${prefix}/${name}` : name;
			const abs = join(root, rel);
			const link = lstatSync(abs).isSymbolicLink();

			out.push(link ? `${rel} -> ${readlinkSync(abs)}` : rel);

			if (!link && lstatSync(abs).isDirectory()) {
				visit(rel);
			}
		}
	};

	visit("");

	return out;
};

/** What a neutral install from no Profile leaves outside the trees it copies from this repo
 * and besides the settings record: the listing a Mac had here before install read its
 * settings through the list. */
const neutralInstallRest = `
.agents
.agents/skills
.config
.config/factory
.config/factory/chains.json
.config/factory/profile
.config/factory/profile.lock
.config/factory/projects
.launchctl-loaded
.local
.local/share
.local/share/factory
.local/share/factory/GLOSSARY.md -> versions/in-use/GLOSSARY.md
.local/share/factory/archon
.local/share/factory/archon/bin
.local/share/factory/archon/bin/archon
.local/share/factory/archon/config.yaml
.local/share/factory/archon/plugins
.local/share/factory/archon/plugins/installed
.local/share/factory/archon/plugins/installed/coleam00
.local/share/factory/archon/plugins/installed/coleam00/Archon
.local/share/factory/archon/plugins/installed/coleam00/Archon/plugins
.local/share/factory/archon/plugins/installed/coleam00/Archon/plugins/provider-pi
.local/share/factory/archon/plugins/installed/coleam00/Archon/plugins/provider-pi/receipt.json
.local/share/factory/archon/update-check.json
.local/share/factory/archon/workflows
.local/share/factory/archon/workflows/.git
.local/share/factory/archon/workflows/other
.local/share/factory/archon/workflows/other/mine
.local/share/factory/archon/workflows/other/mine/mine.yaml
.local/share/factory/bin -> versions/in-use/bin
.local/share/factory/commands
.local/share/factory/commands/archon
.local/share/factory/commands/pi
.local/share/factory/demo
.local/share/factory/demo/node_modules
.local/share/factory/demo/node_modules/.bin
.local/share/factory/demo/node_modules/.bin/pi
.local/share/factory/demo/node_modules/@earendil-works
.local/share/factory/demo/node_modules/@earendil-works/pi-coding-agent
.local/share/factory/demo/node_modules/@earendil-works/pi-coding-agent/examples
.local/share/factory/demo/node_modules/@earendil-works/pi-coding-agent/examples/extensions
.local/share/factory/demo/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent
.local/share/factory/demo/node_modules/playwright-core
.local/share/factory/demos
.local/share/factory/managers-stamp
.local/share/factory/pi
.local/share/factory/pi-agent
.local/share/factory/pi-agent/agents
.local/share/factory/pi-agent/agents/scout.md
.local/share/factory/pi-agent/agents/spec-checker.md
.local/share/factory/pi-agent/chains.json -> ~/.config/factory/chains.json
.local/share/factory/pi-agent/claude-bridge.json
.local/share/factory/pi-agent/extensions
.local/share/factory/pi-agent/extensions/end-leftovers.ts -> ~/.local/share/factory/project-manager/end-leftovers.ts
.local/share/factory/pi-agent/extensions/flow-check-heartbeat.ts -> ~/.local/share/factory/project-manager/flow-check-heartbeat.ts
.local/share/factory/pi-agent/extensions/record.ts -> ~/.local/share/factory/project-manager/record.ts
.local/share/factory/pi-agent/extensions/tool-less-ember.ts -> ~/.local/share/factory/project-manager/tool-less-ember.ts
.local/share/factory/pi-agent/git -> ../run-packages/in-use/git
.local/share/factory/pi-agent/npm -> ../run-packages/in-use/npm
.local/share/factory/pi-agent/settings.json
.local/share/factory/pi-agent/trust.json
.local/share/factory/pi/node_modules
.local/share/factory/pi/node_modules/.bin
.local/share/factory/pi/node_modules/.bin/pi -> ~/pi-factory
.local/share/factory/pi/node_modules/@earendil-works
.local/share/factory/pi/node_modules/@earendil-works/pi-coding-agent
.local/share/factory/pi/node_modules/@earendil-works/pi-coding-agent/examples
.local/share/factory/pi/node_modules/@earendil-works/pi-coding-agent/examples/extensions
.local/share/factory/pi/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent
.local/share/factory/pm-agent
.local/share/factory/pm-agent/agents
.local/share/factory/pm-agent/agents/scout.md
.local/share/factory/pm-agent/agents/spec-checker.md
.local/share/factory/pm-agent/chains
.local/share/factory/pm-agent/chains.json -> ~/.config/factory/chains.json
.local/share/factory/pm-agent/claude-bridge.json
.local/share/factory/pm-agent/extensions
.local/share/factory/pm-agent/extensions/ask-reminder.ts -> ~/.local/share/factory/project-manager/ask-reminder.ts
.local/share/factory/pm-agent/extensions/blocked-mark.ts -> ~/.local/share/factory/project-manager/blocked-mark.ts
.local/share/factory/pm-agent/extensions/factory-manager.ts -> ~/.local/share/factory/project-manager/factory-manager.ts
.local/share/factory/pm-agent/extensions/herdr-agent-state.ts
.local/share/factory/pm-agent/extensions/model-roles.ts -> ~/.local/share/factory/project-manager/model-roles.ts
.local/share/factory/pm-agent/extensions/notices.ts -> ~/.local/share/factory/project-manager/notices.ts
.local/share/factory/pm-agent/extensions/out-of-work.ts -> ~/.local/share/factory/project-manager/out-of-work.ts
.local/share/factory/pm-agent/extensions/record.ts -> ~/.local/share/factory/project-manager/record.ts
.local/share/factory/pm-agent/extensions/scout-lookups.ts -> ~/.local/share/factory/project-manager/scout-lookups.ts
.local/share/factory/pm-agent/extensions/status-check.md -> ~/.local/share/factory/project-manager/status-check.md
.local/share/factory/pm-agent/extensions/status-check.ts -> ~/.local/share/factory/project-manager/status-check.ts
.local/share/factory/pm-agent/extensions/subagent -> ~/.local/share/factory/pi/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent
.local/share/factory/pm-agent/extensions/tool-less-ember.ts -> ~/.local/share/factory/project-manager/tool-less-ember.ts
.local/share/factory/pm-agent/git
.local/share/factory/pm-agent/git/github.com
.local/share/factory/pm-agent/git/github.com/bradley-mankoff
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-bash-timeout
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-beads
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-chains
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-claude-bridge
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-claude-bridge/node_modules
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-claude-bridge/node_modules/@anthropic-ai
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-claude-bridge/node_modules/@anthropic-ai/claude-agent-sdk
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-claude-bridge/node_modules/@anthropic-ai/claude-agent-sdk/package.json
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-flows
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-links
.local/share/factory/pm-agent/git/github.com/bradley-mankoff/pi-tool-result-cap
.local/share/factory/pm-agent/npm
.local/share/factory/pm-agent/npm/node_modules
.local/share/factory/pm-agent/npm/node_modules/pi-web-access
.local/share/factory/pm-agent/prompts
.local/share/factory/pm-agent/prompts/chains.md -> ~/.local/share/factory/project-manager/chains.md
.local/share/factory/pm-agent/prompts/worktree-check.md -> ~/.local/share/factory/project-manager/worktree-check.md
.local/share/factory/pm-agent/settings.json
.local/share/factory/pm-agent/skills
.local/share/factory/pm-agent/skills/archon-cli
.local/share/factory/pm-agent/skills/archon-cli/SKILL.md
.local/share/factory/pm-agent/skills/archon-cli/operate
.local/share/factory/pm-agent/skills/archon-cli/operate/managing-runs.md
.local/share/factory/pm-agent/skills/codebase-design -> ~/.local/share/factory/skills/codebase-design
.local/share/factory/pm-agent/skills/gm-council -> ~/.local/share/factory/skills/gm-council
.local/share/factory/pm-agent/skills/grilling -> ~/.local/share/factory/skills/grilling
.local/share/factory/pm-agent/skills/record-demo -> ~/.local/share/factory/skills/record-demo
.local/share/factory/pm-agent/skills/report-factory-fault -> ~/.local/share/factory/skills/report-factory-fault
.local/share/factory/pm-agent/skills/setup -> ~/.local/share/factory/skills/setup
.local/share/factory/pm-agent/skills/tdd -> ~/.local/share/factory/skills/tdd
.local/share/factory/pm-agent/skills/to-beads -> ~/.local/share/factory/skills/to-beads
.local/share/factory/pm-agent/skills/to-spec -> ~/.local/share/factory/skills/to-spec
.local/share/factory/pm-agent/skills/wayfinder -> ~/.local/share/factory/skills/wayfinder
.local/share/factory/pm-agent/skills/write-workflow -> ~/.local/share/factory/skills/write-workflow
.local/share/factory/pm-agent/trust.json
.local/share/factory/project-manager -> versions/in-use/project-manager
.local/share/factory/prompts -> versions/in-use/prompts
.local/share/factory/release
.local/share/factory/run-packages
.local/share/factory/run-packages/1
.local/share/factory/run-packages/1/git
.local/share/factory/run-packages/1/git/github.com
.local/share/factory/run-packages/1/git/github.com/bradley-mankoff
.local/share/factory/run-packages/1/git/github.com/bradley-mankoff/pi-claude-bridge
.local/share/factory/run-packages/1/npm
.local/share/factory/run-packages/2
.local/share/factory/run-packages/2/git
.local/share/factory/run-packages/2/git/github.com
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff/pi-bash-timeout
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff/pi-chains
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff/pi-claude-bridge
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff/pi-flows
.local/share/factory/run-packages/2/git/github.com/bradley-mankoff/pi-tool-result-cap
.local/share/factory/run-packages/2/npm
.local/share/factory/run-packages/2/npm/node_modules
.local/share/factory/run-packages/2/npm/node_modules/pi-web-access
.local/share/factory/run-packages/in-use -> 2
.local/share/factory/run-packages/lock
.local/share/factory/run-packages/replaced.json
.local/share/factory/scripts -> versions/in-use/scripts
.local/share/factory/skills -> versions/in-use/skills
.local/share/factory/tools
.local/share/factory/tools/bin
.local/share/factory/version.json
.local/share/factory/versions
.local/share/factory/versions/in-use -> V
.local/share/factory/versions/lock
.pi
.pi/agent
Developer
Developer/projects
Developer/projects/pi-plain-voice
Developer/projects/pi-plain-voice/skills
Developer/projects/pi-plain-voice/skills/plain-voice
Developer/projects/pi-plain-voice/skills/plain-voice/SKILL.md
Library
Library/LaunchAgents
Library/LaunchAgents/factory.daily-promotion.plist
Library/LaunchAgents/factory.gm.plist
Library/LaunchAgents/factory.run-look.plist
Library/LaunchAgents/factory.tmp-sweep.plist
`.trim().split("\n");

void test("install on a Mac with no Profile and nothing noted leaves the same files as before, and the settings record besides", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(
			readFileSync(mac.profile, "utf8"),
			shippedProfile().replace(/^CLAUDE=no$/m, "CLAUDE=yes"),
			"the shipped Profile stands there, with the Claude choice this Mac already held recorded in it",
		);
		const listing = homeListing(mac.home);

		// The settings module notes each good value it reads in its own record, so the record
		// and its lock are the one addition an install reading through the list makes here.
		const record = [".local/share/factory/settings-last-good.json", ".local/share/factory/settings-last-good.json.lock"];

		for (const path of record) {
			assert.ok(listing.includes(path), `the settings record install now writes stands there: ${path}`);
		}

		const repo = repoListing();
		const versionParts = ["GLOSSARY.md", "bin", "project-manager", "prompts", "scripts", "skills", "workflows"];

		const mirrors = [
			...repo.map((each) => `.local/share/factory/release/${each}`),
			".local/share/factory/versions/V",
			...repo.filter((each) => versionParts.some((part) => each === part || each.startsWith(`${part}/`))).map((each) => `.local/share/factory/versions/V/${each}`),
			...repo.filter((each) => each === "workflows/factory" || each.startsWith("workflows/factory/")).map((each) => `.local/share/factory/archon/${each}`),
		];

		assert.deepEqual(
			listing.filter((each) => !record.includes(each)),
			[...neutralInstallRest, ...mirrors].sort(),
			"every other file and link install leaves on a Mac with no Profile is the same as before install read its settings through the list",
		);
		assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /not allowed/, "nothing in the shipped Profile warns");

		// The install that just ran noted the values it ran with, so nothing it applied
		// stands marked saved, not applied yet afterwards — not even CLAUDE, which this
		// install itself recorded as yes from the bridge this Mac already held.
		const listed = spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env });

		assert.equal(listed.status, 0, listed.stderr || listed.stdout);
		const marked = promised<Array<{ key: string; not_applied?: boolean }>>(listed.stdout).filter((each) => each.not_applied).map((each) => each.key);

		assert.deepEqual(marked, [], "no setting the install just ran with is marked saved, not applied yet");

		// Changing a setting that counts only after Apply now marks it, which a missing
		// noting step could not do — with nothing noted, nothing is ever marked — while
		// CLAUDE, which this install itself recorded as yes, stays unmarked, which a
		// snapshot taken before that rewrite would mark.
		const changed = spawnSync(join(root, "bin", "factory"), ["settings", "PARTS", "commands hub"], { encoding: "utf8", env: mac.env });

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);
		const listedAfter = promised<Array<{ key: string; not_applied?: boolean }>>(spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env }).stdout);
		const afterByKey = new Map(listedAfter.map((each) => [each.key, each.not_applied]));

		assert.deepEqual([afterByKey.get("PARTS"), afterByKey.get("CLAUDE")], [true, false], "a change since the install is marked, and the Claude choice the install itself recorded is not");

		// Every setting that counts only after Apply, changed to another allowed value, stands
		// marked — the installer notes whatever its reading captured for the whole list, naming
		// no key itself, so a setting added to the list is noted with no other code knowing it.
		// The values named here are held against the list's own effect, so a new such setting
		// fails here until it has a value to change to, instead of passing unmarked in silence.
		const changedValues = {
			GIT_NAME: "A Person",
			GIT_EMAIL: "a-person@example.com",
			CHAINS: "~/elsewhere-chains.json",
			CLAUDE: "no",
			PARTS: "commands",
			ADDONS: "npm:example/tool managers",
			PHONE: "heeler",
			PM_SKILLS_DIR: "~/elsewhere-skills",
			DEMOS_SERVE: "tailscale",
			HUB_TAILSCALE_LOGIN: "other-person@example.com",
			HUB_TAILSCALE_NAME: "other-mac.tailnet.ts.net",
			ARCHON_HOME: "~/elsewhere-archon",
			LIBRARY: "~/elsewhere-library",
			LIBRARY_REPO: "example.com/some-repo.git",
		};

		for (const [key, value] of Object.entries(changedValues)) {
			const set = spawnSync(join(root, "bin", "factory"), ["settings", key, value], { encoding: "utf8", env: mac.env });

			assert.equal(set.status, 0, `${key}: ${set.stderr || set.stdout}`);
		}

		const listedAll = promised<Array<{ key: string; effect?: string; not_applied?: boolean }>>(spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env }).stdout);
		const afterApply = listedAll.filter((each) => each.effect === "after Apply");

		assert.deepEqual(Object.keys(changedValues).sort(), afterApply.map((each) => each.key).sort(), "the values changed here are every setting that counts only after Apply");
		assert.deepEqual(afterApply.filter((each) => !each.not_applied).map((each) => each.key), [], "every one of them stands marked after its change since the install");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a setting saved while the real installer runs keeps its mark, and the next install clears it", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		// launchctl is first asked well after the installer has read the Profile, so a stand-in
		// launchctl that saves PARTS once, on its first call, saves it while the installer runs
		// with the value before — never with the new one.
		const bin = join(dirname(mac.home), "bin");

		renameSync(join(bin, "launchctl"), join(bin, "launchctl.real"));
		stub(join(bin, "launchctl"), `if [ ! -e "$HOME/.saved-parts-once" ]; then
touch "$HOME/.saved-parts-once"
python3 - "$HOME/.config/factory/profile" <<'PYEOF'
import sys
path = sys.argv[1]
lines = open(path).read().splitlines()
lines = ["PARTS='commands login-jobs hub'" if line.startswith("PARTS=") else line for line in lines]
open(path, "w").write("\\n".join(lines) + "\\n")
PYEOF
fi
exec "$(dirname "$0")/launchctl.real" "$@"`);

		const first = mac.install();

		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.ok(existsSync(join(mac.home, ".saved-parts-once")), "the stand-in saved PARTS during the install");

		const listedSetting = () => {
			const listed = spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env });

			assert.equal(listed.status, 0, listed.stderr || listed.stdout);

			return promised<Array<{ key: string; value?: string; not_applied?: boolean }>>(listed.stdout).find((each) => each.key === "PARTS");
		};

		assert.deepEqual([listedSetting()?.value, listedSetting()?.not_applied], ["commands login-jobs hub", true], "the part saved during the install stands marked, because the install never ran with it");

		const second = mac.install();

		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(listedSetting()?.not_applied, false, "the next install, which reads the saved value, clears the mark");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an install that records the status page's Tailscale login and name notes those values, so neither stands marked", () => {
	const profile = `${squashProfile.replace('PARTS="commands login-jobs"', 'PARTS="commands login-jobs hub"')}DEMOS_SERVE=tailscale
HUB_TAILSCALE_LOGIN='stale-person@example.com'
HUB_TAILSCALE_NAME='stale-mac.tailnet-name.ts.net'
`;

	const mac = makeMac({ profile });

	try {
		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);

		const listed = promised<Array<{ key: string; value?: string; not_applied?: boolean }>>(spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env }).stdout);
		const byKey = new Map(listed.map((each) => [each.key, each]));

		assert.deepEqual(
			[byKey.get("HUB_TAILSCALE_LOGIN")?.value, byKey.get("HUB_TAILSCALE_LOGIN")?.not_applied, byKey.get("HUB_TAILSCALE_NAME")?.value, byKey.get("HUB_TAILSCALE_NAME")?.not_applied],
			["person@example.com", false, "macbook.tailnet-name.ts.net", false],
			"the login and name this install wrote stand unmarked, though the Profile held stale ones when it read it",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a failed install clears no mark", () => {
	const mac = makeMac();

	try {
		assert.equal(mac.install().status, 0);

		const changed = spawnSync(join(root, "bin", "factory"), ["settings", "PARTS", "commands hub"], { encoding: "utf8", env: mac.env });

		assert.equal(changed.status, 0, changed.stderr || changed.stdout);

		// The allowed changed value stays, and the install is made to fail long after it
		// captured that value: launchctl is first asked when install sets its login jobs,
		// well after its reading of the Profile, so a stand-in launchctl that only fails
		// stops an install that has already captured the new value — the case that matters.
		stub(join(dirname(mac.home), "bin", "launchctl"), "echo launchctl-failed >&2\nexit 1");

		const failed = mac.install();

		assert.notEqual(failed.status, 0, "install stops when launchctl fails");
		assert.match(`${failed.stdout}\n${failed.stderr}`, /launchctl-failed/, "the failure is the stand-in launchctl's, after the capture, not an early refusal of the changed value");

		const listed = promised<Array<{ key: string; not_applied?: boolean }>>(spawnSync(join(root, "bin", "factory"), ["settings", "--json"], { encoding: "utf8", env: mac.env }).stdout);

		assert.equal(listed.find((each) => each.key === "PARTS")?.not_applied, true, "the change since the last successful install still stands marked");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install with a mistyped DEMOS_SERVE after a good one was noted uses the good one, warns once and leaves the Profile as it stands", () => {
	const mac = makeMac({ profile: `${squashProfile}DEMOS_SERVE=tailscale\n` });

	try {
		// A listed project makes the install read the settings again after the whole install;
		// the warning is still said only once.
		projectRepo(mac);
		const job = join(mac.home, "Library", "LaunchAgents", "factory.demos.plist");
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.ok(existsSync(job), "the good DEMOS_SERVE starts the demo job");

		// The person mistypes the line by hand; install must not take the mistyped word for a choice.
		const mistyped = readFileSync(mac.profile, "utf8").replace("DEMOS_SERVE=tailscale", "DEMOS_SERVE=banana");
		writeFileSync(mac.profile, mistyped);
		rmSync(job);

		const second = mac.install();
		const output = `${second.stdout}\n${second.stderr}`;
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.ok(existsSync(job), "the last good DEMOS_SERVE still starts the demo job");
		assert.equal(output.split("DEMOS_SERVE='banana'").length - 1, 1, `the warning naming the mistyped value is said once:\n${output}`);
		assert.match(output, /the last good value 'tailscale' is in use meanwhile/, "the warning names the good value in use");
		assert.equal(readFileSync(mac.profile, "utf8"), mistyped, "the Profile's text is unchanged by the install");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install from a release folder uses that release's settings module, not the older one already installed", () => {
	const mac = installedMac({ profile: `${squashProfile}DEMOS_SERVE=tailscale\n` });

	try {
		// The good value was noted by the install that put this Mac's Factory here; then the
		// line is mistyped by hand. Only the release's own module resolves that to the good
		// one: sourcing the file, or the older module below answering as the file stands,
		// both take the mistyped word and write no demo job.
		const factoryRoot = join(mac.home, ".local", "share", "factory");
		writeFileSync(mac.profile, readFileSync(mac.profile, "utf8").replace("DEMOS_SERVE=tailscale", "DEMOS_SERVE=banana"));
		const job = join(mac.home, "Library", "LaunchAgents", "factory.demos.plist");
		rmSync(job, { force: true });

		// An older settings module already installed on this Mac: it answers each key as the
		// Profile's line stands, with no last good value behind a mistyped line. Each file it
		// stands in is replaced, not written in place, so no copy shared with another Mac of
		// the template stays linked to the replacement.
		const older = [
			"import os, shlex",
			"def main(argv):",
			"    path = os.path.join(os.path.expanduser('~'), '.config', 'factory', 'profile')",
			"    values = {}",
			"    for line in open(path):",
			"        line = line.strip()",
			"        if '=' in line and not line.startswith('#'):",
			"            key, value = line.split('=', 1)",
			"            values[key.strip()] = value.strip().strip(chr(34)).strip(chr(39))",
			"    for key in argv:",
			"        if not key.startswith('--'):",
			'            print(key + "=" + shlex.quote(values.get(key, "")))',
			"",
		].join("\n");

		const installed = readdirSync(factoryRoot, { recursive: true, encoding: "utf8" })
			.filter((each) => each.endsWith(join("factory_core", "settings.py")))
			.map((each) => join(factoryRoot, each));

		assert.ok(installed.length > 0, "the Mac holds an installed settings module to replace");

		for (const path of installed) {
			rmSync(path);
			writeFileSync(path, older);
		}

		const release = unpackedCopy();
		const result = spawnSync(join(release, "scripts", "install.sh"), [], { cwd: mac.home, encoding: "utf8", env: mac.env });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(job), "the release's module resolved the mistyped line to its last good value, so the demo job is written");
		const wrapper = readFileSync(join(factoryRoot, "commands", "archon"), "utf8");

		assert.ok(wrapper.includes(`ARCHON_HOME:-${join(mac.home, "factory-local", ".archon")}`), "the Profile's Archon home is the one the wrapper names");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install with LIBRARY_REPO typed as none by hand, in capitals too, makes the library as a new repo, as with the setting empty", () => {
	for (const line of ["LIBRARY_REPO=none\n", "LIBRARY_REPO=NONE\n", "LIBRARY_REPO=\n"]) {
		const mac = makeMac({ profile: `${squashProfile}${line}`, noLibrary: true });

		try {
			const result = mac.install();
			assert.equal(result.status, 0, result.stderr || result.stdout);
			const library = join(mac.home, "factory-local", ".archon", "workflows");
			assert.ok(existsSync(join(library, ".git")), `${line.trim()}: the library is a new git repo, not a clone of a repo named by the word in the Profile`);
			assert.match(execFileSync("git", ["-C", library, "log", "--format=%s"], { encoding: "utf8" }), /Initial commit/, `${line.trim()}: the new repo has its first commit`);
			assert.equal(execFileSync("git", ["-C", library, "remote"], { encoding: "utf8" }).trim(), "", `${line.trim()}: the new repo has no remote`);
		} finally {
			rmSync(dirname(mac.home), { recursive: true, force: true });
		}
	}
});

void test("install ships no models: a fresh Mac gets a blank Chains file at the Profile's CHAINS path", () => {
	// The Profile names a Chains file outside the default folder, so the blank file
	// landing there proves install writes it where the Profile's CHAINS names, not
	// at a path of its own.
	const mac = chosenMac();

	try {
		const chains = join(mac.home, "my-chains", "chains.json");
		assert.deepEqual(JSON.parse(readFileSync(chains, "utf8")), {}, "a fresh Mac's Chains file is blank, with no roles");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a full install skips a listed project whose folder is gone and one with no check command, and still sets up the one after them", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		const gone = join(mac.home, "gone");
		const noCheck = join(mac.home, "nocheck");
		mkdirSync(join(noCheck, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", noCheck]);
		writeFileSync(join(mac.home, ".config", "factory", "projects"), `${gone}\n${noCheck}\n${repo}\n`);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /skipped: .*gone is in .*projects but not on this Mac/);
		const skipped = result.stderr.split("\n").filter((line) => line.startsWith("skipped:") && line.includes(noCheck));
		assert.equal(skipped.length, 1, `one line for the project with no check command, in: ${result.stderr}`);
		assert.ok(skipped[0].includes("install.sh"), `it names the command that sets the project up, in: ${skipped[0]}`);
		assert.match(readFileSync(join(repo, ".archon", ".env"), "utf8"), /FACTORY_PM_AGENT=pm-repo/, "the project after them is set up");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("scripts/install.sh naming one project with no check keeps its error", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		const noCheck = join(mac.home, "nocheck");
		mkdirSync(join(noCheck, ".beads"), { recursive: true });
		execFileSync("git", ["init", "-q", noCheck]);
		const result = spawnSync(join(root, "scripts", "install.sh"), [noCheck], { encoding: "utf8", env: mac.env });
		assert.notEqual(result.status, 0, "setting up one project with no check fails");
		assert.match(result.stderr, /give the project's check command the first time/, "it says how to give the check");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile that still names the retired outer layer installs cleanly and touches nothing of OpenClaw", () => {
	const mac = makeMac({ profile: legacyClawProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(logOf(mac.logs.openclaw), "", "no openclaw command is called, whatever the Profile still names");
		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw file is written");
		assert.equal(
			existsSync(join(mac.home, ".local", "share", "factory", "openclaw-plugins")),
			false,
			"no plugin folder is installed",
		);
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.herdr\.plist/, "the herdr job is started at login");

		const archon = join(mac.home, ".local", "share", "factory", "archon");
		assert.ok(existsSync(join(archon, "workflows", "factory", "factory-build", "factory-build.yaml")), "the core Workflows are in the default Archon home");
		const wrapped = spawnSync(join(mac.home, ".local", "bin", "archon"), ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(wrapped.status, 0, wrapped.stderr);
		assert.ok(logOf(mac.logs.archon).includes(`ARCHON_HOME=${archon} `), "the wrapper points Archon at that home");
		assert.ok(
			logOf(mac.logs.archon).includes(`LIBRARY=${join(archon, "workflows")} `),
			"the wrapper points a Run at the Profile's Workflow library",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac whose Profile chooses the squash landing installs no OpenClaw file and puts Archon's home and library where the Profile says", () => {
	const mac = chosenMac();

	try {
		assert.equal(readFileSync(mac.profile, "utf8"), `${chosenProfile}CLAUDE=yes\n`, "install leaves the Mac's own Profile as it is, adding only the Claude choice this Mac already held");

		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw files exist");
		assert.equal(logOf(mac.logs.openclaw), "", "OpenClaw is never called");
		assert.equal(
			existsSync(join(mac.home, ".local", "share", "factory", "openclaw-plugins")),
			false,
			"no plugin folder is installed",
		);

		const archon = join(mac.home, "factory-local", ".archon");
		const library = join(mac.home, "factory-local", "library");
		assert.ok(existsSync(join(library, "factory", "factory-build", "factory-build.yaml")), "the core Workflows are in the Profile's Workflow library");
		assert.equal(existsSync(join(archon, "workflows")), false, "install does not put a library under the Archon home");
		assert.equal(existsSync(join(mac.home, ".local", "share", "factory", "archon")), false, "the default Archon home is not used");
		assert.equal(
			readFileSync(join(library, "other", "mine", "mine.yaml"), "utf8"),
			"name: mine\n",
			"the person's own Workflows are untouched",
		);
		const wrapped = spawnSync(join(mac.home, ".local", "bin", "archon"), ["--version"], { encoding: "utf8", env: mac.env });
		assert.equal(wrapped.status, 0, wrapped.stderr);
		assert.ok(logOf(mac.logs.archon).includes(`ARCHON_HOME=${archon} `), "the wrapper points Archon at the Profile's home");
		assert.ok(logOf(mac.logs.archon).includes(`LIBRARY=${library} `), "the wrapper points a Run at the Profile's Workflow library");
		// A core Workflow reads its flows from its own version's folder, whatever library it is in,
		// because the next install replaces the library's.
		const buildYaml = readFileSync(join(library, "factory", "factory-build", "factory-build.yaml"), "utf8");
		assert.match(buildYaml, /share\/factory\/versions\/[0-9a-f]+\/workflows\/factory\/factory-build"/);
		assert.equal(buildYaml.includes("~/.local/share/factory/archon/workflows"), false);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/**
 * The port install pins for the server that publishes the demo folder. The top of
 * scripts/install.sh is the one place it lives, so the login job and the tailscale serve
 * command cannot name two ports (fac-3mz.10).
 */
const demosPort = pinnedValue("demos_port");

void test("a Profile with DEMOS_SERVE=tailscale starts a login job that runs the demo server over the demo folder at the pinned port", () => {
	const mac = chosenMac();

	try {
		const job = JSON.parse(
			execFileSync("plutil", ["-convert", "json", "-o", "-", join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")], {
				encoding: "utf8",
			}),
		);

		assert.equal(job.Label, "factory.demos");
		assert.equal(job.RunAtLoad, true, "the server starts at login");
		assert.deepEqual(
			job.ProgramArguments,
			[join(mac.home, ".local", "share", "factory", "bin", "demos-serve"), demosFolder(mac), String(demosPort)],
			"the job runs the Factory's server over the demo folder at the pinned port",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile with DEMOS_SERVE=tailscale publishes the demo folder at /demos, forwarded to the local server", () => {
	const mac = chosenMac();

	try {
		// The Mac App Store edition of Tailscale cannot serve a folder from disk, and it can
		// forward a path to a server, which is what the login job above runs (fac-3mz.10).
		assert.equal(logOf(mac.logs.tailscale).trim(), `serve --bg --set-path /demos http://127.0.0.1:${demosPort}`);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install leaves the person's Profile, his Chains and the running demo server as they are", () => {
	const mac = chosenMac();

	try {
		// A Profile the person has edited is the Mac's own, and its Chains name accounts that exist on that Mac.
		const profile = readFileSync(mac.profile, "utf8").replace("PM_MODEL=chain/pm", "PM_MODEL=test/mine");
		const chains = `${JSON.stringify({ work: [{ model: "test/local-model", thinking: "max" }], landing: [{ model: "test/landing-model", thinking: "low" }] }, null, 2)}\n`;
		writeFileSync(mac.profile, profile);
		writeFileSync(join(mac.home, "my-chains", "chains.json"), chains);

		const afterFirst = logOf(mac.logs.launchctl);
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(readFileSync(mac.profile, "utf8"), profile, "the Profile is left as it is");
		assert.equal(readFileSync(join(mac.home, "my-chains", "chains.json"), "utf8"), chains, "the Chains are left as they are");

		const serve = `serve --bg --set-path /demos http://127.0.0.1:${demosPort}`;
		assert.deepEqual(logOf(mac.logs.tailscale).trim().split("\n"), [serve, serve], "both installs set the same path to the same target, so the tailnet holds one entry");
		assert.equal(afterFirst.match(/bootstrap gui\/\d+ .*factory\.demos\.plist/g)?.length, 1, "the first install loads the job once");
		assert.doesNotMatch(logOf(mac.logs.launchctl).slice(afterFirst.length), /(bootout|bootstrap) gui\/\d+.*factory\.demos/, "a second install leaves the running server alone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("without DEMOS_SERVE install starts no demo job and publishes nothing", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.equal(existsSync(join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")), false, "no demo job is written");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /(bootout|bootstrap) .*factory\.demos/, "no demo job is loaded");
		assert.equal(logOf(mac.logs.tailscale), "", "tailscale is never called");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("on a Mac whose Profile chooses the squash landing, setting up a project needs no Telegram chat and keeps demo videos in the Factory's root", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		assert.equal(mac.install([repo]).status, 0);
		assert.equal(logOf(mac.logs.openclaw), "", "OpenClaw is never called, so no chat setup is needed");
		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "no OpenClaw file is written");
		const env = readFileSync(join(repo, ".archon", ".env"), "utf8");
		assert.match(env, /FACTORY_PM_AGENT=pm-repo/);
		assert.ok(env.includes(`FACTORY_DEMOS=${join(mac.home, ".local", "share", "factory", "demos")}`), env);
		assert.equal(env.includes("FACTORYCLAW_SESSION"), false, "no retired session key is written");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("project setup writes the Profile's commit identity into the project's .env and its repo", () => {
	const identity = [`GIT_NAME='${gitName}'`, `GIT_EMAIL='${gitEmail}'`].join("\n");
	const mac = installedMac({ profile: squashProfile });
	appendFileSync(mac.profile, `${identity}\n`);

	try {
		const repo = projectRepo(mac);

		const result = mac.install([repo]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Run's nodes read these four variables from the project's env, written as the
		// shell needs them: the name quoted for its space, the address as it is.
		assert.equal(envValue(repo, "GIT_AUTHOR_NAME"), `'${gitName}'`);
		assert.equal(envValue(repo, "GIT_COMMITTER_NAME"), `'${gitName}'`);
		assert.equal(envValue(repo, "GIT_AUTHOR_EMAIL"), gitEmail);
		assert.equal(envValue(repo, "GIT_COMMITTER_EMAIL"), gitEmail);

		// The project's own repo holds the same identity, so a commit needs no env at all.
		assert.equal(gitConfig(repo, "user.name"), gitName);
		assert.equal(gitConfig(repo, "user.email"), gitEmail);

		// A commit made with the project's env, as a Run's nodes have it, carries that identity.
		writeFileSync(join(repo, "work.txt"), "work\n");
		execFileSync("git", ["-C", repo, "add", "work.txt"]);

		const commit = spawnSync(
			"sh",
			["-c", 'set -a; . "$1"; set +a; git -C "$2" commit -q -m work', "sh", join(repo, ".archon", ".env"), repo],
			{ encoding: "utf8" },
		);

		assert.equal(commit.status, 0, commit.stderr);
		assert.equal(
			execFileSync("git", ["-C", repo, "log", "-1", "--format=%an <%ae> | %cn <%ce>"], { encoding: "utf8" }).trim(),
			`${runIdentity} | ${runIdentity}`,
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("project setup gives the project's repo the maintainer Beads role, so a fork reads its own Beads", () => {
	// `bd init` in a repo that has an `upstream` remote (a fork) leaves beads.role=contributor,
	// and bd then reads the empty contributor planning store instead of the repo's own .beads,
	// so `bd ready` shows no work (fac-3zx). The role bd reads is the repo's local git config.
	const mac = installedMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		execFileSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:bradley-mankoff/thing.git"]);
		execFileSync("git", ["-C", repo, "remote", "add", "upstream", "git@github.com:ndokutovich/thing.git"]);
		execFileSync("git", ["-C", repo, "config", "beads.role", "contributor"]);

		const result = mac.install([repo]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(gitConfig(repo, "beads.role"), "maintainer", "the fork's repo carries the role bd reads to plan from its own Beads");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile that names no commit identity leaves the project's repo as it is", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		const repo = projectRepo(mac);
		execFileSync("git", ["-C", repo, "config", "user.name", "The repo's own name"]);
		execFileSync("git", ["-C", repo, "config", "user.email", "someone@example.test"]);

		const result = mac.install([repo]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(envValue(repo, "GIT_AUTHOR_NAME"), undefined, "project setup writes no identity");
		assert.equal(gitConfig(repo, "user.name"), "The repo's own name", "the repo's own name is left alone");
		assert.equal(gitConfig(repo, "user.email"), "someone@example.test", "the repo's own email is left alone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install links the factory command that puts and lists Asks into ~/.local/bin", () => {
	// The link goes in only where the Profile names the commands part (fac-amz.5).
	const mac = installedMac({ profile: squashProfile });

	try {
		const link = join(mac.home, ".local", "bin", "factory");
		assert.ok(lstatSync(link).isSymbolicLink(), "~/.local/bin/factory is a link");
		assert.equal(
			realpathSync(link),
			realpathSync(join(mac.home, ".local", "share", "factory", "bin", "factory")),
			"the link resolves to the Factory's own command",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the one shipped Profile is a neutral example that installs nothing outside", () => {
	const mac = makeMac();
	const example = join(root, "config", "profile");
	const value = (key: string) => profileValue(mac.home, example, key);

	try {
		// A stranger starts with no outer-layer key, no connector, no phone and no add-on
		// ticked, so installing the Factory changes nothing outside its folders (fac-amz.5).
		assert.deepEqual(
			{ landing: value("LANDING"), outer: value("OUTER_LAYER"), connectors: value("CONNECTORS") },
			{ landing: "pull-request", outer: "", connectors: "" },
		);
		assert.ok(
			!readFileSync(example, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the example sets no outer layer",
		);
		assert.equal(value("PHONE"), "none");
		assert.equal(value("PROTECTED_TARGETS"), "");
		assert.equal(value("PARTS"), "");
		assert.equal(value("ADDONS"), "");
		assert.equal(value("ARCHON_HOME"), join(mac.home, ".local", "share", "factory", "archon"));
		assert.equal(value("LIBRARY"), join(mac.home, ".local", "share", "factory", "archon", "workflows"));

		// No commit identity ships: scripts/setup github --yes writes the account's private
		// address, so a real email never reaches a public repo (fac-woi).
		assert.equal(value("GIT_NAME"), "");
		assert.equal(value("GIT_EMAIL"), "");

		// It names the Chains file install fills in, the Project Manager's role, and the
		// port the board and its links use.
		assert.equal(value("CHAINS"), join(mac.home, ".config", "factory", "chains.json"));
		assert.equal(value("PM_MODEL"), "chain/pm");
		assert.equal(value("EM_MODEL"), "chain/em", "the shipped Profile names the EM's Chain beside the PM's");
		assert.equal(value("EO_MODEL"), "chain/eo", "the shipped Profile names the Epic Owner's Chain beside the PM's");
		assert.equal(value("GM_MODEL"), "chain/gm", "the shipped Profile names the GM's Chain beside the PM's");
		assert.equal(value("BOARD_PORT"), "3917");
		assert.equal(value("SPEC_REVIEW"), "ask", "the shipped Profile names ask, the default a stranger starts with");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Profile a new Mac starts with is the one the settings list writes", () => {
	assert.equal(shippedProfile(), execFileSync(join(root, "bin", "factory"), ["settings", "--shipped"], { encoding: "utf8" }));
});

