import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { makeMac, squashProfile } from "./fixtures/install-mac.ts";
import { stripManagerLaunchEnv } from "./fixtures/manager-launch-env.ts";
import { loadedSkillPaths, writeSkill } from "./fixtures/manager-skills.ts";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is the em command, run with stand-ins for herdr, pi, bd and Archon on PATH and a
// scratch repo with a local bare remote. The stand-in herdr writes down each call and, for
// `pane run`, runs the command in a shell the way a real pane's shell would, so the stand-in
// pi records the Epic Manager's start. The tests read those logs and the scratch repo back
// through git and bd's log, never the command's internals (fac-as77.1.3, Epic Seam 1).
const repoRoot = path.resolve(import.meta.dirname, "..");

type Launch = {
	cwd: string;
	args: Array<string>;
	env: Record<string, string>;
};

type Result = {
	status: number | null;
	stdout: string;
	stderr: string;
	capture: string;
};

function readLaunch(capture: string): Launch {
	const launch: Launch = { cwd: "", args: [], env: {} };

	for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
		if (line.startsWith("cwd=")) {launch.cwd = line.slice("cwd=".length);}
		else if (line.startsWith("argb64=")) {launch.args.push(Buffer.from(line.slice("argb64=".length), "base64").toString("utf8"));}
		else if (line.startsWith("env.")) {
			const [key, ...rest] = line.slice("env.".length).split("=");
			launch.env[key] = rest.join("=");
		}
	}

	return launch;
}

function git(repo: string, ...args: Array<string>): string {
	return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
}

/** The label on a stubbed herdr `tab create` line, between --label and --no-focus. */
function tabLabel(createLine: string): string {
	const start = createLine.indexOf("--label ");
	assert.ok(start >= 0, `the tab create names a label: ${createLine}`);
	const rest = createLine.slice(start + "--label ".length);
	const end = rest.indexOf(" --no-focus");
	assert.ok(end >= 0, `the tab create ends its label with --no-focus: ${createLine}`);

	return rest.slice(0, end);
}

/** The non-blank lines of a harness log file, or no lines when the file is not there. */
const logLines = (file: string): Array<string> =>
	(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "").split("\n").filter(Boolean);

function remoteRef(remote: string, ref: string): string {
	return execFileSync("git", ["--git-dir", remote, "rev-parse", ref], { encoding: "utf8" }).trim();
}

function isAncestor(repo: string, ancestor: string, descendant: string): boolean {
	return spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", ancestor, descendant]).status === 0;
}

type Seed = {
	mainTip: string;
	developTip: string;
	landingTip: string;
};

type SessionMode = "started" | "delayed" | "blocked" | "crashed" | "header-only";

type Fixture = {
	seed: (repo: string, remote: string) => Seed;
	envLines: Array<string>;
	profileLines: Array<string>;
	chains: Record<string, Array<{ model: string; thinking: string }>>;
	issueType: string;
	title: string;
	labels: Array<string>;
	shortName: string;
	sessionMode: SessionMode;
};

/** Writes each named file and commits them together, returning the commit sha. */
function commitFiles(repo: string, files: Record<string, string>, message: string): string {
	for (const [name, contents] of Object.entries(files)) {
		fs.writeFileSync(path.join(repo, name), contents);
	}

	git(repo, "add", ...Object.keys(files));
	git(repo, "commit", "-q", "-m", message);

	return git(repo, "rev-parse", "HEAD");
}

function initRepo(repo: string): void {
	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	git(repo, "config", "user.name", "Test");
	git(repo, "config", "user.email", "test@example.com");
	commitFiles(repo, { "README.md": "the repo\n" }, "first");
}

function addDevelop(repo: string): string {
	git(repo, "checkout", "-q", "-b", "develop");
	const tip = commitFiles(repo, { "dev.txt": "from develop\n" }, "develop work");
	git(repo, "checkout", "-q", "main");

	return tip;
}

function addLanding(repo: string, fromRef: string): string {
	git(repo, "checkout", "-q", "-b", "owner/poc", fromRef);
	const tip = commitFiles(repo, { "landing.txt": "from the landing branch\n" }, "landing branch work");
	git(repo, "checkout", "-q", "main");

	return tip;
}

function addExistingBranch(repo: string): string {
	git(repo, "checkout", "-q", "-b", "feature-already-under-way");
	const tip = commitFiles(repo, { "feature.txt": "from the branch\n" }, "branch work");
	git(repo, "checkout", "-q", "main");

	return tip;
}

function addRemote(repo: string, remote: string, branches: Array<string>): void {
	execFileSync("git", ["init", "-q", "--bare", remote]);
	git(repo, "remote", "add", "origin", remote);

	for (const branch of branches) {
		git(repo, "push", "-q", "-u", "origin", branch);
	}
}

function seedStandard(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop"]);

	return { mainTip, developTip, landingTip: "" };
}

function seedWithoutDevelop(repo: string, remote: string): Seed {
	initRepo(repo);
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main"]);

	return { mainTip, developTip: "", landingTip: "" };
}

function seedWithoutRemote(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const mainTip = git(repo, "rev-parse", "main");
	execFileSync("git", ["init", "-q", "--bare", remote]);

	return { mainTip, developTip, landingTip: "" };
}

function seedLanding(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const landingTip = addLanding(repo, "main");
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "owner/poc"]);

	return { mainTip, developTip, landingTip };
}

function seedLandingFromDevelop(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const landingTip = addLanding(repo, "develop");
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "owner/poc"]);

	return { mainTip, developTip, landingTip };
}

function seedLandingConflict(repo: string, remote: string): Seed {
	initRepo(repo);
	git(repo, "checkout", "-q", "-b", "develop");
	const developTip = commitFiles(repo, { "dev.txt": "from develop\n", "shared.txt": "from develop\n" }, "develop work");
	git(repo, "checkout", "-q", "main");
	git(repo, "checkout", "-q", "-b", "owner/poc", "main");
	const landingTip = commitFiles(repo, { "landing.txt": "from the landing branch\n", "shared.txt": "from the landing branch\n" }, "landing branch work");
	git(repo, "checkout", "-q", "main");
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "owner/poc"]);

	return { mainTip, developTip, landingTip };
}

function seedLandingWithExisting(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const landingTip = addLanding(repo, "main");
	addExistingBranch(repo);
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "owner/poc", "feature-already-under-way"]);

	return { mainTip, developTip, landingTip };
}

function seedExisting(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	addExistingBranch(repo);
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "feature-already-under-way"]);

	return { mainTip, developTip, landingTip: "" };
}

function seedLandingPushRefused(repo: string, remote: string): Seed {
	initRepo(repo);
	const developTip = addDevelop(repo);
	const landingTip = addLanding(repo, "main");
	const mainTip = git(repo, "rev-parse", "main");
	addRemote(repo, remote, ["main", "develop", "owner/poc"]);
	const hook = path.join(remote, "hooks", "pre-receive");
	fs.writeFileSync(
		hook,
		`#!/bin/sh
while read -r old new ref; do
	case "$ref" in
	"refs/heads/owner/poc") echo "the landing branch is not accepting pushes in this test" >&2; exit 1 ;;
	esac
done
exit 0
`,
	);
	fs.chmodSync(hook, 0o755);

	return { mainTip, developTip, landingTip };
}

const completeChains = {
	pm: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	em: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	eo: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	gm: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	work: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	"spec-review": [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	"standards-review": [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	demo: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	scout: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
	watchdog: [{ model: "test-provider/em-chain-model", thinking: "medium" }],
};

const profileLines = (...extra: Array<string>): Array<string> => [
	"PM_MODEL=test-provider/pm-model",
	"LIBRARY=$HOME/.local/share/factory/archon/workflows",
	"ARCHON_HOME=$HOME/.local/share/factory/archon",
	...extra,
];

const envLines = (...extra: Array<string>): Array<string> => ["FACTORY_CHECK=make-check", ...extra];

const standardFixture = (): Fixture => ({
	seed: seedStandard,
	envLines: envLines(),
	profileLines: profileLines(),
	chains: completeChains,
	issueType: "epic",
	title: "Build the Epic Manager",
	labels: [],
	shortName: "",
	sessionMode: "started",
});

const noDevelopFixture = (): Fixture => ({ ...standardFixture(), seed: seedWithoutDevelop });

const noRemoteFixture = (): Fixture => ({ ...standardFixture(), seed: seedWithoutRemote });

const landingFixture = (): Fixture => ({
	...standardFixture(),
	seed: seedLanding,
	envLines: envLines("FACTORY_LANDING_BRANCH=owner/poc"),
});

const emptyLandingSettingFixture = (): Fixture => ({
	...standardFixture(),
	envLines: envLines("FACTORY_LANDING_BRANCH="),
});

const protectedLandingFixture = (): Fixture => ({
	...landingFixture(),
	profileLines: profileLines('PROTECTED_TARGETS="repo:owner/poc"'),
});

const followedLandingFixture = (): Fixture => ({
	...landingFixture(),
	envLines: envLines("FACTORY_LANDING_BRANCH=owner/poc", "FACTORY_LANDING_BRANCH_FOLLOWS=develop"),
});

const landingContainsFollowsFixture = (): Fixture => ({
	...followedLandingFixture(),
	seed: seedLandingFromDevelop,
});

const protectedFollowsFixture = (): Fixture => ({
	...followedLandingFixture(),
	profileLines: profileLines('PROTECTED_TARGETS="repo:develop"'),
});

const existingWithFollowsFixture = (): Fixture => ({
	...standardFixture(),
	seed: seedExisting,
	envLines: envLines("FACTORY_LANDING_BRANCH_FOLLOWS=feature-already-under-way"),
});

const landingWithExistingFixture = (): Fixture => ({
	...followedLandingFixture(),
	seed: seedLandingWithExisting,
});

const conflictingFollowsFixture = (): Fixture => ({
	...followedLandingFixture(),
	seed: seedLandingConflict,
});

const refusedLandingPushFixture = (): Fixture => ({
	...followedLandingFixture(),
	seed: seedLandingPushRefused,
});

const existingBranchFixture = (): Fixture => ({ ...standardFixture(), seed: seedExisting });

function copyFactoryFiles(factoryRoot: string, files: Array<string>): void {
	for (const file of files) {
		const source = path.join(repoRoot, file);
		const copy = path.join(factoryRoot, file);
		fs.mkdirSync(path.dirname(copy), { recursive: true });
		fs.copyFileSync(source, copy);
		fs.chmodSync(copy, fs.statSync(source).mode);
	}
}

function makeHarness(fixture: Fixture = standardFixture()) {
	const root = scratchDir("factory-em-");
	const home = path.join(root, "home");
	const repo = path.join(root, "repo");
	const remote = path.join(root, "remote.git");
	const bin = path.join(root, "bin");
	const herdrLog = path.join(root, "herdr.log");
	const bdLog = path.join(root, "bd.log");
	const archonLog = path.join(root, "archon.log");
	const bdShow = path.join(root, "bd-show.json");
	fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
	fs.mkdirSync(bin, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	const { mainTip, developTip, landingTip } = fixture.seed(repo, remote);
	fs.mkdirSync(path.join(repo, ".archon"));
	fs.writeFileSync(path.join(repo, ".archon", ".env"), fixture.envLines.join("\n") + "\n");

	const epic = {
		id: "fac-123",
		issue_type: fixture.issueType,
		title: fixture.title,
		labels: fixture.labels,
	};

	if (fixture.shortName) {
		Object.assign(epic, { metadata: { short_name: fixture.shortName } });
	}

	fs.writeFileSync(bdShow, JSON.stringify([epic]) + "\n");

	fs.writeFileSync(
		path.join(home, ".config", "factory", "profile"),
		fixture.profileLines.join("\n") + "\n",
	);
	// The Chains file names every Factory role by default, so a start is not blocked
	// unless the fixture names which roles are missing: install's blank or partial file
	// is the blocked case, exercised by the blocked test below.
	fs.writeFileSync(
		path.join(home, ".config", "factory", "chains.json"),
		`${JSON.stringify(fixture.chains, null, 2)}\n`,
	);
	const archon = path.join(home, ".local", "share", "factory", "archon", "bin", "archon");
	fs.mkdirSync(path.dirname(archon), { recursive: true });
	fs.writeFileSync(archon, `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> "$ARCHON_LOG"\nexit 0\n`);
	fs.chmodSync(archon, 0o755);

	// The harness runs a scratch copy of the files em and project-manager/start
	// read from the Factory folder, so both resolve $factory to the copy: start
	// names PI_CODING_AGENT_DIR=<copy>/pm-agent whatever the calling shell
	// holds, and the stand-in pi records its session under the folder start
	// hands it, exactly as a real pi records one: sessions/--<cwd>--/*.jsonl, a
	// header first and the first message after it. The caller side instead
	// names a different, empty folder (see run below), so a pass proves em
	// watches the folder start uses, not the caller's. Nothing is written into
	// the real checkout, which install tests rsync whole. Only the files those
	// two commands read are copied: copying the whole tracked tree took seconds
	// per harness measured on this Mac, and the check stays fast (AGENTS.md,
	// Fast checks).
	const sessionStub = path.join(root, "session-stub.py");
	fs.writeFileSync(
		sessionStub,
		[
			"import json, os, re, subprocess, sys, uuid",
			"agent_dir, cwd, mode = sys.argv[1], sys.argv[2], sys.argv[3]",
			"real = os.path.realpath(cwd)",
			String.raw`safe = '--' + re.sub(r'[/\\:]', '-', re.sub(r'^[/\\]', '', real)) + '--'`,
			"session_dir = os.path.join(agent_dir, 'sessions', safe)",
			"path = os.path.join(session_dir, f\"2026-01-01T00-00-00-000Z_{uuid.uuid4()}.jsonl\")",
			"header = {'type': 'session', 'version': 3, 'id': str(uuid.uuid4()), 'timestamp': '2026-01-01T00:00:00.000Z', 'cwd': real}",
			"# The first message a real start records names its role's work, so a later Owner restart can tell the Owner's own session from the Epic Manager's in their shared worktree folder.",
			"eo_epic = os.environ.get('FACTORY_EO_EPIC', '')",
			"em_epic = os.environ.get('FACTORY_EM_EPIC', '')",
			"if eo_epic:",
			"    first_text = '*Epic %s: get to work. Read the Epic with bd show %s, then plan it in this worktree: grill, write the Spec and Beads, and start the Epic Manager when they are ready.' % (eo_epic, eo_epic)",
			"elif em_epic:",
			"    first_text = '*Epic %s: get to work. Read the Epic with bd show %s, then build its Beads in this worktree.' % (em_epic, em_epic)",
			"else:",
			"    first_text = '*Epic fac-123: get to work.'",
			"user = {'type': 'message', 'id': 'stub-first-message', 'parentId': None, 'timestamp': '2026-01-01T00:00:01.000Z', 'message': {'role': 'user', 'content': [{'type': 'text', 'text': first_text}], 'timestamp': 1767225601000}}",
			"# Resuming, as real pi resolves --session (its resolveSessionPath): an argument with a slash or ending .jsonl is a path, and any other argument matches the id in a session header, exactly or as a prefix of it. A session file's stem, its name without .jsonl, is neither: its header id is the uuid alone, so pi finds nothing for that stem, prints No session found matching it and exits 1 before running. A match resumes that file here, writing no new session, as a resumed pi appends to its own file.",
			"session_arg = sys.argv[4] if len(sys.argv) > 4 else ''",
			"if session_arg:",
			String.raw`    if '/' in session_arg or '\\' in session_arg or session_arg.endswith('.jsonl'):`,
			"        resolved = session_arg if os.path.isabs(session_arg) else os.path.join(cwd, session_arg)",
			"        if os.path.isfile(resolved):",
			"            print(resolved)",
			"            sys.exit(0)",
			"    elif os.path.isdir(session_dir):",
			"        for existing_name in sorted(os.listdir(session_dir)):",
			"            if not existing_name.endswith('.jsonl'):",
			"                continue",
			"            try:",
			"                with open(os.path.join(session_dir, existing_name), encoding='utf8') as existing:",
			"                    existing_header = json.loads(existing.readline())",
			"            except Exception:",
			"                continue",
			"            existing_id = existing_header.get('id', '') if isinstance(existing_header, dict) else ''",
			"            if existing_id and (existing_id == session_arg or existing_id.startswith(session_arg)):",
			"                print(os.path.join(session_dir, existing_name))",
			"                sys.exit(0)",
			"    print(\"No session found matching '%s'\" % session_arg, file=sys.stderr)",
			"    sys.exit(1)",
			"# A blocked start writes no session file, as real pi does: its first message is",
			"# refused, so it holds no user or assistant message to persist (fac-as77.29.3).",
			"# A crashed pi writes none either.",
			"if mode not in ('blocked', 'crashed'):",
			"    os.makedirs(session_dir, exist_ok=True)",
			"    with open(path, 'w', encoding='utf8') as f:",
			String.raw`        f.write(json.dumps(header) + '\n')`,
			"        if mode == 'started':",
			String.raw`            f.write(json.dumps(user) + '\n')`,
			"if mode == 'delayed':",
			String.raw`    subprocess.Popen([sys.executable, '-c', 'import sys, time; time.sleep(2); open(sys.argv[1], "a", encoding="utf8").write(sys.argv[2] + "\\n")', path, json.dumps(user)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)`,
			"print(path)",
			"",
		].join("\n"),
	);
	const factory = path.join(root, "factory");
	fs.mkdirSync(factory, { recursive: true });
	// The files em and start read from $factory: em itself and start, the
	// bin/ helpers they call, and the prompt files start passes to pi. A file
	// start or em learns to read joins this list, or its absence fails the run
	// loudly rather than passing against the real checkout.
	copyFactoryFiles(factory, [
		"GLOSSARY.md",
		"bin/archon-register",
		"bin/archon-roles",
		"bin/merge-json",
		"bin/manager-skills",
		"bin/factory",
		"bin/landing-branch",
		"bin/missing-model-roles",
		"bin/herdr-default-guard",
		"bin/pm-find-manager",
		"bin/pm-pane",
		"bin/protected-target",
		"project-manager/em",
		"project-manager/em.md",
		"project-manager/eo.md",
		"project-manager/shared.md",
		"project-manager/skill-args.sh",
		"project-manager/start",
		"project-manager/status-check.md",
	]);
	fs.mkdirSync(path.join(factory, "pm-agent"), { recursive: true });
	// Install links the Managers' folder's chains.json to the Mac-wide Chains file
	// the Profile names (scripts/install.sh), and start's EM routes on that file
	// until a pane file of its own exists: mirror the link, so em's blocked-start
	// check reads the same file the harness wrote above (fac-as77.29.3).
	fs.symlinkSync(path.join(home, ".config", "factory", "chains.json"), path.join(factory, "pm-agent", "chains.json"));
	const em = path.join(factory, "project-manager", "em");

	const pi = path.join(bin, "pi");
	fs.writeFileSync(
		pi,
		`#!/bin/sh
{
	printf 'cwd=%s\\n' "$PWD"
	printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
	printf 'env.FACTORY_PM_BRANCH=%s\\n' "\${FACTORY_PM_BRANCH-<unset>}"
	printf 'env.FACTORY_EM_EPIC=%s\\n' "\${FACTORY_EM_EPIC-<unset>}"
	printf 'env.FACTORY_EO_EPIC=%s\\n' "\${FACTORY_EO_EPIC-<unset>}"
	printf 'env.ARCHON_HOME=%s\\n' "\${ARCHON_HOME-<unset>}"
	printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
	printf 'env.FACTORY_CHECK=%s\\n' "\${FACTORY_CHECK-<unset>}"
	printf 'env.PM_MODEL=%s\\n' "\${PM_MODEL-<unset>}"
	printf 'env.WORKSPACE=%s\\n' "\${WORKSPACE-<unset>}"
	printf 'env.PI_HERDR_DING_HOLD_COMMAND=%s\\n' "\${PI_HERDR_DING_HOLD_COMMAND-<unset>}"
	for arg in "$@"; do printf 'argb64=%s\\n' "$(printf '%s' "$arg" | base64 | tr -d '\\n')"; done
} > "$CAPTURE"
session_arg=
prev_arg=
for arg in "$@"; do
	if [ "$prev_arg" = --session ]; then session_arg=$arg; fi
	prev_arg=$arg
done
# The session is settled before this pane counts as running: a --session pi cannot
# resolve makes it exit 1 before running, so no mark is made and em's wait for a
# running pi in the pane fails, as it does against real pi.
if ! python3 "$STUB_SESSION_PY" "$PI_CODING_AGENT_DIR" "$PWD" "\${STUB_SESSION_MODE:-started}" "$session_arg" >/dev/null; then
	exit 1
fi
# Running in the pane, as a real pi is while it stays open: the stand-in herdr lists this
# pane as pi's only once this mark is here, and a crashed pi never makes it (fac-as77.29.5).
if [ "\${STUB_SESSION_MODE:-started}" != crashed ]; then touch "$PI_RUNNING_MARKER" 2>/dev/null || true; fi
[ "\${STUB_SESSION_MODE:-started}" = crashed ] && exit 1
exit 0
`,
	);
	const herdr = path.join(bin, "herdr");
	fs.writeFileSync(
		herdr,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
	"pane list")
		# Each new pane joins the list as pi's once the stand-in pi runs in it, under the name
		# start renamed it to, kept in the pane state folder under its pane id; before that
		# (and when pi crashed there) no such pane runs. A tab create or pane split clears
		# its new pane's state first, as a fresh herdr pane has run nothing yet.
		PANE_STATE_DIR="$PANE_STATE_DIR" HERDR_PANES="\${HERDR_PANES:-[]}" python3 -c '
import json, os
panes = json.loads(os.environ.get("HERDR_PANES") or "[]")
state = os.environ.get("PANE_STATE_DIR", "")
if state and os.path.isdir(state):
    for name in sorted(os.listdir(state)):
        if not name.endswith(".running"):
            continue
        stem = name[: -len(".running")]
        pane_id = stem.replace("_", ":", 1)
        label_file = os.path.join(state, stem + ".label")
        label = open(label_file).read() if os.path.exists(label_file) else "em-repo-fac-123"
        panes.append({"label": label, "agent": "pi", "pane_id": pane_id, "workspace_id": "w1", "tab_id": "w1:t9"})
print(json.dumps({"result": {"panes": panes}}))
'
		;;
	"pane rename")
		mkdir -p "$PANE_STATE_DIR" 2>/dev/null || true
		printf '%s' "$4" > "$PANE_STATE_DIR/$(printf '%s' "$3" | tr ':' '_').label" 2>/dev/null || true
		;;
	"workspace list")
		printf '{"result":{"workspaces":%s}}\\n' "\${HERDR_WORKSPACES:-[]}"
		;;
	"pane get")
		printf '{"result":{"pane":{"pane_id":"%s","workspace_id":"w1","tab_id":"w1:t1","label":"pm-repo"}}}\n' "$3"
		;;
	"tab create")
		prev=""
		for arg in "$@"; do
			if [ "$prev" = --cwd ]; then printf '%s' "$arg" > "$TAB_CWD"; fi
			prev=$arg
		done
		mkdir -p "$PANE_STATE_DIR" 2>/dev/null || true
		rm -f "$PANE_STATE_DIR/w1_p9.running" "$PANE_STATE_DIR/w1_p9.label" 2>/dev/null || true
		printf '{"result":{"tab":{"tab_id":"w1:t9"},"root_pane":{"pane_id":"w1:p9"}}}\\n'
		;;
	"pane split")
		prev=""
		for arg in "$@"; do
			if [ "$prev" = --cwd ]; then printf '%s' "$arg" > "$TAB_CWD"; fi
			prev=$arg
		done
		mkdir -p "$PANE_STATE_DIR" 2>/dev/null || true
		split_count=0
		[ -f "$PANE_STATE_DIR/split-count" ] && split_count=$(cat "$PANE_STATE_DIR/split-count")
		split_count=$((split_count + 1))
		printf '%s' "$split_count" > "$PANE_STATE_DIR/split-count"
		split_pane="w1:p$((9 + split_count))"
		rm -f "$PANE_STATE_DIR/$(printf '%s' "$split_pane" | tr ':' '_').running" "$PANE_STATE_DIR/$(printf '%s' "$split_pane" | tr ':' '_').label" 2>/dev/null || true
		printf '{"result":{"pane":{"pane_id":"%s","workspace_id":"w1","tab_id":"w1:t9"}}}\\n' "$split_pane"
		;;
	"pane read")
		printf '%s\n' "\${HERDR_PANE_READ:-nothing showing}"
		;;
	"pane run")
		pane=$3
		shift 3
		cd "$(cat "$TAB_CWD")" || exit 1
		mkdir -p "$PANE_STATE_DIR" 2>/dev/null || true
		HERDR_ENV=1 HERDR_PANE_ID=$pane HERDR_WORKSPACE_ID=w1 PI_RUNNING_MARKER="$PANE_STATE_DIR/$(printf '%s' "$pane" | tr ':' '_').running" sh -c "$*"
		;;
esac
exit 0
`,
	);
	const bd = path.join(bin, "bd");
	fs.writeFileSync(
		bd,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$BD_LOG"
case "$1" in
	show) cat "$BD_SHOW" ;;
	update)
		# A label added or removed stands for the next call, as a real bd store
		# keeps it: em reads the Epic's labels again on a restart, so the mark
		# an opening writes must be there for that restart to read.
		BD_SHOW="$BD_SHOW" python3 -c '
import json, os, sys
path = os.environ["BD_SHOW"]
try:
    data = json.load(open(path, encoding="utf8"))
except Exception:
    sys.exit(0)
bead = data[0] if isinstance(data, list) and data else data
if not isinstance(bead, dict):
    sys.exit(0)
labels = bead.get("labels")
if not isinstance(labels, list):
    labels = []
    bead["labels"] = labels
args = sys.argv[1:]
for i, arg in enumerate(args[:-1]):
    if arg == "--add-label" and args[i + 1] not in labels:
        labels.append(args[i + 1])
    elif arg == "--remove-label" and args[i + 1] in labels:
        labels.remove(args[i + 1])
with open(path, "w", encoding="utf8") as f:
    f.write(json.dumps(data) + "\\n")
' "$@" ;;
esac
exit 0
`,
	);
	fs.chmodSync(pi, 0o755);
	fs.chmodSync(herdr, 0o755);
	fs.chmodSync(bd, 0o755);

	const baseEnv: NodeJS.ProcessEnv = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !key.startsWith("HERDR_")),
	);

	delete baseEnv.FACTORY_CHECK;
	// The Manager launch variables name the calling shell's own Manager: a test
	// that means an Epic Manager or Owner names them itself, over this base.
	stripManagerLaunchEnv(baseEnv);
	// A Run's shell names its Run; start and em refuse the default herdr server there, and a
	// test reads the launcher with the stand-in herdr, not the Run that runs it (fac-as77.54).
	delete baseEnv.ARTIFACTS_DIR;
	delete baseEnv.WORKFLOW_ID;
	// The calling shell's live Archon home and Notice file never reach em or the
	// pane it starts start in: the scratch home below is the one a registration
	// from that start reaches, and start names the scratch pane's Notice file
	// itself (fac-as77.41.1).
	delete baseEnv.ARCHON_HOME;
	delete baseEnv.FACTORY_NOTICES_FILE;
	delete baseEnv.WORKSPACE;
	delete baseEnv.PI_HERDR_DING_HOLD_COMMAND;
	delete baseEnv.PM_MODEL;
	delete baseEnv.EM_MODEL;
	delete baseEnv.EO_MODEL;
	let count = 0;

	const pmPane = { label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" };

	type RunOptions = {
		env?: Record<string, string>;
		args?: Array<string>;
		cwd?: string;
	};

	function run({ env = {}, args = ["fac-123"], cwd = repo }: RunOptions = {}): Result {
		const capture = path.join(root, `capture-${++count}`);
		// This run's own running-mark, so a pi an earlier run started in the new pane cannot
		// make this run's pane look running before its own pi has started there.
		const runningMarker = `${capture}.running`;

		const result = spawnSync(em, args, {
			cwd,
			encoding: "utf8",
			env: {
				...baseEnv,
				HOME: home,
				PATH: `${bin}:${process.env.PATH}`,
				CAPTURE: capture,
				HERDR_LOG: herdrLog,
				TAB_CWD: path.join(root, "tab-cwd"),
				BD_LOG: bdLog,
				BD_SHOW: bdShow,
				ARCHON_LOG: archonLog,
				// The scratch Archon home the Profile names and the stand-in Archon
				// sits under, named here too so no inherited live home stands when
				// a Profile names none (fac-as77.41.1).
				ARCHON_HOME: path.join(home, ".local", "share", "factory", "archon"),
				// The calling shell names a Managers' folder start does not use:
				// start replaces it with <factory>/pm-agent, so em must watch
				// that folder too, never this one.
				PI_CODING_AGENT_DIR: path.join(root, "caller-pm-agent"),
				STUB_SESSION_PY: sessionStub,
				STUB_SESSION_MODE: fixture.sessionMode,
				PI_RUNNING_MARKER: runningMarker,
				PANE_STATE_DIR: path.join(root, "pane-state"),
				// A real pi pane does not end on the line pi stopped at: a trust
				// question sits above its options, a hint and pi's footer, so the
				// stall sentence must reach the question, not only the last line.
				HERDR_PANE_READ: "Trust project folder?\nYes\nNo\n↑160 ↓62k … claude-opus-5-5 • high",
				HERDR_ENV: "1",
				HERDR_PANE_ID: "w1:p1",
				HERDR_PANES: JSON.stringify([pmPane]),
				...env,
			},
		});

		return { status: result.status, stdout: result.stdout, stderr: result.stderr, capture };
	}

	const worktree = path.join(home, ".local", "share", "factory", "epics", "repo", "fac-123");

	return { home, repo, remote, herdrLog, bdLog, archonLog, mainTip, developTip, landingTip, worktree, factory, paneState: path.join(root, "pane-state"), run, logLines };
}

/** Stops the stand-in pi in a pane, as its pane holding no agent when pi there has stopped:
the pane keeps its name in the state folder, but herdr no longer lists it as pi's, so a
second em restarts its Manager in a new tab instead of jumping to the running one. */
function stopPane(h: ReturnType<typeof makeHarness>, paneId: string): void {
	fs.rmSync(path.join(h.paneState, `${paneId.replace(":", "_")}.running`));
}

/** The run options for em typed in the Epic Owner's own pane: its worktree as the folder,
the Owner's Epic and the branch that worktree stands on in its environment (read fresh,
as the Owner's shell carries the branch em opened it on), and its pane, tab and workspace
as herdr names them in the tab em opened. Call it only after an opening run has made
the worktree. */
function ownerRun(h: ReturnType<typeof makeHarness>) {
	return {
		cwd: h.worktree,
		env: { FACTORY_EO_EPIC: "fac-123", FACTORY_PM_BRANCH: git(h.worktree, "branch", "--show-current"), HERDR_PANE_ID: "w1:p9", HERDR_TAB_ID: "w1:t9", HERDR_WORKSPACE_ID: "w1" },
	};
}

/** Opens the Epic, so its Owner starts, then runs em as that Owner so the Epic Manager starts below it. Both runs must end well; the Epic Manager's run comes back. */
function startEpicManagerBelowOwner(h: ReturnType<typeof makeHarness>) {
	const opened = h.run();
	assert.equal(opened.status, 0, opened.stderr);
	const started = h.run(ownerRun(h));
	assert.equal(started.status, 0, started.stderr);

	return started;
}

/** Points origin at a folder that is not there, so fetching it fails, as a dropped connection or an expired sign-in makes it fail (fac-as77.71.1). */
function breakOriginFetch(repo: string): void {
	git(repo, "remote", "set-url", "origin", path.join(path.dirname(repo), "no-such-remote.git"));
}

/** The one em: sentence in a run's stderr, asserted to be the only em: line there. */
function oneEmSentence(stderr: string): string {
	const lines = stderr.trim().split("\n").filter((line) => line.startsWith("em:"));
	assert.equal(lines.length, 1, `one plain sentence says so: ${stderr}`);

	return lines[0];
}

function assertEmMadeNothing(h: ReturnType<typeof makeHarness>, landingBefore: string, followsBefore: string): void {
	assert.ok(!fs.existsSync(h.worktree), "no Epic worktree is made");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 0, "no tab opens");
	assert.ok(!h.logLines(h.bdLog).some((line) => line.includes("--add-label")), "the Epic is not labelled with a new branch");
	assert.ok(!git(h.repo, "branch", "--format=%(refname:short)").split("\n").includes("fac-123-build-the-epic-manager"), "no Epic branch is made");
	assert.equal(remoteRef(h.remote, "refs/heads/owner/poc"), landingBefore, "the landing branch is unmoved");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), followsBefore, "the followed branch's ref never moves");
	const worktrees = git(h.repo, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree "));
	assert.equal(worktrees.length, 1, "no temporary merge worktree is left behind");
}

void test("em opens a tab labelled with only the Epic id when it has no short name, prints one line naming the Epic and giving the bd update command, in the project's herdr space and starts the Epic Owner there in the top pane", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const creates = h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create"));
	assert.equal(creates.length, 1, "one tab is opened");
	assert.match(creates[0], /^tab create --workspace w1 /);
	assert.equal(tabLabel(creates[0]), "fac-123", "an Epic with no short_name yet is labelled with only its Epic id, not words from its title (fac-as77.79.1)");
	const warnings = result.stderr.split("\n").filter((line) => line.includes("has no short name"));
	assert.equal(warnings.length, 1, "one line on stderr names the missing short name");
	assert.match(warnings[0], /fac-123 has no short name/, "the line names the Epic");
	assert.match(warnings[0], /its tab and its Runs in archon-bar show only its id/, "the line says its tab and its Runs in archon-bar show only its id");
	assert.match(warnings[0], /bd update fac-123 --set-metadata short_name="\.\.\."/, "the line gives the bd update command that sets a short name");
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["eo-repo-fac-123"], "stdout stays the pane name alone, so the warning line is never mixed into what a caller reads as the pane name");
	assert.match(creates[0], new RegExp(`--cwd ${h.worktree}`));
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Epic Owner starts in its worktree");
	assert.equal(launch.env.FACTORY_PM_AGENT, "eo-repo-fac-123", "the pane keeps the machine name bin/pm-pane routing uses, under a tab labelled with only the Epic id");
});

void test("em opens a tab labelled with exactly the Epic's short_name, with no Epic id, and the pane keeps its machine name", () => {
	const h = makeHarness({ ...standardFixture(), shortName: "GM link" });
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const creates = h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create"));
	assert.equal(creates.length, 1, "one tab is opened");
	assert.match(creates[0], /^tab create --workspace w1 /);
	const label = tabLabel(creates[0]);
	assert.equal(label, "GM link", "the tab label is exactly the Epic's metadata short_name");
	assert.doesNotMatch(label, /fac-123/, "no Epic id is in the tab label");
	assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /has no short name/, "an Epic with a short name prints no line about having none");
	assert.match(creates[0], new RegExp(`--cwd ${h.worktree}`));
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Epic Owner starts in its worktree");
	assert.equal(launch.env.FACTORY_PM_AGENT, "eo-repo-fac-123", "the pane keeps the machine name bin/pm-pane routing uses, under its short-name tab label");
	assert.ok(h.logLines(h.herdrLog).includes("pane rename w1:p9 eo-repo-fac-123"), "the pane is still named eo-<project>-<epic id> as bin/pm-pane gives it");
});

void test("em labels a tab for an Epic with no short_name with only its Epic id, whatever its title, and the pane keeps its machine name", () => {
	const h = makeHarness({ ...standardFixture(), title: "One owner for Run cleanup, and an Epic Manager's Notice reaches its Project Manager" });
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const creates = h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create"));
	assert.equal(creates.length, 1, "one tab is opened");
	const label = tabLabel(creates[0]);
	assert.equal(label, "fac-123", "the label is only the Epic id, never words from its title");
	assert.equal(readLaunch(result.capture).env.FACTORY_PM_AGENT, "eo-repo-fac-123", "the pane keeps the machine name bin/pm-pane routing uses, whatever the tab label reads");
	assert.ok(h.logLines(h.herdrLog).includes("pane rename w1:p9 eo-repo-fac-123"), "the pane is still named eo-<project>-<epic id> as bin/pm-pane gives it");
});

void test("em opens its tab without taking focus, so the person keeps typing where they were", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const creates = h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create"));
	assert.equal(creates.length, 1, "one tab is opened");
	assert.ok(creates[0].includes("--no-focus"), "the tab is created without focus");
	assert.doesNotMatch(creates[0], /(^| )--focus( |$)/, "the tab does not take focus");
});

void test("em starts pi with a first message naming the Epic, so the Epic Owner starts planning instead of sitting idle", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const launch = readLaunch(result.capture);
	const firstMessage = launch.args.find((arg) => arg.includes("get to work")) ?? "";
	assert.equal(
		firstMessage,
		"*Epic fac-123: get to work. Read the Epic with bd show fac-123, then plan it in this worktree: grill, write the Spec and Beads, and start the Epic Manager when they are ready.",
		"pi starts with one first message naming the Epic and telling the Owner to get to work on it, starting with * so a prompt add-on that corrects typing leaves it as written",
	);
});

void test("an Epic Owner started through project-manager/start holds its end-of-turn sound unless its pane has a new Ask", () => {
	// The Owner is a Manager start starts, in its own folder (its Epic's worktree): it
	// carries the same hold command as a Project Manager, factory quiet --project .,
	// which exits nonzero only when this pane has a new Ask waiting on the person that
	// it has not sounded for yet and only while the person is at the computer
	// (fac-as77.6.1, fac-as77.37.2, fac-as77.37.3).
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Epic Owner starts in its worktree");
	assert.equal(launch.env.PI_HERDR_DING_HOLD_COMMAND, "factory quiet --project .");
});

void test("em names the Epic Owner pane eo-<project>-<epic id> in the new tab's top pane", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(
		h.logLines(h.herdrLog).includes("pane rename w1:p9 eo-repo-fac-123"),
		"start renames the new tab's top pane through bin/pm-pane's rule, under the Owner's own name",
	);
	assert.equal(readLaunch(result.capture).env.FACTORY_PM_AGENT, "eo-repo-fac-123");
});

void test("the Epic Owner running em starts the Epic Manager in a pane below it, in the same tab and worktree, on the em Chain", () => {
	const h = makeHarness();
	const opened = h.run();
	assert.equal(opened.status, 0, opened.stderr);
	assert.equal(readLaunch(opened.capture).env.FACTORY_PM_AGENT, "eo-repo-fac-123", "opening the Epic starts its Owner in the top pane");
	const branch = git(h.worktree, "branch", "--show-current");

	const result = h.run(ownerRun(h));

	assert.equal(result.status, 0, result.stderr);
	const lines = h.logLines(h.herdrLog);
	assert.ok(lines.includes(`pane split w1:p9 --direction down --cwd ${h.worktree} --no-focus`), "the Epic Manager starts in a pane split below the Owner's top pane");
	assert.equal(lines.filter((line) => line.startsWith("tab create")).length, 1, "no second tab opens: the Epic Manager stands in the Owner's tab");
	assert.ok(lines.includes("pane rename w1:p10 em-repo-fac-123"), "the pane below is named em-<project>-<epic id> through bin/pm-pane");
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["em-repo-fac-123"], "em prints the Epic Manager's pane name, as it prints the Owner's when it opens an Epic");
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Epic Manager starts in the same worktree as its Owner");
	assert.equal(launch.env.FACTORY_PM_AGENT, "em-repo-fac-123");
	assert.equal(launch.env.FACTORY_EM_EPIC, "fac-123", "the pane below is the Epic Manager for this Epic");
	assert.equal(launch.env.FACTORY_EO_EPIC, "<unset>", "the Epic Manager's shell carries no Owner Epic");
	assert.equal(launch.env.FACTORY_PM_BRANCH, branch);
	assert.equal(launch.env.PM_MODEL, "chain/em", "with no EM_MODEL in the Profile, the Epic Manager starts on chain/em, under its Owner on chain/eo");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/em"]);
	const firstMessage = launch.args.find((arg) => arg.includes("get to work")) ?? "";
	assert.equal(firstMessage, "*Epic fac-123: get to work. Read the Epic with bd show fac-123, then build its Beads in this worktree.", "pi starts with one first message naming the Epic and telling the EM to get to work on it");
	const sharedAt = launch.args.indexOf(fs.realpathSync(path.join(h.factory, "project-manager", "shared.md")));
	assert.ok(sharedAt >= 0, "the shared rules file is appended first");
	const emFile = launch.args[sharedAt + 2] ?? "";
	assert.match(emFile, /Epic Manager for Epic fac-123/, "the Epic Manager file naming the Epic follows the shared file");
	assert.match(emFile, /You only build/, "the Epic Manager file the EM actually starts with limits it to building");
});

/** The role file a lead's start appended to its system prompt: the text after the shared rules file. */
function appendedRoleFile(h: ReturnType<typeof makeHarness>, launch: Launch): string {
	const sharedAt = launch.args.indexOf(fs.realpathSync(path.join(h.factory, "project-manager", "shared.md")));
	assert.ok(sharedAt >= 0, "the shared rules file is appended before the role file");

	return launch.args[sharedAt + 2] ?? "";
}

void test("start fills <epic branch> in line 1 of the Epic Manager and Epic Owner files and leaves step 10's <branch> as written", () => {
	const h = makeHarness();
	const opened = h.run();
	assert.equal(opened.status, 0, opened.stderr);
	const eoFile = appendedRoleFile(h, readLaunch(opened.capture));
	const eoFirstLine = eoFile.split("\n")[0] ?? "";
	assert.match(eoFirstLine, /You are the Epic Owner for Epic fac-123/, "the rendered Owner file's line 1 names its Epic");
	assert.match(eoFirstLine, /on its branch, fac-123-build-the-epic-manager/, "the rendered Owner file's line 1 names the Epic's branch, filled in for its <epic branch> placeholder");

	const started = h.run(ownerRun(h));
	assert.equal(started.status, 0, started.stderr);
	const emFile = appendedRoleFile(h, readLaunch(started.capture));
	const emFirstLine = emFile.split("\n")[0] ?? "";
	assert.match(emFirstLine, /You are the Epic Manager for Epic fac-123/, "the rendered Epic Manager file's line 1 names its Epic");
	assert.match(emFirstLine, /on its branch, fac-123-build-the-epic-manager/, "the rendered Epic Manager file's line 1 names the Epic's branch, filled in for its <epic branch> placeholder");
	assert.match(emFile, /archon complete --force <branch>/, "step 10 keeps <branch> as written, for the Run's own branch, not the Epic's");
});

void test("the Epic Owner running em a second time starts no second Epic Manager", () => {
	const h = makeHarness();
	const opened = h.run();
	assert.equal(opened.status, 0, opened.stderr);
	const ownerRunOptions = ownerRun(h);
	const first = h.run(ownerRunOptions);
	assert.equal(first.status, 0, first.stderr);

	const second = h.run(ownerRunOptions);

	assert.equal(second.status, 0, second.stderr);
	assert.ok(!fs.existsSync(second.capture), "no second pi starts in a second pane below the Owner");
	const lines = h.logLines(h.herdrLog);
	assert.equal(lines.filter((line) => line.startsWith("pane split")).length, 1, "the second run splits no second pane");
	assert.equal(lines.filter((line) => line.startsWith("tab create")).length, 1, "the second run opens no tab");
	assert.deepEqual(second.stdout.trim().split("\n").filter(Boolean), ["em-repo-fac-123"], "the second run still prints the running Epic Manager's pane name");
});

void test("em cuts a new Epic branch from develop, pushes it, and labels the Epic with it", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "fac-123-build-the-epic-manager");
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.developTip, "the branch is cut from develop");
	assert.ok(fs.existsSync(path.join(h.worktree, "dev.txt")), "develop's work is in the worktree");

	const pushed = execFileSync("git", ["--git-dir", h.remote, "rev-parse", "refs/heads/fac-123-build-the-epic-manager"], {
		encoding: "utf8",
	}).trim();

	assert.equal(pushed, h.developTip, "the new branch is pushed to the remote");
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("update fac-123") && line.includes("--add-label epic-branch:fac-123-build-the-epic-manager")),
		"the Epic carries its branch label",
	);
});

void test("em labels a new Epic epic-owner when it opens it with its Epic Owner, so a later restart can tell it from an Epic opened before Owners existed", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("update fac-123") && line.includes("--add-label epic-owner")),
		"the Epic opened with an Owner is labelled epic-owner, beside its epic-branch label",
	);
});

void test("em cuts the Epic branch from main when the project has no develop", () => {
	const h = makeHarness(noDevelopFixture());
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "fac-123-build-the-epic-manager");
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.mainTip, "the branch is cut from main");
	assert.ok(!fs.existsSync(path.join(h.worktree, "dev.txt")));
});

void test("em cuts a new Epic branch from the project's landing branch origin tip when the project names one", () => {
	const h = makeHarness(landingFixture());
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "fac-123-build-the-epic-manager");
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.landingTip, "the branch is cut from the landing branch's origin tip, not develop");
	assert.ok(fs.existsSync(path.join(h.worktree, "landing.txt")), "the landing branch's work is in the worktree");

	const pushed = execFileSync("git", ["--git-dir", h.remote, "rev-parse", "refs/heads/fac-123-build-the-epic-manager"], {
		encoding: "utf8",
	}).trim();

	assert.equal(pushed, h.landingTip, "the new branch is pushed at the landing branch tip");
});

void test("em cuts from develop when the project's landing branch setting is empty", () => {
	const h = makeHarness(emptyLandingSettingFixture());
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.developTip, "an empty FACTORY_LANDING_BRANCH names none, so develop is the base as today");
});

void test("em refuses a landing branch the Profile protects, by name, before any worktree, branch or label is made", () => {
	const h = makeHarness(protectedLandingFixture());
	const landingOnRemote = execFileSync("git", ["--git-dir", h.remote, "rev-parse", "refs/heads/owner/poc"], { encoding: "utf8" }).trim();
	const result = h.run();

	assert.notEqual(result.status, 0, "a protected landing branch is refused");
	assert.match(result.stderr, /owner\/poc/, "the refusal names the landing branch");
	assert.match(result.stderr, /PROTECTED_TARGETS/, "the refusal names the setting that protects it");
	assert.ok(!fs.existsSync(h.worktree), "no worktree is made");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 0, "no tab opens");
	assert.ok(!h.logLines(h.bdLog).some((line) => line.includes("--add-label")), "the Epic is not labelled with a new branch");
	const remoteBranches = execFileSync("git", ["--git-dir", h.remote, "branch", "--format=%(refname:short)"], { encoding: "utf8" });
	assert.ok(!remoteBranches.includes("fac-123-"), "no Epic branch reaches the remote");
	assert.equal(
		execFileSync("git", ["--git-dir", h.remote, "rev-parse", "refs/heads/owner/poc"], { encoding: "utf8" }).trim(),
		landingOnRemote,
		"the landing branch on the remote does not move",
	);
});

void test("em uses the last PROTECTED_TARGETS assignment in the Profile when judging its landing branch", () => {
	const h = makeHarness({
		...landingFixture(),
		profileLines: profileLines('PROTECTED_TARGETS="repo:owner/poc"', 'PROTECTED_TARGETS="repo:develop"'),
	});

	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.landingTip, "the later PROTECTED_TARGETS line protects develop, not the landing branch, so the Epic branch is cut from owner/poc");
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("--add-label epic-branch:fac-123-build-the-epic-manager")),
		"the Epic is labelled with its new branch",
	);
});

void test("em merges the followed branch into the landing branch and cuts the new Epic branch from the merged result", () => {
	const h = makeHarness(followedLandingFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const head = git(h.worktree, "rev-parse", "HEAD");
	assert.ok(isAncestor(h.worktree, followsBefore, "HEAD"), "the new Epic branch contains the followed branch's tip");
	assert.ok(isAncestor(h.worktree, landingBefore, "HEAD"), "the new Epic branch contains the landing branch's own tip");
	const parents = git(h.worktree, "rev-list", "--parents", "-n", "1", "HEAD").split(/\s+/).slice(1).sort();
	assert.deepEqual(parents, [followsBefore, landingBefore].sort(), "the landing branch's new tip is a merge commit of its own tip and the followed tip");
	assert.equal(remoteRef(h.remote, "refs/heads/owner/poc"), head, "the landing branch was pushed at the merged result the Epic branch was cut from");
	assert.notEqual(head, landingBefore, "the landing branch moved by the merge");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), followsBefore, "the followed branch's ref never moves");
	assert.ok(fs.existsSync(path.join(h.worktree, "dev.txt")), "the followed branch's work is in the Epic worktree");
	assert.ok(fs.existsSync(path.join(h.worktree, "landing.txt")), "the landing branch's own work is in the Epic worktree");
});

void test("em does not push a landing branch that already contains the branch it follows", () => {
	const h = makeHarness(landingContainsFollowsFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	assert.ok(isAncestor(h.repo, followsBefore, landingBefore), "the setup landing branch already contains the followed branch");
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), landingBefore, "the Epic branch is cut from the landing branch as it stood");
	assert.equal(remoteRef(h.remote, "refs/heads/owner/poc"), landingBefore, "the landing branch is not pushed, so its ref does not move");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), followsBefore, "the followed branch's ref never moves");
});

void test("em merges a followed branch the Profile protects, reading it and never moving it", () => {
	const h = makeHarness(protectedFollowsFixture());
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(isAncestor(h.worktree, followsBefore, "HEAD"), "the Epic branch still contains the protected followed branch's tip");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), followsBefore, "the protected followed branch's ref never moves");
	assert.equal(git(h.repo, "rev-parse", "develop"), followsBefore, "the followed branch's local ref never moves either");
});

void test("em reads no followed branch for a project that names no landing branch", () => {
	const h = makeHarness(existingWithFollowsFixture());
	const developBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), h.developTip, "the Epic branch is cut from develop exactly as a project naming no followed branch is");
	assert.ok(!fs.existsSync(path.join(h.worktree, "feature.txt")), "the followed branch's work is not merged into develop");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), developBefore, "develop is not pushed");
});

void test("em adopting a branch merges nothing into the landing branch", () => {
	const h = makeHarness(landingWithExistingFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run({ args: ["fac-123", "--branch", "feature-already-under-way"] });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "feature-already-under-way", "the named branch is adopted");
	assert.equal(remoteRef(h.remote, "refs/heads/owner/poc"), landingBefore, "the landing branch is unmoved and unpushed");
	assert.ok(!isAncestor(h.repo, followsBefore, landingBefore), "the followed branch was not merged into the landing branch");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), followsBefore, "the followed branch's ref never moves");
});

void test("em restarting on a standing worktree merges nothing, though the followed branch has moved", () => {
	const h = makeHarness(followedLandingFixture());
	const first = h.run();
	assert.equal(first.status, 0, first.stderr);
	const landingTipAfterFirst = remoteRef(h.remote, "refs/heads/owner/poc");
	const epicHead = git(h.worktree, "rev-parse", "HEAD");
	// The followed branch moves after the first start, the way develop moves
	// while an Epic Manager stands stopped on its worktree.
	git(h.repo, "checkout", "-q", "develop");
	fs.writeFileSync(path.join(h.repo, "later.txt"), "later develop work\n");
	git(h.repo, "add", "later.txt");
	git(h.repo, "commit", "-q", "-m", "later develop work");
	const laterFollowsTip = git(h.repo, "rev-parse", "HEAD");
	git(h.repo, "push", "-q", "origin", "develop");
	git(h.repo, "checkout", "-q", "main");
	stopPane(h, "w1:p9");

	const second = h.run();

	assert.equal(second.status, 0, second.stderr);
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), epicHead, "the standing worktree leads the same Epic branch");
	assert.equal(remoteRef(h.remote, "refs/heads/owner/poc"), landingTipAfterFirst, "the landing branch is unmoved and unpushed on the restart");
	assert.ok(!isAncestor(h.repo, laterFollowsTip, landingTipAfterFirst), "the followed branch's new tip was not merged on the restart");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), laterFollowsTip, "the followed branch's ref is where the setup pushed it, unmoved by em");
});

void test("em ends in one sentence naming the conflicting paths when merging the followed branch conflicts, and makes nothing", () => {
	const h = makeHarness(conflictingFollowsFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run();

	assert.notEqual(result.status, 0, "a conflicting merge ends em");
	const sentence = oneEmSentence(result.stderr);
	assert.match(sentence, /shared\.txt/, "the sentence names the conflicting path");
	assert.match(sentence, /develop/, "the sentence names the followed branch");
	assert.match(sentence, /owner\/poc/, "the sentence names the landing branch");
	assertEmMadeNothing(h, landingBefore, followsBefore);
});

void test("em ends in one sentence naming origin's refusal when the landing branch push is refused, and makes nothing", () => {
	const h = makeHarness(refusedLandingPushFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	const result = h.run();

	assert.notEqual(result.status, 0, "a refused landing push ends em");
	const sentence = oneEmSentence(result.stderr);
	assert.match(sentence, /refused/, "the sentence says origin refused the push");
	assert.match(sentence, /owner\/poc/, "the sentence names the landing branch");
	assert.match(sentence, /develop/, "the sentence names the followed branch");
	assertEmMadeNothing(h, landingBefore, followsBefore);
});

void test("em refuses to start a new Epic when origin cannot be fetched, making nothing and moving no branch", () => {
	const h = makeHarness();
	const developBefore = remoteRef(h.remote, "refs/heads/develop");
	const mainBefore = remoteRef(h.remote, "refs/heads/main");
	breakOriginFetch(h.repo);
	const result = h.run();

	assert.notEqual(result.status, 0, "a new Epic is refused when origin cannot be fetched");
	const sentence = oneEmSentence(result.stderr);
	assert.match(sentence, /repo/, "the sentence names the project");
	assert.match(sentence, /origin could not be fetched/, "the sentence says origin could not be fetched");
	assert.ok(!fs.existsSync(h.worktree), "no Epic worktree is made");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 0, "no tab opens");
	assert.ok(!h.logLines(h.bdLog).some((line) => line.includes("--add-label")), "the Epic is not labelled with a new branch");
	assert.ok(!git(h.repo, "branch", "--format=%(refname:short)").split("\n").includes("fac-123-build-the-epic-manager"), "no Epic branch is made");
	assert.equal(remoteRef(h.remote, "refs/heads/develop"), developBefore, "the landing branch is unmoved");
	assert.equal(remoteRef(h.remote, "refs/heads/main"), mainBefore, "no other branch moves");
});

void test("em refuses a new Epic when origin cannot be fetched and a landing branch follows another, merging nothing into the landing branch", () => {
	const h = makeHarness(followedLandingFixture());
	const landingBefore = remoteRef(h.remote, "refs/heads/owner/poc");
	const followsBefore = remoteRef(h.remote, "refs/heads/develop");
	breakOriginFetch(h.repo);
	const result = h.run();

	assert.notEqual(result.status, 0, "a new Epic is refused when origin cannot be fetched");
	const sentence = oneEmSentence(result.stderr);
	assert.match(sentence, /repo/, "the sentence names the project");
	assert.match(sentence, /origin could not be fetched/, "the sentence says origin could not be fetched");
	assertEmMadeNothing(h, landingBefore, followsBefore);
});

void test("em restarting on a standing worktree still starts when origin cannot be fetched", () => {
	const h = makeHarness();
	const first = h.run();
	assert.equal(first.status, 0, first.stderr);
	const branch = git(h.worktree, "branch", "--show-current");
	const head = git(h.worktree, "rev-parse", "HEAD");
	breakOriginFetch(h.repo);
	stopPane(h, "w1:p9");

	const second = h.run();

	assert.equal(second.status, 0, second.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), branch, "the standing worktree leads the same Epic branch");
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), head, "no new branch was cut and no commit moved");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 2, "a new tab opens for the restarted Epic Owner");
	assert.equal(readLaunch(second.capture).env.FACTORY_PM_BRANCH, branch, "the Epic Owner starts on the branch its worktree stands on");
});

void test("em adopting a named branch still starts when origin cannot be fetched", () => {
	const h = makeHarness(existingBranchFixture());
	breakOriginFetch(h.repo);
	const result = h.run({ args: ["fac-123", "--branch", "feature-already-under-way"] });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "feature-already-under-way", "the named branch is adopted");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 1, "a tab opens for the EM");
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("--add-label epic-branch:feature-already-under-way")),
		"the Epic is labelled with the adopted branch",
	);
	assert.equal(readLaunch(result.capture).env.FACTORY_PM_BRANCH, "feature-already-under-way", "the Epic Owner starts on the adopted branch");
});

void test("em --branch adopts the existing branch instead of cutting one", () => {
	const h = makeHarness(existingBranchFixture());
	const result = h.run({ args: ["fac-123", "--branch", "feature-already-under-way"] });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "feature-already-under-way");
	assert.ok(fs.existsSync(path.join(h.worktree, "feature.txt")), "the adopted branch's work is in the worktree");
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("--add-label epic-branch:feature-already-under-way")),
		"the Epic is labelled with the adopted branch",
	);
	const branches = execFileSync("git", ["--git-dir", h.remote, "branch", "--format=%(refname:short)"], { encoding: "utf8" });
	assert.ok(!branches.includes("fac-123-"), "no new Epic branch was cut");
});

void test("the Epic Owner's environment carries the Epic branch, the Epic id, the linked .env and the eo role's model, with the shared file and the Owner file", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const launch = readLaunch(result.capture);
	assert.equal(launch.env.FACTORY_PM_BRANCH, "fac-123-build-the-epic-manager");
	assert.equal(launch.env.FACTORY_EO_EPIC, "fac-123");
	assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "the Owner's shell carries no EM Epic: it is no Epic Manager");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/eo"], "with no EO_MODEL in the Profile, the Owner starts on chain/eo, never on the PM_MODEL the Profile names for a Project Manager");
	assert.equal(launch.env.PM_MODEL, "chain/eo", "the Owner's model rides as PM_MODEL, as the Epic Manager's does under its own name");
	assert.equal(launch.env.WORKSPACE, "<unset>", "the old workspace key is not named: the archon wrapper adds --base from FACTORY_PM_BRANCH alone");
	assert.equal(
		launch.env.ARCHON_HOME,
		path.join(h.home, ".local", "share", "factory", "archon"),
		"the Owner carries the scratch Archon home, where its registration goes, never the calling shell's live one",
	);
	assert.equal(
		launch.env.FACTORY_NOTICES_FILE,
		path.join(h.home, ".local", "share", "factory", "notices", "eo-repo-fac-123.md"),
		"the Owner's Notice file is its scratch pane's, never an inherited live one",
	);
	assert.ok(
		h.logLines(h.archonLog).some((line) => line.includes("workflow run factory-register")),
		"the Owner's start registers its repo with the scratch Archon stand-in",
	);
	const link = path.join(h.worktree, ".archon", ".env");
	assert.ok(fs.lstatSync(link).isSymbolicLink(), "the project's .env is linked into the worktree, not copied");
	assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(h.repo, ".archon", ".env")));
	assert.equal(launch.env.FACTORY_CHECK, "make-check", "the linked settings reach the Owner");
	const sharedAt = launch.args.indexOf(fs.realpathSync(path.join(h.factory, "project-manager", "shared.md")));
	assert.ok(sharedAt >= 0, "the shared rules file is appended first");
	const eoFile = launch.args[sharedAt + 2] ?? "";
	assert.match(eoFile, /Epic Owner for Epic fac-123/, "the Owner file naming the Epic follows the shared file");
	assert.match(eoFile, /on its branch, fac-123-build-the-epic-manager/, "the Owner file names the branch it leads, filled in for its <epic branch> placeholder");
	assert.doesNotMatch(eoFile, /<epic id>|<epic branch>|<branch>/, "no placeholder is left for the Owner to read as its Epic or branch");
	assert.match(eoFile, /Grill the Human/, "the Owner file the Owner actually starts with says it grills");
	assert.match(eoFile, /Write the Spec/, "the Owner file says it writes the Spec");
	assert.match(eoFile, /Check overlap before splitting/, "the Owner file says it checks overlap with every other open Epic before splitting into Beads");
	assert.match(eoFile, /running `em fac-123` in this pane/, "the Owner file names the one command that starts its Epic Manager below it, filled in for its <epic id> placeholder");
	assert.equal(launch.args[sharedAt + 4], fs.realpathSync(path.join(h.factory, "GLOSSARY.md")), "the glossary follows the role file, and nothing else of the Managers' instructions is given");
	assert.ok(!launch.args.some((arg) => arg.endsWith("instructions.md") || arg.endsWith("em.md")), "the Owner is given neither the Project Manager file nor the Epic Manager file");
});

/** Every skill a Manager can load, by the name pi loads it under: the Factory's ten and Archon's archon-cli. */
const everyManagerSkill = ["archon-cli", "codebase-design", "gm-council", "grilling", "record-demo", "report-factory-fault", "setup", "tdd", "to-beads", "to-spec", "wayfinder"];

/** Writes a SKILL.md for every skill a Manager can load into a scratch Factory's Managers'
folder, so a start there loads only its own role's skills and pi discovers no others. */
function writeEveryManagerSkill(factory: string): void {
	for (const name of everyManagerSkill) {
		const dir = path.join(factory, "pm-agent", "skills", name);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
	}
}

void test("an Epic Owner loads the Project Manager's skills from the Managers' pi folder, and pi discovers no others", () => {
	const h = makeHarness();

	writeEveryManagerSkill(h.factory);

	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	const launch = readLaunch(result.capture);
	assert.ok(launch.args.includes("--no-skills"), "pi discovers no skill the launcher did not name");
	const skillsFolder = path.join(h.factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["codebase-design", "grilling", "report-factory-fault", "to-beads", "to-spec", "wayfinder"].map((name) => fs.realpathSync(path.join(skillsFolder, name))).sort(),
		"the Epic Owner's skills are the Project Manager's planning skills, with report-factory-fault, and no archon-cli, tdd or record-demo",
	);
});

void test("an Epic Manager started below its Epic Owner loads only its own role's skills from the Managers' pi folder, and pi discovers no others", () => {
	const h = makeHarness();

	writeEveryManagerSkill(h.factory);

	const result = startEpicManagerBelowOwner(h);
	const launch = readLaunch(result.capture);
	assert.ok(launch.args.includes("--no-skills"), "pi discovers no skill the launcher did not name");
	const skillsFolder = path.join(h.factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		["archon-cli", "record-demo", "report-factory-fault", "tdd"].map((name) => fs.realpathSync(path.join(skillsFolder, name))).sort(),
		"the Epic Manager's skills are archon-cli, tdd and record-demo, with report-factory-fault, and no grilling, to-spec, to-beads or wayfinder",
	);
});

void test("an Epic Manager still loads the project's own skills from its worktree", () => {
	// The review of the first pass (fac-as77.31.2): --no-skills also turned off the
	// project's own skill discovery, so the beads skill bd init writes to
	// .agents/skills in every project stopped loading in an Epic Manager too. The
	// skill is committed on develop, where em cuts the Epic branch from, so the
	// worktree the EM starts in holds it.
	const h = makeHarness();

	writeEveryManagerSkill(h.factory);

	git(h.repo, "checkout", "-q", "develop");
	writeSkill(path.join(h.repo, ".agents", "skills", "beads"), "beads");
	git(h.repo, "add", ".agents/skills/beads/SKILL.md");
	git(h.repo, "commit", "-q", "-m", "the project's beads skill");
	git(h.repo, "push", "-q", "origin", "develop");
	git(h.repo, "checkout", "-q", "main");

	const result = startEpicManagerBelowOwner(h);
	const launch = readLaunch(result.capture);
	const skillsFolder = path.join(h.factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["archon-cli", "record-demo", "report-factory-fault", "tdd"].map((name) => path.join(skillsFolder, name)),
			path.join(h.worktree, ".agents", "skills", "beads"),
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the worktree's beads skill loads beside archon-cli, tdd, record-demo and report-factory-fault, and no planning skill does",
	);
});

void test("an Epic Manager still loads the skills a pi package ships, from a local package named by a relative path", () => {
	const h = makeHarness();

	writeEveryManagerSkill(h.factory);

	// The Managers' settings name the package by a path relative to the folder
	// whose settings name it, as a person's own local package stands in them.
	const pkgRoot = path.join(h.factory, "local-pkg");
	const pkgSkill = path.join(writeSkill(path.join(pkgRoot, "skills", "pkg-skill"), "pkg-skill"), "SKILL.md");
	fs.writeFileSync(path.join(pkgRoot, "package.json"), `${JSON.stringify({ name: "local-pkg", pi: { skills: ["./skills"] } })}\n`);
	fs.writeFileSync(path.join(h.factory, "pm-agent", "settings.json"), `${JSON.stringify({ packages: ["../local-pkg"] })}\n`);

	const result = startEpicManagerBelowOwner(h);
	const launch = readLaunch(result.capture);
	const skillsFolder = path.join(h.factory, "pm-agent", "skills");
	assert.deepEqual(
		loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
		[
			...["archon-cli", "record-demo", "report-factory-fault", "tdd"].map((name) => path.join(skillsFolder, name)),
			pkgSkill,
		].map((skill) => fs.realpathSync(skill)).sort(),
		"the package's shipped skill loads beside archon-cli, tdd, record-demo and report-factory-fault, and no planning skill does",
	);
});

void test("the Epic Owner starts on the Profile's EO_MODEL when it names one", () => {
	const h = makeHarness({ ...standardFixture(), profileLines: profileLines("EO_MODEL=test-provider/eo-model") });
	const result = h.run();
	const launch = readLaunch(result.capture);
	assert.equal(launch.env.PM_MODEL, "test-provider/eo-model");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "test-provider/eo-model"]);
});

void test("the EM starts on the Profile's EM_MODEL when it names one", () => {
	const h = makeHarness({ ...standardFixture(), profileLines: profileLines("EM_MODEL=test-provider/em-model") });
	const result = startEpicManagerBelowOwner(h);
	const launch = readLaunch(result.capture);
	assert.equal(launch.env.PM_MODEL, "test-provider/em-model");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "test-provider/em-model"]);
});

void test("the EM starts on chain/em with no fallback when the Chains file names no em", () => {
	const h = makeHarness({ ...standardFixture(), chains: { pm: [{ model: "test-provider/pm-chain-model", thinking: "high" }] } });
	const result = startEpicManagerBelowOwner(h);
	const launch = readLaunch(result.capture);
	assert.equal(launch.env.PM_MODEL, "chain/em", "the EM starts on its own Chain, with no fallback to the Project Manager's model");
	assert.deepEqual(launch.args.slice(0, 2), ["--model", "chain/em"]);
	const lines = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.includes("em role"));
	assert.equal(lines.length, 0, "no fallback line: the model-roles block warns in the session instead");
});

void test("a second em for the same Epic jumps to the running tab and starts no second pi, still printing the no-short-name line where it has none", () => {
	const h = makeHarness();

	const running = [
		{ label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "em-repo-fac-123", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t9" },
	];

	const result = h.run({ env: { HERDR_PANES: JSON.stringify(running) } });

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no second pi starts");
	const calls = h.logLines(h.herdrLog);
	assert.deepEqual(calls, ["pane list", "workspace focus w9", "tab focus w9:t9"]);
	assert.ok(!fs.existsSync(path.join(h.home, ".local", "share", "factory", "epics")), "no second worktree is made");
	assert.match(result.stderr, /fac-123 has no short name/, "the jump still prints the one line naming the missing short name, as every successful em for a nameless Epic does");
});

void test("em for an Epic whose running Epic Manager herdr names no tab for refuses in one line and starts no second pi", () => {
	const h = makeHarness();

	const running = [
		{ label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "em-repo-fac-123", agent: "pi", pane_id: "w9:p7" },
	];

	const result = h.run({ env: { HERDR_PANES: JSON.stringify(running) } });

	assert.equal(result.status, 1, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no second pi starts");
	assert.match(result.stderr, /em: em-repo-fac-123 is already running in herdr/, "one line says the Epic Manager runs already");
});

void test("a second em for the same Epic jumps to the running Epic Owner's tab and starts no second pi, still printing the no-short-name line where it has none", () => {
	const h = makeHarness();

	const running = [
		{ label: "pm-repo", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
		{ label: "eo-repo-fac-123", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t9" },
	];

	const result = h.run({ env: { HERDR_PANES: JSON.stringify(running) } });

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no second pi starts");
	const calls = h.logLines(h.herdrLog);
	assert.deepEqual(calls, ["pane list", "pane list", "workspace focus w9", "tab focus w9:t9"], "the running EM pane is looked for first and missed, then the running Owner's tab is found and focused");
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["eo-repo-fac-123"], "the jump prints the Owner's pane, the pane em opened for this Epic");
	assert.ok(!fs.existsSync(path.join(h.home, ".local", "share", "factory", "epics")), "no second worktree is made");
	assert.match(result.stderr, /fac-123 has no short name/, "the jump still prints the one line naming the missing short name, as every successful em for a nameless Epic does");
});

void test("em refuses --branch naming a branch other than the one its standing worktree leads", () => {
	const h = makeHarness(existingBranchFixture());
	const first = h.run();
	assert.equal(first.status, 0, first.stderr);
	const branch = git(h.worktree, "branch", "--show-current");

	stopPane(h, "w1:p9");
	const second = h.run({ args: ["fac-123", "--branch", "feature-already-under-way"] });

	assert.notEqual(second.status, 0, "the explicit branch is refused, not silently ignored");
	assert.match(second.stderr, /feature-already-under-way/);
	assert.match(second.stderr, new RegExp(branch));
	assert.equal(git(h.worktree, "branch", "--show-current"), branch, "the standing worktree still leads its own branch");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 1, "no new tab opens");
	assert.ok(!fs.existsSync(second.capture), "no second pi starts on the wrong branch");
});

void test("em --branch naming the branch its standing worktree leads restarts the Epic Owner on it", () => {
	const h = makeHarness();
	const first = h.run();
	assert.equal(first.status, 0, first.stderr);
	const branch = git(h.worktree, "branch", "--show-current");
	stopPane(h, "w1:p9");

	const second = h.run({ args: ["fac-123", "--branch", branch] });

	assert.equal(second.status, 0, second.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), branch);
	assert.equal(readLaunch(second.capture).env.FACTORY_PM_BRANCH, branch, "the explicit branch is the one exported");
});

void test("em --branch overrides the branch an earlier em labelled the Epic with", () => {
	const h = makeHarness({
		...existingBranchFixture(),
		labels: ["epic-branch:develop"],
	});

	const result = h.run({ args: ["fac-123", "--branch", "feature-already-under-way"] });

	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), "feature-already-under-way", "the explicit branch is adopted, not the labelled one");
	assert.equal(readLaunch(result.capture).env.FACTORY_PM_BRANCH, "feature-already-under-way");
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("update fac-123") && line.includes("--remove-label epic-branch:develop")),
		"the stale epic-branch label is removed",
	);
	assert.ok(
		h.logLines(h.bdLog).some((line) => line.includes("--add-label epic-branch:feature-already-under-way")),
		"the Epic is labelled with the adopted branch",
	);
});

void test("em refuses a Bead that is not an Epic before making anything", () => {
	const h = makeHarness({ ...standardFixture(), issueType: "task" });
	const result = h.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /not an Epic/);
	assert.ok(!fs.existsSync(h.worktree), "no worktree is made for a task");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 0, "no tab opens");
	assert.ok(!h.logLines(h.bdLog).some((line) => line.includes("--add-label")), "the task is not labelled an Epic branch");
});

void test("em refuses a project with no origin remote before making anything, since the branch could not be pushed", () => {
	const h = makeHarness(noRemoteFixture());
	const result = h.run();

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /no origin remote/);
	assert.ok(!fs.existsSync(h.worktree), "no worktree is made on an unpushable branch");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 0, "no tab opens");
});

void test("install links em beside pm when the commands add-on is on", () => {
	const mac = makeMac({ profile: squashProfile.replace(/^FACTORY_ADDONS=.*$/m, 'FACTORY_ADDONS="commands"') });
	const factory = path.join(mac.home, ".local", "share", "factory");

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const name of ["pm", "em"]) {
			const link = path.join(mac.home, ".local", "bin", name);
			assert.ok(fs.lstatSync(link).isSymbolicLink(), `~/.local/bin/${name} is a link`);
			assert.equal(
				fs.realpathSync(link),
				fs.realpathSync(path.join(factory, "project-manager", name)),
				`~/.local/bin/${name} resolves to the Factory's own file`,
			);
		}
	} finally {
		fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
	}
});

void test("em again after the Epic Owner stopped reuses its worktree and branch in a new tab, starting the Epic Owner again for the Epic its first opening labelled epic-owner", () => {
	const h = makeHarness();
	const first = h.run();
	assert.equal(first.status, 0, first.stderr);
	const branch = git(h.worktree, "branch", "--show-current");
	const head = git(h.worktree, "rev-parse", "HEAD");
	stopPane(h, "w1:p9");

	const second = h.run();
	assert.equal(second.status, 0, second.stderr);
	assert.equal(git(h.worktree, "branch", "--show-current"), branch, "the same branch leads again");
	assert.equal(git(h.worktree, "rev-parse", "HEAD"), head, "no new branch was cut");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line.startsWith("tab create")).length, 2, "a new tab opens for the restarted Epic Owner");
	assert.deepEqual(second.stdout.trim().split("\n").filter(Boolean), ["eo-repo-fac-123"], "the restart prints the Epic Owner's pane, as the opening did");
	assert.equal(h.logLines(h.herdrLog).filter((line) => line === "pane rename w1:p9 eo-repo-fac-123").length, 2, "both openings name the new tab's top pane for the Epic Owner");
	const launch = readLaunch(second.capture);
	assert.equal(launch.env.FACTORY_EO_EPIC, "fac-123", "the restarted Manager is the Epic Owner for this Epic, told apart by the epic-owner label the first opening wrote");
	assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "the restarted Manager is no Epic Manager");
	assert.equal(launch.env.FACTORY_PM_BRANCH, branch);
});

void test("em for an Epic with an Owner whose Epic Manager runs and whose Owner does not starts the Owner again in the Epic Manager's tab, in the pane above it, on the Owner's own last session", () => {
	const h = makeHarness();
	startEpicManagerBelowOwner(h);
	// The Owner's own session is the one its opening start recorded, told from the Epic
	// Manager's session in their shared worktree folder by its first message.
	const encodedWorktree = fs.realpathSync(h.worktree).replace(/^\//, "").replaceAll(/[/\\:]/g, "-");
	const sessionDir = path.join(h.factory, "pm-agent", "sessions", `--${encodedWorktree}--`);

	const ownerSession = fs
		.readdirSync(sessionDir)
		.map((name) => path.join(sessionDir, name))
		.find((file) => fs.readFileSync(file, "utf8").includes("then plan it in this worktree"));

	assert.ok(ownerSession, "the opening start recorded the Owner's own session");

	stopPane(h, "w1:p9");

	// Ten seconds is more than a resumed pi needs to show as running, and short enough that a
	// --session pi cannot resolve fails this test in seconds rather than a minute.
	const result = h.run({ env: { FACTORY_EM_START_TIMEOUT: "10" } });

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["eo-repo-fac-123"], "em prints the restarted Owner's pane");
	const lines = h.logLines(h.herdrLog);
	assert.equal(lines.filter((line) => line.startsWith("tab create")).length, 1, "no new tab opens: the Owner comes back in its Epic's own tab");
	assert.ok(lines.includes(`pane split w1:p10 --direction down --cwd ${h.worktree} --no-focus`), "a pane splits below the running Epic Manager's pane, herdr's only downward split");
	assert.ok(lines.includes("pane swap --source-pane w1:p11 --target-pane w1:p10"), "the new pane is swapped above the Epic Manager's pane");
	assert.ok(
		lines.indexOf("pane swap --source-pane w1:p11 --target-pane w1:p10") < lines.findIndex((line) => line.startsWith("pane run w1:p11")),
		"the pane stands above the Epic Manager before the Owner starts in it",
	);
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Owner restarts in its Epic's worktree");
	assert.equal(launch.env.FACTORY_EO_EPIC, "fac-123", "the restarted Manager is the Epic Owner");
	assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "it is no Epic Manager");
	const sessionAt = launch.args.indexOf("--session");
	assert.ok(sessionAt >= 0, "pi resumes a session instead of starting fresh");
	assert.equal(
		fs.realpathSync(launch.args[sessionAt + 1]),
		fs.realpathSync(ownerSession),
		"the session resumed is the Owner's own last session, named by the full path pi resolves as a path, not by its file stem, which is neither a path nor the header id pi matches, and not the Epic Manager's running session",
	);
	assert.ok(!launch.args.some((arg) => arg.includes("get to work")), "no fresh get-to-work message replaces the resumed conversation");
	assert.ok(lines.includes("pane rename w1:p11 eo-repo-fac-123"), "the pane above the Epic Manager is named for the Epic Owner");
	assert.ok(!lines.some((line) => line.startsWith("pane focus")), "em asks herdr to focus no pane by its id, a call this herdr refuses because it focuses a pane only by direction");
});

void test("em for an Epic with an Owner whose Epic Manager and Owner both run starts nothing and jumps to their tab", () => {
	const h = makeHarness();
	startEpicManagerBelowOwner(h);

	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(!fs.existsSync(result.capture), "no pi starts");
	const lines = h.logLines(h.herdrLog);
	assert.equal(lines.filter((line) => line.startsWith("tab create")).length, 1, "no new tab opens");
	assert.equal(lines.filter((line) => line.startsWith("pane split")).length, 1, "no second pane splits below the Epic Manager");
	assert.equal(lines.filter((line) => line.startsWith("pane swap")).length, 0, "nothing is swapped");
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["em-repo-fac-123"], "the jump prints the running Epic Manager's pane, in the tab both share");
});

void test("em restarting an Epic opened before Owners existed on a standing worktree starts its Epic Manager as before, in a new tab's top pane, and labels it no epic-owner", () => {
	const h = makeHarness({ ...existingBranchFixture(), labels: ["epic-branch:feature-already-under-way"] });
	fs.mkdirSync(path.dirname(h.worktree), { recursive: true });
	git(h.repo, "worktree", "add", "-q", h.worktree, "feature-already-under-way");

	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.stdout.trim().split("\n").filter(Boolean), ["em-repo-fac-123"], "em prints the Epic Manager's pane, as it did before Owners existed");
	assert.ok(h.logLines(h.herdrLog).includes("pane rename w1:p9 em-repo-fac-123"), "the new tab's top pane is named for the Epic Manager, not the Epic Owner");
	assert.ok(!h.logLines(h.herdrLog).some((line) => line.includes("eo-repo-fac-123")), "no Epic Owner pane is named for this Epic");
	const launch = readLaunch(result.capture);
	assert.equal(launch.cwd, fs.realpathSync(h.worktree), "the Epic Manager restarts in the standing worktree");
	assert.equal(launch.env.FACTORY_EM_EPIC, "fac-123", "the restarted Manager is the Epic Manager for this Epic");
	assert.equal(launch.env.FACTORY_EO_EPIC, "<unset>", "the restarted Manager is no Epic Owner");
	assert.equal(launch.env.FACTORY_PM_BRANCH, "feature-already-under-way", "it leads the branch its standing worktree leads");
	assert.equal(launch.env.PM_MODEL, "chain/em", "it starts on the em role's Chain, not the pm role's");
	const firstMessage = launch.args.find((arg) => arg.includes("get to work")) ?? "";
	assert.equal(firstMessage, "*Epic fac-123: get to work. Read the Epic with bd show fac-123, then build its Beads in this worktree.", "its first message tells it to build, not to plan");
	assert.ok(!h.logLines(h.bdLog).some((line) => line.includes("--add-label epic-owner")), "an Epic opened before Owners existed gains no epic-owner mark on a restart");
});

void test("bin/pm-pane names an EM pane em-<project>-<epic id> and an Epic Owner pane eo-<project>-<epic id> within herdr's limits", () => {
	const printed = execFileSync(path.join(repoRoot, "bin", "pm-pane"), ["/somewhere/repo", "fac-123"], {
		encoding: "utf8",
	});

	assert.equal(printed, "em-repo-fac-123\n");

	const owner = execFileSync(path.join(repoRoot, "bin", "pm-pane"), ["/somewhere/repo", "fac-123", "eo"], {
		encoding: "utf8",
	});

	assert.equal(owner, "eo-repo-fac-123\n", "with eo named, pm-pane prints the Epic Owner's own pane name");

	const long = execFileSync(
		path.join(repoRoot, "bin", "pm-pane"),
		[`/somewhere/${"a".repeat(40)}`, "fac-123"],
		{ encoding: "utf8" },
	).trim();

	assert.ok(long.length <= 32, `the long name stops at herdr's limit: ${long}`);
	assert.match(long, /^em-a+-fac-123$/);

	const longOwner = execFileSync(
		path.join(repoRoot, "bin", "pm-pane"),
		[`/somewhere/${"a".repeat(40)}`, "fac-123", "eo"],
		{ encoding: "utf8" },
	).trim();

	assert.ok(longOwner.length <= 32, `the long Owner name stops at herdr's limit: ${longOwner}`);
	assert.match(longOwner, /^eo-a+-fac-123$/);
});

void test("em waits until the new Epic Owner's session records its first message, then prints its pane", () => {
	const h = makeHarness({ ...standardFixture(), sessionMode: "delayed" });
	const startedAt = Date.now();
	const result = h.run({ env: { FACTORY_EM_START_TIMEOUT: "10" } });

	assert.equal(result.status, 0, result.stderr);
	assert.ok(Date.now() - startedAt >= 2000, "em waited for the first message after typing the start command instead of returning at once");
	assert.ok(result.stdout.split("\n").includes("eo-repo-fac-123"), "em prints the pane once the first message is recorded");
});

void test("em prints the pane without waiting when the new Epic Owner opens blocked, no session file being written because its first message is refused", () => {
	// The Chains file names only pm, so every other role has no model and the Owner
	// opens blocked; the stand-in pi writes no session file, as a real pi does
	// while its first message is refused (fac-as77.29.3), and the stand-in herdr
	// lists the pane as pi's, as a real herdr does while pi stays open there.
	// em decides the blocked start from the Chains file and that running pi, so
	// it prints the pane at once instead of waiting out the timeout for a first
	// message that can never be recorded (fac-as77.29.5).
	const h = makeHarness({ ...standardFixture(), sessionMode: "blocked", chains: { pm: [{ model: "test-provider/pm-chain-model", thinking: "high" }] } });
	const result = h.run({ env: { FACTORY_EM_START_TIMEOUT: "5" } });

	assert.equal(result.status, 0, result.stderr);
	assert.ok(result.stdout.split("\n").includes("eo-repo-fac-123"), "em prints the pane for a blocked Owner without waiting out the timeout");
	assert.ok(!fs.existsSync(path.join(h.factory, "pm-agent", "sessions")), "no session file was written, so the pane came from the Chains file check, not a recorded message");
});

void test("em does not report a blocked Epic Owner as started when pi exits without running in its pane", () => {
	// The Chains file names only pm, so the start is blocked, but the stand-in pi
	// exits 1 as a real pi does when its Chain model is not found, and the
	// stand-in herdr never lists the pane as pi's, as a real herdr does not once
	// pi has exited (fac-as77.29.5). The Chains file alone said blocked, so em
	// once printed the pane as started although no pi was running in it.
	const h = makeHarness({ ...standardFixture(), sessionMode: "crashed", chains: { pm: [{ model: "test-provider/pm-chain-model", thinking: "high" }] } });
	const result = h.run({ env: { FACTORY_EM_START_TIMEOUT: "2" } });

	assert.notEqual(result.status, 0, "a blocked start whose pi is not running is a failure, not a started Epic Manager");
	const lines = result.stderr.trim().split("\n").filter((line) => line.startsWith("em:"));
	assert.equal(lines.length, 1, `one plain sentence says so: ${result.stderr}`);
	assert.match(lines[0], /eo-repo-fac-123/, "the sentence names the pane");
	assert.match(lines[0], /not running blocked/, "the sentence says pi is not running blocked in the pane, not merely that no first message arrived");
	assert.match(lines[0], /Trust project folder\?/, "the sentence names what the pane last shows");
	assert.ok(h.logLines(h.herdrLog).includes("pane read w1:p9"), "em read what the pane last shows with herdr pane read");
	assert.ok(!result.stdout.split("\n").includes("eo-repo-fac-123"), "em does not print the pane as started");
});

void test("em fails naming the pane and what it last shows when the new Epic Owner's session never records its first message", () => {
	const h = makeHarness({ ...standardFixture(), sessionMode: "header-only" });
	const result = h.run({ env: { FACTORY_EM_START_TIMEOUT: "1" } });

	assert.notEqual(result.status, 0, "a stalled start is a failure, not the success em printed before");
	// The stand-in pane run lets the started shell's own lines reach em's stderr, as a
	// real pane's do not, so the one plain sentence is em's own line.
	const lines = result.stderr.trim().split("\n").filter((line) => line.startsWith("em:"));
	assert.equal(lines.length, 1, `one plain sentence says so: ${result.stderr}`);
	assert.match(lines[0], /eo-repo-fac-123/, "the sentence names the pane");
	assert.match(lines[0], /first message/, "the sentence says the first message never arrived");
	assert.match(lines[0], /Trust project folder\?/, "the sentence names the question the pane shows, not only pi's footer on its last line");
	assert.ok(h.logLines(h.herdrLog).includes("pane read w1:p9"), "em read what the pane last shows with herdr pane read");
	assert.ok(!result.stdout.split("\n").includes("eo-repo-fac-123"), "em does not print the pane as started");
});

void test("em prints the Epic Owner's pane name, so a Manager never builds it by hand", () => {
	const h = makeHarness();
	const result = h.run();

	assert.equal(result.status, 0, result.stderr);
	assert.ok(result.stdout.split("\n").includes("eo-repo-fac-123"), `em printed its pane name: ${result.stdout}`);
});

void test("em inside a Run refuses the person's default herdr server before any herdr call", () => {
	// A Run's agent once ran project-manager/start against the real server and left a Manager
	// at pi's trust prompt in the person's herdr (fac-as77.54). A Run names itself through
	// ARTIFACTS_DIR or WORKFLOW_ID, so the launchers refuse the default server there.
	// HERDR_SESSION alone picks no server (herdr chooses by HERDR_SOCKET_PATH, checked with
	// herdr status), and naming the default socket itself is still the default server, so
	// neither case is a named session (fac-as77.54).
	for (const runEnv of [
		{ ARTIFACTS_DIR: "/tmp/run-artifacts" },
		{ WORKFLOW_ID: "wf-1" },
		{ ARTIFACTS_DIR: "/tmp/run-artifacts", HERDR_SESSION: "scratch-check" },
		{ WORKFLOW_ID: "wf-1", HERDR_SOCKET_PATH: "/home/person/.config/herdr/herdr.sock" },
	]) {
		const h = makeHarness();
		const refused = h.run({ env: runEnv });
		const caseName = JSON.stringify(runEnv);

		assert.notEqual(refused.status, 0, `em exits nonzero for ${caseName}`);
		assert.match(refused.stderr, /em: refused inside a Run/, `one sentence names the reason for ${caseName}`);
		assert.deepEqual(h.logLines(h.herdrLog), [], `herdr is never called for ${caseName}`);
		assert.ok(!fs.existsSync(h.worktree), `no worktree is made for ${caseName}`);
	}
});

void test("em inside a Run works as before with a named herdr session", () => {
	const named = makeHarness();
	const allowed = named.run({ env: { ARTIFACTS_DIR: "/tmp/run-artifacts", HERDR_SOCKET_PATH: "/home/person/.config/herdr/sessions/scratch-check/herdr.sock" } });

	assert.equal(allowed.status, 0, allowed.stderr);
	assert.ok(named.logLines(named.herdrLog).some((line) => line.startsWith("tab create")), "a named session opens its tab as before");
});
