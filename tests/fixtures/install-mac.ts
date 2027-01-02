/**
 * One temporary Mac, for the tests whose seam is installation: a HOME with the files a Mac
 * already has, and stand-ins on PATH for the commands scripts/install.sh calls outside the
 * Factory (OpenClaw, Archon, the release's curl, herdr, tailscale, launchd, pi, npm, brew, uv,
 * bdui and claude), for bd, whose database costs seconds to make, and for pmset, which
 * `held_back` calls: the real one would answer for the battery of the Mac running the tests.
 * No folder of the real Mac
 * is on its PATH: its other commands come from links inside the check's scratch folder, leaving
 * out every program that has a stand-in, so a stand-in that is gone is "command not found" and
 * never the real program (fac-as77.180.3). A test reads back the files install
 * leaves on that Mac and the log each stand-in wrote; nothing looks inside install.sh. `bare`
 * gives a Mac before the Factory's core is on it, which setup must bring up.
 *
 * `installedMac` and `preparedMac` give a Mac with the Factory already installed, copied
 * from a template home installed once (fac-as77.158.1): one install costs more than a second of
 * processor time, a copy a tenth of one. So tests that each read something else of one install share
 * it through `once`, and a test about one step of install.sh runs that step alone, with `step`. Under scripts/check
 * every test file of the check shares an `installedMac` template; a `preparedMac` template,
 * and any template of a test file run by itself, belongs to that one file.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { cloneFolder, linkPrograms, nameCopy, namingItself, putProgram, putStandInBd, sharePrograms } from "./copy-template.ts";
import type { Naming } from "./copy-template.ts";
import { pmsetStandIn } from "./factory-home.ts";
import { once } from "./once.ts";
import { cleanStart, scratchDir } from "./scratch.ts";

export const repoRoot = join(import.meta.dirname, "..", "..");

/** The example Profile this repo ships, before install copies it to a Mac. */
export const shippedProfile = (): string => readFileSync(join(repoRoot, "config", "profile"), "utf8");

/**
 * A value pinned under one name where install pins it, read the way install reads it: the
 * version sets at the top of scripts/install.sh, or one of the package pins in the one
 * add-on list (bin/factory_core/addons.py), so a Mac that stands in for this one reports
 * those releases rather than a copy of the numbers here.
 */
export const pinnedValue = (name: string): string => {
	const line = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8")
		.split("\n")
		.find((each) => each.startsWith(`${name}=`));

	if (line) {return line.slice(name.length + 1);}

	for (const each of readFileSync(join(repoRoot, "bin", "factory_core", "addons.py"), "utf8").split("\n")) {
		const match = new RegExp(`^${name} = "([^"]*)"$`).exec(each);

		if (match?.[1]) {return match[1];}
	}

	throw new Error(`neither scripts/install.sh nor the add-on list pins ${name}`);
};

/**
 * A Profile a Mac that keeps its work local writes for itself: the squash landing, the
 * `commands` and `login-jobs` parts, and placeholder repos and folders. No such Profile
 * ships in this repo (fac-qpv.6.7); a test that needs one writes it here. Its install keeps
 * the command links and login jobs: a test that needs the neutral stranger's install uses
 * no Profile and gets the shipped example instead (fac-amz.5).
 */
export const squashProfile =
	[
		"# A Mac whose Profile keeps its work local.",
		"LANDING=squash",
		'PROTECTED_TARGETS="myrepo:main,develop otherrepo"',
		'PARTS="commands login-jobs"',
		"PM_MODEL=chain/pm",
		"BOARD_PORT=3917",
		"CHAINS=$HOME/.config/factory/chains.json",
		"ARCHON_HOME=$HOME/factory-local/.archon",
		"LIBRARY=$HOME/factory-local/.archon/workflows",
	].join("\n") + "\n";

/** squashProfile with PARTS naming only the parts given, separated by spaces. */
export const profileWithParts = (parts: string): string => squashProfile.replace(/^PARTS=.*$/m, `PARTS="${parts}"`);

/** A stand-in at one edge of the system: a command that writes down how it was called.
 * `interpreter` is what runs it, `/bin/sh` unless the stand-in needs another. */
export const stub = (path: string, body: string, interpreter = "/bin/sh") => putProgram(path, `#!${interpreter}\n${body}\n`);

export type Mac = {
	home: string;
	profile: string;
	env: NodeJS.ProcessEnv;
	logs: {
		// Each `openclaw` call install makes, so a test proves install calls none.
		openclaw: string;
		archon: string;
		// Each download install asked for, so a test can prove a Mac already at the pinned
		// release never reaches the network.
		curl: string;
		launchctl: string;
		bdui: string;
		registered: string;
		pi: string;
		// Each `npm` install, so a test can see where the Factory's own pi was put.
		npm: string;
		// Each `brew install` setup asks for.
		brew: string;
		// Each `gh` call, so a test reads the browser sign-in, the setup-git and the
		// account read that a connected Mac got.
		gh: string;
		// Each `bd` call, so a test reads whether install switched Beads' usage counts off.
		bd: string;
		// Each `uv tool install` install asks for, so a test sees whether it ensured code-review-graph.
		uv: string;
		// Each `herdr` call, so a test sees which panes an install closed.
		herdr: string;
		// Each `provider add pi` the Archon stand-in was asked for, so a test sees a retry.
		providerAdd: string;
		// When each `provider add pi` attempt began, in epoch milliseconds from the
		// stand-in's own clock, so a test bounds the download itself, not the install.
		providerAddStarted: string;
		// What the Archon stand-in read from standard input on `provider add pi`, when a
		// test asks it to read, so a test sees whether install fed it a terminal's input.
		providerAddStdin: string;
		swift: string;
		codesign: string;
		tailscale: string;
	};
	install: (args?: Array<string>, input?: string) => { status: number | null; stdout: string; stderr: string };
	/** Runs steps of install.sh alone, by its functions' names: a shell that sources the file and has read the Profile runs `commands`. */
	step: (commands: string) => { status: number | null; stdout: string; stderr: string };
};

/** Every key a Profile may set, so a test never inherits the live Factory through its own shell.
 * A key the test Profile leaves out must resolve to nothing, never the live ARCHON_HOME or
 * LIBRARY every Run and Manager shell exports (fac-kdzp). */
const profileKeys = [
	"ARCHON_HOME",
	"LIBRARY",
	"CHAINS",
	"ADDONS",
	"PM_SKILLS_DIR",
	"GIT_NAME",
	"GIT_EMAIL",
	"PM_MODEL",
	"EM_MODEL",
	"GM_MODEL",
	"BOARD_PORT",
	"PROJECTS_DIR",
	"PARTS",
	"PHONE",
	"FACTORYCLAW_MODEL",
	"FACTORYCLAW_THINKING",
	"LANDING",
	"FULL_CHECKS",
	"MAX_RUNS",
	"PROTECTED_TARGETS",
	"OUTER_LAYER",
	"CONNECTORS",
	"DEMOS_URL",
	"DEMOS_SERVE",
	"ASSISTANT_DOOR",
	"GM_PEER",
	"LIBRARY_REPO",
	"CLAUDE",
];

/** The value a Profile gives a key, read by sourcing the file here, as a shell would leave it. */
export const profileValue = (home: string, path: string, key: string): string => {
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };

	for (const profileKey of profileKeys) {delete env[profileKey];}

	return execFileSync("/bin/sh", ["-c", '. "$1"\neval "value=\\$$2"\nprintf "%s" "$value"', "sh", path, key], {
		encoding: "utf8",
		env,
	});
};

/** pi, as the tests' stand-in: it logs its agent folder and arguments, reports the version
 * it was made with, and records an install in the agent folder's settings.json.
 *
 * One file that a shell and node both read. Install calls pi some twelve times, and a node takes
 * 65 ms of processor time to start, so the shell does the work; commands/pi names a node to run the
 * file with, as it does for the real pi, and `node` then hands over to the shell. */
const piStub = (version: string): string => String.raw`':' /*
printf '%s\t%s\n' "$PI_CODING_AGENT_DIR" "$*" >> "$PI_LOG"
# When a test sets PI_CAPTURE_STDIN, the stand-in also copies what it got as standard
# input beside its call log, so the test reads whether pi started interactive on the
# terminal rather than on the pipe the command arrived through (fac-y6zb.3). Other tests
# leave it unset, so their pi calls never touch standard input and cannot hang on it.
case "$PI_CAPTURE_STDIN $*" in
" "*) ;;
*SETUP.md*) printf -- '--- %s <<<"%s">>>\n' "$*" "$(head -c 500)" >> "$PI_LOG.stdin" ;;
esac
case "$1" in
--version) echo ${version} ;;
install) exec python3 -E -S - "$PI_CODING_AGENT_DIR" "$2" <<'PYTHON' ;;
import json, os, sys

folder, source = sys.argv[1:]
if source == "npm:gone-from-npm":
    sys.exit("npm error 404 gone-from-npm")
file = os.path.join(folder, "settings.json")
settings = json.load(open(file)) if os.path.exists(file) else {}
# pi records the source in the agent folder's settings.json, so a test reads the list a
# session there loads and not only the call install made.
packages = settings.setdefault("packages", [])
if source not in packages:
    packages.append(source)
os.makedirs(folder, exist_ok=True)
with open(file, "w") as out:
    out.write(json.dumps(settings, indent=2, ensure_ascii=False) + "\n")


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a" if path.endswith(".log") else "w") as out:
        out.write(text + "\n")


# As pi does, the install also puts the package where pi puts it: a git package under
# git/<host>/<owner>/<repo>, an npm package under npm/node_modules/<name>. A test that
# installs twice reads that copy to tell a second install asking again from none.
if source.startswith("git:github.com/"):
    package = os.path.join(folder, "git", *source[4:].split("@")[0].split("/"))
    os.makedirs(package, exist_ok=True)
    # As real pi does through npm, the bridge's dependencies include the Agent SDK
    # and, unless optional dependencies are skipped on the npm command line, the
    # SDK's platform package carrying the bundled Claude Code for this Mac's
    # platform. Real pi runs a git package's dependencies as <npmCommand> install
    # --omit=dev --legacy-peer-deps --no-audit --no-fund, where npmCommand is the
    # folder settings' npmCommand or plain npm: the --omit=dev on that command line
    # replaces the npm_config_omit the pi process inherited, so only an --omit in npmCommand
    # itself, beside it, skips the optional ones. A download also leaves a line in the folder's
    # bundled-downloads.log in the git folder, outside the platform
    # package, so a test can tell never-downloaded from downloaded-then-removed.
    if "pi-claude-bridge" in source:
        sdk = os.path.join(package, "node_modules", "@anthropic-ai")
        put(os.path.join(sdk, "claude-agent-sdk", "package.json"), '{"name": "@anthropic-ai/claude-agent-sdk"}')
        command = settings.get("npmCommand") or ["npm"]
        omits = [each[7:] for each in command if each.startswith("--omit=")]
        omits += [after for each, after in zip(command, command[1:]) if each == "--omit"]
        if "optional" not in omits:
            machine = {"x86_64": "x64"}.get(os.uname().machine, os.uname().machine)
            platform = f"claude-agent-sdk-{sys.platform}-{machine}"
            put(os.path.join(sdk, platform, "claude"), "the bundled Claude Code")
            put(os.path.join(folder, "git", "bundled-downloads.log"), platform)
elif source.startswith("npm:"):
    name = source[4:]
    os.makedirs(os.path.join(folder, "npm", "node_modules", name[:name.index("@", 1)] if "@" in name[1:] else name), exist_ok=True)
PYTHON
esac
# pi update --extensions takes each unpinned package away and puts its next version in the same
# folder, and ends with an error at the first it cannot fetch, the ones before it already moved.
case "$*" in
"update --extensions") exec python3 -E -S - "$PI_CODING_AGENT_DIR" <<'PYTHON' ;;
import json, os, shutil, sys

folder = sys.argv[1]
for source in json.load(open(os.path.join(folder, "settings.json"))).get("packages", []):
    kind, _, name = source.partition(":")
    if kind not in ("npm", "git") or "@" in name[1:]:
        continue
    if name == "gone-from-npm":
        sys.exit("npm error 404 " + name)
    package = os.path.join(folder, *(["npm", "node_modules"] if kind == "npm" else ["git"]), name)
    file = os.path.join(package, "package.json")
    version = json.load(open(file))["version"] if os.path.exists(file) else 1
    shutil.rmtree(package, ignore_errors=True)
    os.makedirs(package)
    with open(file, "w") as out:
        out.write(json.dumps({"version": version + 1}, separators=(",", ":")))
PYTHON
esac
exit
*/
process.exit(require("node:child_process").spawnSync("/bin/sh", [__filename, ...process.argv.slice(2)], { stdio: "inherit" }).status);`;

/** Every path under a folder with the file's contents, so a test says a whole tree is
 * untouched, not just its top; a link or a folder carries no contents. */
export const treeContents = (folder: string): Array<string> =>
	existsSync(folder)
		? readdirSync(folder, { recursive: true, encoding: "utf8" })
			.map((path) => `${path}:${lstatSync(join(folder, path)).isFile() ? readFileSync(join(folder, path), "utf8") : ""}`)
			.sort()
		: [];

/** The starting state `makeMac` builds, one field per fact about the Mac before install. */
export type MakeMacOptions = {
	profile?: string;
	profileExtra?: string;
	// Starts the Mac with no Workflow library, so a test sees what install does when the
	// folder is missing (fac-gk3q). Without it the Mac starts with a library in place.
	noLibrary?: boolean;
	archonVersion?: string;
	// Makes herdr's pi integration fail, as a broken integration does, so a test sees whether
	// an install keeps going without it.
	herdrIntegrationFails?: boolean;
	// Makes Archon's `provider add pi` fail: a number fails that many first attempts (a
	// network drop that a retry survives), and "always" fails every attempt. A hang makes
	// it never answer, as the download that held install for half an hour did (fac-mre8.24).
	providerAddFailures?: number | "always";
	providerAddHangs?: boolean;
	// Records when each `provider add pi` attempt began, in epoch milliseconds, so a
	// test bounds the download itself rather than the whole install around it
	// (fac-as77.109).
	providerAddRecordsStart?: boolean;
	// Makes the Archon stand-in read `provider add pi`'s standard input into a log, so a
	// test can read back whether install gave the command the input install itself got
	// (fac-mre8.50).
	providerAddReadsStdin?: boolean;
	// Makes the Archon stand-in take Archon's plugin lock on `provider add pi` and leave
	// it behind when that call fails or is killed, the way the timed-out attempt on
	// gui-run left $ARCHON_HOME/plugins/.mutation-lock behind (fac-mre8.50). "empty" is
	// the empty directory Archon left; "nonempty" puts a file in it, so no install may
	// take it for a stale lock. A call that finds a lock fails as Archon does, naming the
	// lock, and a call that succeeds takes its empty lock away again.
	providerAddLeavesLock?: "empty" | "nonempty";
	// Hangs only the first `provider add pi` attempt, unlike providerAddHangs, which
	// hangs them all, so a test can watch install time out, clear what the killed attempt
	// left, and succeed on the retry (fac-mre8.50).
	providerAddHangFirst?: boolean;
	// The Mac's process list, one `pid ppid command` line each, exactly as
	// `ps -axww -o pid=,ppid=,command=` prints it. install reads it to tell whether an
	// Archon plugin command still holds the plugin lock; a test that sets this reads a
	// fixed list instead of whatever runs on the real Mac (fac-as77.55).
	processListing?: string;
	// Makes the download of the Archon binary itself fail partway, as GitHub's HTTP/2
	// reset did (curl 92): a number fails that many first attempts after writing half
	// the file, and "always" fails every attempt (fac-mre8.42).
	archonDownloadFailures?: number | "always";
	bare?: boolean;
	// A Mac before the one-command installer runs (fac-y6zb.2): Homebrew is present, but
	// Beads, the GitHub tool, herdr and the JavaScript runtime with npm are all missing.
	// Like `bare`, it starts with no Archon and no Factory pi.
	blank?: boolean;
	// A Mac with no Homebrew at all, which the one-command installer refuses (fac-y6zb.2).
	noBrew?: boolean;
	personalPiVersion?: string;
	ghSignedIn?: boolean;
	// Starts the stand-in Mac with Google's agy on PATH, as a Mac that installed it
	// has; without it the stand-in Mac has none, even when the Mac running the test
	// does, because install adds the Gemini bridge only where agy is (fac-as77.98).
	agy?: boolean;
	// No claude on the Mac's PATH, so install looks where Anthropic's installer puts it, or
	// fetches it (fac-as77.19.3). Every other Mac has a stand-in there.
	noClaudeOnPath?: boolean;
	// A claude program in ~/.local/bin, where Anthropic's installer puts it: that folder
	// is not on the stand-in Mac's PATH.
	claudeInLocalBin?: boolean;
	// Anthropic's installer, as the stand-in curl serves it, fails: no claude is put
	// in place, so a test sees what install does when Claude Code is still missing
	// after the installer ran (fac-as77.19.3).
	claudeInstallerFails?: boolean;
};

/** Where the stand-ins of the Mac in `dir` write their logs. */
const logsIn = (dir: string): Mac["logs"] => ({
	openclaw: join(dir, "openclaw.log"),
	archon: join(dir, "archon.log"),
	curl: join(dir, "curl.log"),
	launchctl: join(dir, "launchctl.log"),
	bdui: join(dir, "bdui.log"),
	// The workspaces the board knows, as beads-ui keeps them: one per path.
	registered: join(dir, "board.registered"),
	// Each `pi` call, as its agent folder and its arguments.
	pi: join(dir, "pi.log"),
	npm: join(dir, "npm.log"),
	brew: join(dir, "brew.log"),
	gh: join(dir, "gh.log"),
	bd: join(dir, "bd.log"),
	// Swift and codesign, which the Factory installs no app with; a test reads these to
	// prove install builds and signs nothing.
	swift: join(dir, "swift.log"),
	codesign: join(dir, "codesign.log"),
	// Each `tailscale serve` install runs, so a test sees whether install published
	// the demo folder to the tailnet.
	tailscale: join(dir, "tailscale.log"),
	uv: join(dir, "uv.log"),
	herdr: join(dir, "herdr.log"),
	providerAdd: join(dir, "provider-add.log"),
	providerAddStarted: join(dir, "provider-add.started"),
	providerAddStdin: join(dir, "provider-add.stdin"),
});

/** The Mac standing in `dir`, whose commands run with `env`. */
const macIn = (dir: string, env: NodeJS.ProcessEnv): Mac => {
	const home = join(dir, "home");

	const install = (args: Array<string> = [], input?: string) =>
		spawnSync(join(repoRoot, "scripts", "install.sh"), args, { cwd: home, encoding: "utf8", env, input });

	const step = (commands: string) =>
		spawnSync("/bin/sh", ["-c", `. "$0"\nship_profile\nread_profile\n${commands}`, join(repoRoot, "scripts", "install.sh")], { cwd: home, encoding: "utf8", env });

	return { home, profile: join(home, ".config", "factory", "profile"), env, logs: logsIn(dir), install, step };
};

/**
 * Every program that has a stand-in on a pretend Mac, by name: archon's stand-in stands at
 * its absolute path in Archon's home, the rest in the Mac's stand-in folder.
 */
const standInCommands = [
	"agy",
	"archon",
	"bd",
	"bdui",
	"brew",
	"claude",
	"codesign",
	"curl",
	"gh",
	"herdr",
	"launchctl",
	"npm",
	"openclaw",
	"pi",
	"swift",
	"tailscale",
	"uv",
];

/**
 * A folder of links to this Mac's own commands on `path`, all but those named. It holds some three
 * thousand links, so it is made once and read by every Mac that needs it, in the folder the check's test
 * files share, because a template made in one of them is copied in another.
 */
const commandsWithout = (absent: Array<string>, path: string): string => {
	const folder = join(tmpdir(), `factory-commands-${createHash("sha256").update(JSON.stringify([absent, path])).digest("hex").slice(0, 16)}`);

	if (existsSync(folder)) {return folder;}

	const made = scratchDir("factory-commands-");
	const linked = new Set(absent);

	for (const from of path.split(":").filter(Boolean)) {
		let names: Array<string>;

		try {
			names = readdirSync(from);
		} catch {
			continue;
		}

		for (const name of names) {
			if (linked.has(name)) {continue;}

			linked.add(name);
			symlinkSync(join(from, name), join(made, name));
		}
	}

	try {
		renameSync(made, folder);
	} catch {
		// Another test file made it meanwhile.
	}

	return folder;
};

/**
 * One temporary Mac: a HOME with the files this Mac already has, and stand-ins on PATH for
 * the commands install calls outside the Factory. With a Profile already in place, install
 * must follow it; with none, install ships the example. `archonVersion` is the Archon the
 * Mac starts with: the pinned release by default, and an earlier one for a test that
 * watches install move it. `bare` is a Mac before the Factory's core
 * is on it: no Archon, no Factory pi, none of the four core commands on PATH, and
 * `personalPiVersion` the version of the `pi` the person already runs. `blank` is a Mac
 * before the one-command installer runs, as the Bead's blank variant names it: Homebrew
 * is present, but Beads, the GitHub tool, herdr and the JavaScript runtime with npm are
 * all missing, so the installer must bring each of them. `noBrew` is a Mac with no
 * Homebrew at all, which the installer refuses. `brew` installs into
 * `~/.homebrew/bin`, which that Mac's PATH holds. `ghSignedIn` starts a Mac whose GitHub
 * command line tool is already signed in, as one that connected on an earlier run.
 */
export const makeMac = (options: MakeMacOptions = {}): Mac => {
	const dir = scratchDir("factory-install-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");

	const logs = logsIn(dir);

	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	const profile = join(home, ".config", "factory", "profile");

	if (options.profile) {writeFileSync(profile, options.profile + (options.profileExtra ?? ""));}

	// The Human's skill folders, where install links the Factory's skills.
	mkdirSync(join(home, ".agents", "skills"), { recursive: true });
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });

	// Where the launchd jobs go, as every Mac has it.
	mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
	mkdirSync(bin, { recursive: true });

	if (options.agy) {stub(join(bin, "agy"), "exit 0");}

	// Archon's home, as this Mac would already have it: a binary at the release install
	// pins, its pi provider, and the Workflow library with the person's own group beside
	// the core one. The binary reports the Archon version this Mac starts with, and a
	// `provider add pi` writes that version into the receipt, as Archon's own command does.
	// The test does not check the binary's version by default; it checks where install
	// points Archon. A bare Mac has neither binary nor receipt, so a test sees the download.
	const archonHome = options.profile
		? profileValue(home, profile, "ARCHON_HOME")
		: join(home, ".local", "share", "factory", "archon");

	const library = options.profile ? profileValue(home, profile, "LIBRARY") : join(archonHome, "workflows");

	// A resolved home or library outside the temporary HOME would write into the live
	// Factory or elsewhere on this Mac, so stop before creating anything there (fac-kdzp).
	if (options.profile) {
		for (const [name, value] of [["ARCHON_HOME", archonHome], ["LIBRARY", library]] as const) {
			if (value !== home && !value.startsWith(`${home}/`)) {throw new Error(`${name} ${value || "<unset>"} is outside the test Mac at ${home}`);}
		}
	}

	const pinnedArchon = `v${pinnedValue("archon_version")}`;
	const archonVersion = options.archonVersion ?? pinnedArchon;
	const receipt = join(archonHome, "plugins", "installed", "coleam00", "Archon", "plugins", "provider-pi", "receipt.json");
	// Archon's plugin mutation lock: a directory a plugin command creates while it runs
	// and removes when it finishes, so one killed mid-download leaves it behind.
	const pluginLock = join(archonHome, "plugins", ".mutation-lock");

	/** The provider protocol each known Archon release's pi provider speaks: 0.19.0's is
	 * protocol 6, which it requires at connect, and 0.18.0's is protocol 4. A release this
	 * list does not name keeps the protocol 3 every stand-in receipt carried before them.
	 * The stand-in writes the protocol its own release speaks, so a test can read back a
	 * reinstall. A future release earns its entry here when its protocol is known, the way
	 * the version pins beside it are recorded only once read. */
	const knownProtocols = new Map<string, number>([["0.18.0", 4], ["0.19.0", 6]]);

	const protocolFor = (version: string): number => knownProtocols.get(version.replace(/^v/, "")) ?? 3;

	/** An Archon binary that behaves as far as install can tell: it names its version, logs
	 * each call, writes its provider receipt on `provider add`, adds its archon-cli skill
	 * under the path `skill add` is given, and lists no aliases. The skill text is the
	 * shape install stamps, not Archon's own words: one reference file teaching the gate
	 * verbs the Factory answers another way. */
	const archonStub = (version: string): string => `
# When a test sets ARCHON_SETTINGS_SNAPSHOT, the stand-in copies the Archon home's
# settings file at its first call beside that path, so the test reads what the first
# Archon command this install ran would have seen (fac-as77.21.1). Later calls leave
# that copy alone, and a Mac naming no snapshot pays nothing.
if [ -n "\${ARCHON_SETTINGS_SNAPSHOT-}" ] && [ ! -e "$ARCHON_SETTINGS_SNAPSHOT" ]; then
	if [ -n "\${ARCHON_HOME-}" ] && [ -f "$ARCHON_HOME/config.yaml" ]; then
		cp "$ARCHON_HOME/config.yaml" "$ARCHON_SETTINGS_SNAPSHOT"
	else
		printf '' > "$ARCHON_SETTINGS_SNAPSHOT"
	fi
fi
printf 'ARCHON_HOME=%s LIBRARY=%s args=%s\\n' "\${ARCHON_HOME-}" "\${LIBRARY-}" "$*" >> "$ARCHON_LOG"
archon_call="$1 $2"
json=
for arg in "$@"; do
	[ "$arg" = --json ] && json=1
done
# What the pinned Archon prints when it accepts a call: a start's transcript path
# names its new Run id, and a resume or gate answer prints its own acceptance line. A
# refused call prints an error and no acceptance, so bin/run-slots (and a test) can
# tell a refusal from a Run that started and later failed. Under --json the real
# Archon prints JSON alone, so the stand-in does too: bin/run-slots must ask in
# the form it can read, never pass the caller's --json through.
case "$archon_call" in
"workflow run"|"workflow resume"|"workflow approve"|"workflow reject")
	if [ -n "\${ARCHON_STUB_REFUSES-}" ]; then
		case "$*" in *"$ARCHON_STUB_REFUSES"*) printf 'Error: stub Archon refuses this call\\n' >&2; exit 1 ;; esac
	fi
	case "$archon_call" in
	"workflow run") printf '[workflow] Transcript: %s/11111111-1111-1111-1111-111111111111.jsonl\\n' "$ARCHON_LOG" ;;
	"workflow resume")
		if [ "\${json-}" = 1 ]; then
			printf '{"id":"%s","status":"resumed"}\\n' "$3"
		else
			printf "Started 'resume' for run %s in the background.\\n" "$3"
		fi
	;;
	"workflow approve") printf 'Approved workflow: stub\\n' ;;
	"workflow reject") printf 'Rejected workflow: stub\\n' ;;
	esac
	;;
esac
case "$1" in --version) printf 'archon ${version}\\n' ;; esac
case "$1 $2" in
	"provider add")
		[ -n "\${PROVIDER_ADD_LOG-}" ] && printf 'provider add pi\n' >> "$PROVIDER_ADD_LOG"
		[ -n "\${PROVIDER_ADD_STARTED_LOG-}" ] && python3 -c 'import time; print(int(time.time() * 1000))' >> "$PROVIDER_ADD_STARTED_LOG"
		[ "\${PROVIDER_ADD_READS_STDIN-}" = 1 ] && cat > "${logs.providerAddStdin}"
		if [ -e "${pluginLock}" ]; then
			printf 'Error: Plugin mutation locked at %s\n' "${pluginLock}" >&2
			exit 1
		fi
		count=0
		if [ -n "\${PROVIDER_ADD_COUNT-}" ] && [ -f "$PROVIDER_ADD_COUNT" ]; then count=$(cat "$PROVIDER_ADD_COUNT"); fi
		count=$((count + 1))
		[ -n "\${PROVIDER_ADD_COUNT-}" ] && printf '%s' "$count" > "$PROVIDER_ADD_COUNT"
		case "\${PROVIDER_ADD_LEAVES_LOCK-}" in
			empty) mkdir -p "${pluginLock}" ;;
			nonempty) mkdir -p "${pluginLock}"; : > "${pluginLock}/holder" ;;
		esac
		[ "\${PROVIDER_ADD_HANG-}" = 1 ] && exec sleep 60
		[ "\${PROVIDER_ADD_HANG_FIRST-}" = 1 ] && [ "$count" -eq 1 ] && exec sleep 60
		limit=\${PROVIDER_ADD_FAILURE_LIMIT:-0}
		if [ "$limit" = always ] || [ "$count" -le "$limit" ]; then
			printf 'Error: ECONNRESET: The socket connection was closed unexpectedly\n' >&2
			exit 1
		fi
		mkdir -p "$(dirname "${receipt}")"
		printf '{"tag": "${version}", "descriptor": {"protocol": ${protocolFor(version)}}}\\n' > "${receipt}"
		rmdir "${pluginLock}" 2>/dev/null || true
		;;
	"skill add")
		dest="\${3:-.}"
		mkdir -p "$dest/.agents/skills/archon-cli/operate" "$dest/.claude/skills/archon-cli"
		cat > "$dest/.agents/skills/archon-cli/SKILL.md" <<SKILL
---
name: archon-cli
---

# Archon CLI

Inspect a run with 'archon workflow get <run-id>', then answer its gate with
'archon workflow approve <run-id> "ship it"'.
SKILL
		cat > "$dest/.agents/skills/archon-cli/operate/managing-runs.md" <<SKILL
# Managing runs

Answer a gate with 'archon workflow approve <run-id> [text]' or
'archon workflow respond <run-id> <decision> [text]'.
SKILL
		;;
	"workflow runs")
		# The Runs in flight install asks about before removing a bundled copy from the
		# Runs' folder (fac-as77.68.1): a test setting ARCHON_STUB_RUNS_JSON names the
		# JSON the stand-in answers, and an unset one answers no runs, as a Mac with
		# none in flight does.
		if [ -n "\${ARCHON_STUB_RUNS_JSON-}" ]; then printf '%s\n' "$ARCHON_STUB_RUNS_JSON"; else printf '{"runs": []}\n'; fi
		;;
	"workflow get")
		# One Run's record: the stand-in knows no Run's message.
		printf '{"id":"%s","user_message":"","status":"paused"}\n' "$3"
		;;
	"workflow status")
		# The same Runs in flight, as workflow status answers them.
		if [ -n "\${ARCHON_STUB_RUNS_JSON-}" ]; then printf '%s\n' "$ARCHON_STUB_RUNS_JSON"; else printf '{"runs": []}\n'; fi
		;;
	esac
# bin/archon-roles lists the aliases to unset the install-scope ones it does not set;
# this Mac starts with none, and no install test seeds one.
case "$1 $2 $3" in "ai alias list") printf '{"aliases": []}\\n' ;; esac
exit 0`;

	// A Mac before the core is on it starts with no Archon binary and no receipt: bare
	// before setup runs, and blank before the one-command installer runs (fac-y6zb.2).
	const withoutCore = options.bare === true || options.blank === true;

	if (!withoutCore) {
		stub(join(archonHome, "bin", "archon"), archonStub(archonVersion));
		mkdirSync(dirname(receipt), { recursive: true });
		writeFileSync(receipt, `{"tag": "${archonVersion}", "descriptor": {"protocol": ${protocolFor(archonVersion)}}}\n`);
	}

	// The release asset a download gets, and the checksums file that names it: a binary for
	// the pinned release, so a Mac on an earlier one can be moved without the network.
	// Anything addressed to this Mac itself (127.0.0.1 or localhost) is passed to the real
	// curl, so the one-command installer can run its true GitHub download path against a
	// local release server; anything else unknown fails, so no test reaches the network.
	const realCurl =
		["/usr/bin/curl", "/bin/curl", "/opt/homebrew/bin/curl"].find((p) => existsSync(p)) ??
		"/usr/bin/curl";

	const asset = join(dir, "archon-release");
	const assetName = `archon-${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;
	writeFileSync(asset, `#!/bin/sh\n${archonStub(pinnedArchon)}\n`);
	chmodSync(asset, 0o755);
	stub(
		join(bin, "curl"),
		`printf '%s\\n' "$*" >> "$CURL_LOG"
for arg in "$@"; do
\tcase "$arg" in
\t\thttp://127.0.0.1*|http://localhost*)
\t\t\texec "${realCurl}" "$@"
\t\t\t;;
\tesac
done
url=''
out=''
resume=''
while [ $# -gt 0 ]; do
	case "$1" in
		-o) out=$2; shift 2 ;;
		-C) resume=$2; shift 2 ;;
		-*) shift ;;
		*) url=$1; shift ;;
	esac
done
case "$url" in
	*/checksums.txt) printf '%s  %s\\n' "$(shasum -a 256 "${asset}" | cut -d' ' -f1)" "${assetName}" ;;
	*/${assetName})
		count=0
		if [ -n "\${ARCHON_DOWNLOAD_COUNT-}" ] && [ -f "$ARCHON_DOWNLOAD_COUNT" ]; then count=$(cat "$ARCHON_DOWNLOAD_COUNT"); fi
		count=$((count + 1))
		[ -n "\${ARCHON_DOWNLOAD_COUNT-}" ] && printf '%s' "$count" > "$ARCHON_DOWNLOAD_COUNT"
		limit=\${ARCHON_DOWNLOAD_FAILURE_LIMIT:-0}
		if [ "$limit" = always ] || [ "$count" -le "$limit" ]; then
			if [ -z "$resume" ] || [ ! -s "$out" ]; then
				half=$(( ($(wc -c < "${asset}" | tr -d ' ') + 1) / 2 ))
				head -c "$half" "${asset}" > "$out"
			fi
			printf 'curl: (92) HTTP/2 stream not closed cleanly\\n' >&2
			exit 92
		fi
		if [ -n "$resume" ] && [ -s "$out" ]; then
			present_bytes=$(wc -c < "$out" | tr -d ' ')
			tail -c "+$((present_bytes + 1))" "${asset}" >> "$out"
		else
			cp "${asset}" "$out"
		fi
		;;
	*/claude.ai/install.sh)
		# Anthropic's official Claude Code installer, as a person gets it with
		# curl -fsSL https://claude.ai/install.sh | bash: it puts claude in
		# ~/.local/bin. When CLAUDE_INSTALLER_FAILS is set it puts nothing there.
		[ "\${CLAUDE_INSTALLER_FAILS:-}" = 1 ] && { printf 'curl: (22) Claude installer unavailable\\n' >&2; exit 22; }
		printf '%s\\n' 'mkdir -p "$HOME/.local/bin"' 'printf "#!/bin/sh\\nexit 0\\n" > "$HOME/.local/bin/claude"' 'chmod +x "$HOME/.local/bin/claude"'
		;;
	*) printf 'curl: not a release URL: %s\\n' "$url" >&2; exit 22 ;;
esac`,
	);

	if (!options.noLibrary) {
		mkdirSync(library, { recursive: true });
		writeFileSync(join(library, ".git"), "gitdir: ../library.git\n");
		mkdirSync(join(library, "other", "mine"), { recursive: true });
		writeFileSync(join(library, "other", "mine", "mine.yaml"), "name: mine\n");
	}

	// The installed files the version checks read, so install never reaches for the network.
	// A bare Mac has none of them: install fetches the bridge through pi and playwright
	// through npm, and the Factory's own pi through npm.
	const piAgent = join(home, ".local", "share", "factory", "pi-agent");

	if (!withoutCore) {
		// The Runs' folder starts with the fork already in place at its pin, as a Mac this
		// install already reached holds it; the Managers' folder starts without it.
		mkdirSync(join(piAgent, "git", "github.com", "bradley-mankoff", "pi-claude-bridge"), { recursive: true });
		writeFileSync(join(piAgent, "settings.json"), `${JSON.stringify({ packages: [pinnedValue("CLAUDE_BRIDGE")] }, null, 2)}\n`);
		mkdirSync(join(home, ".local", "share", "factory", "demo", "node_modules", "playwright-core"), { recursive: true });
	}

	// The Human's plain-voice skill, which the Project Managers read from its repo.
	mkdirSync(join(home, "Developer", "projects", "pi-plain-voice", "skills", "plain-voice"), { recursive: true });
	writeFileSync(join(home, "Developer", "projects", "pi-plain-voice", "skills", "plain-voice", "SKILL.md"), "# plain-voice\n");

	// A stand-in claude is on PATH unless the test asks for none, because install fetches
	// Claude Code on a Mac without one.
	if (!options.noClaudeOnPath) {stub(join(bin, "claude"), "exit 0");}

	if (options.claudeInLocalBin) {stub(join(home, ".local", "bin", "claude"), "exit 0");}

	// The pi the person already runs, at the version the test gives it, and the pi npm puts
	// in the Factory's own folder when a Mac has none. On a blank Mac the stubs run on the
	// test runner's own node binary, because a blank Mac has no node on PATH (fac-y6zb.2).
	const nodeRunner = options.blank === true ? process.execPath : "/usr/bin/env node";
	stub(join(bin, "pi"), piStub(options.personalPiVersion ?? pinnedValue("build_pi_version")));
	const piStandin = join(dir, "pi-factory");
	stub(piStandin, piStub(pinnedValue("manager_pi_version")));

	if (!withoutCore) {
		const piRoot = join(home, ".local", "share", "factory", "pi");
		mkdirSync(join(piRoot, "node_modules", ".bin"), { recursive: true });
		symlinkSync(piStandin, join(piRoot, "node_modules", ".bin", "pi"));
		mkdirSync(join(piRoot, "node_modules", "@earendil-works", "pi-coding-agent", "examples", "extensions", "subagent"), {
			recursive: true,
		});
	}

	// npm, as far as install can tell: it logs each call and puts a working `pi` in the
	// prefix it is given, so install's version check finds the Factory's own copy. A blank
	// Mac has no npm until Homebrew's node brings it (fac-y6zb.2), so the stub is left out
	// there and Homebrew's node case writes it beside its node.
	const npmStubBody = `const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const joined = args.join(" ");
fs.appendFileSync(process.env.NPM_LOG, joined + "\\n");
if (/beads-ui@[^\\s]+/.test(joined)) {
\tconst dir = ${JSON.stringify(bin)};
\tfs.mkdirSync(dir, { recursive: true });
\tfs.copyFileSync(process.env.BDUI_TEMPLATE, path.join(dir, "bdui"));
\tfs.chmodSync(path.join(dir, "bdui"), 0o755);
\tprocess.exit(0);
}
const at = args.indexOf("--prefix");
const prefix = at >= 0 ? args[at + 1] : process.cwd();
const nodeBin = path.join(prefix, "node_modules", ".bin");
fs.mkdirSync(nodeBin, { recursive: true });
fs.copyFileSync(process.env.PI_STANDIN, path.join(nodeBin, "pi"));
fs.chmodSync(path.join(nodeBin, "pi"), 0o755);
fs.mkdirSync(path.join(prefix, "node_modules", "@earendil-works", "pi-coding-agent", "examples", "extensions", "subagent"), { recursive: true });`;

	if (options.blank !== true) {
		stub(join(bin, "npm"), npmStubBody, nodeRunner);
	}

	// OpenClaw, as far as install can tell: install makes no OpenClaw call, so the
	// stand-in only writes down a call it should never get, and a test reads the log
	// to prove none was made.
	stub(join(bin, "openclaw"), `printf '%s\\n' "$*" >> "$OPENCLAW_LOG"`);
	// gh, as far as setup can tell: it logs each call, answers auth status from a state
	// file, takes the browser sign-in as approved, and prints the account's id, login and
	// name when asked for the user. The account is the test's own, not this Mac's.
	const ghState = join(home, ".gh-signed-in");
	const ghStandin = join(dir, "gh");
	stub(
		ghStandin,
		`printf '%s\\n' "$*" >> "$GH_LOG"
case "$1 $2" in
	"auth status")
		[ -f "$GH_SIGNED_IN" ] || {
			echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2
			exit 1
		}
		;;
	"auth login")
		# The browser sign-in: gh prints the one-time code and its URL and waits for the
		# person to approve, which this stand-in takes as given.
		printf '! First copy your one-time code: TEST-CODE\\nOpen this URL to continue in your web browser: https://github.com/login/device\\n'
		touch "$GH_SIGNED_IN"
		;;
	"api user")
		case "$*" in
		*"--jq .login"*) set -- $GH_ACCOUNT; printf '%s\\n' "$2" ;;
		*) printf '%s\\n' "$GH_ACCOUNT" ;;
		esac
		;;
	"repo view")
		# A repo exists on GitHub once its visibility file stands in github-standin, as
		# repo create writes it; a test writes the same file to stand up a repo that is
		# already there before the command under test runs. A redirect file stands for a
		# rename or transfer: GitHub answers the old owner/name with the new repo, its
		# owner and name included, as gh passes the redirect through.
		answer_owner="\${3%%/*}"
		repo_name="\${3##*/}"
		visibility="$HOME/github-standin/$repo_name.visibility"
		redirect="$HOME/github-standin/$repo_name.redirect"
		if [ -f "$visibility" ]; then
			answer_name="$repo_name"
		elif [ -f "$redirect" ]; then
			target="$(cat "$redirect")"
			answer_owner="\${target%%/*}"
			answer_name="\${target##*/}"
			visibility="$HOME/github-standin/$answer_name.visibility"
		else
			echo "GraphQL: Could not resolve to a Repository with the name '$repo_name'." >&2; exit 1
		fi
		is_private=false
		[ -f "$visibility" ] && [ "$(cat "$visibility")" = "private" ] && is_private=true
		printf '{"isPrivate":%s,"nameWithOwner":"%s/%s","url":"https://github.com/%s/%s"}\\n' "$is_private" "$answer_owner" "$answer_name" "$answer_owner" "$answer_name"
		;;
	"repo create")
		# A repo made from a folder is a real bare remote here, so the pushes after it
		# (the first commits, then develop) land somewhere a test can read back.
		shift 2
		repo_name=$1
		visibility="$HOME/github-standin/$repo_name.visibility"
		if [ -f "$visibility" ]; then echo "GraphQL: Name already exists on this account" >&2; exit 1; fi
		mkdir -p "$(dirname "$visibility")"
		case " $* " in
		*" --private "*) printf 'private\\n' > "$visibility" ;;
		*) printf 'public\\n' > "$visibility" ;;
		esac
		rm -f "$HOME/github-standin/$repo_name.redirect"
		case " $* " in
		*" --source . "*)
			standin="$HOME/github-standin/$repo_name.git"
			mkdir -p "$(dirname "$standin")"
			git init -q --bare "$standin"
			git remote add origin "$standin" 2>/dev/null || git remote set-url origin "$standin"
			git push -q origin HEAD
			;;
		esac
		;;
	"config set")
		# A test that sets GH_FAIL_TELEMETRY stands in for a gh whose telemetry switch
		# refuses, as a broken config write does (fac-as77.218.2); every other call succeeds.
		[ "\${GH_FAIL_TELEMETRY-}" = 1 ] && case "$*" in *"telemetry disabled"*) echo "gh: could not set telemetry" >&2; exit 1 ;; esac
		;;
esac
exit 0`,
	);

	if (options.ghSignedIn) {writeFileSync(ghState, "");}

	if (!withoutCore) {symlinkSync(ghStandin, join(bin, "gh"));}

	// herdr, as far as install can tell: its pi integration installs into the agent folder
	// PI_CODING_AGENT_DIR names, as herdr's own command does, and every other call succeeds.
	// It sits outside the stand-in folder, so a bare Mac has no herdr until brew installs it.
	const herdrStandin = join(dir, "herdr");
	stub(
		herdrStandin,
		`printf '%s\n' "$*" >> "\${HERDR_LOG:-/dev/null}"
case "$1 $2" in
	"integration install")
		[ "\${HERDR_INTEGRATION_FAILS:-}" = 1 ] && exit 1
		[ -n "\${PI_CODING_AGENT_DIR-}" ] || exit 0
		mkdir -p "$PI_CODING_AGENT_DIR/extensions"
		printf '// herdr pi integration\n' > "$PI_CODING_AGENT_DIR/extensions/herdr-agent-state.ts"
		;;
esac
exit 0`,
	);

	if (!withoutCore) {
		symlinkSync(herdrStandin, join(bin, "herdr"));
		putStandInBd(bin);
	}

	// brew, as far as setup can tell: each install is logged, and each formula puts
	// its command in Homebrew's folder, which the fake Mac's PATH holds. A Mac with
	// `noBrew` gets no brew at all, which the one-command installer refuses (fac-y6zb.2).
	// The node formula brings the JavaScript runtime and npm together: node runs on the
	// test runner's own binary, and npm is the same stub install.sh reads elsewhere.

	if (options.noBrew !== true) {
		stub(
			join(bin, "brew"),
			`printf '%s\\n' "$*" >> "$BREW_LOG"
case "$1" in
\tshellenv)
\t\tprintf 'export PATH="%s:$HOME/.homebrew/bin:$PATH"\\n' "$(cd "$(dirname "$0")" && pwd)"
\t\texit 0
\t\t;;
esac
[ "$1" = install ] || exit 0
mkdir -p "$HOME/.homebrew/bin"
case "$2" in
\tbeads) printf '#!/bin/sh\\nexit 0\\n' > "$HOME/.homebrew/bin/bd"; chmod +x "$HOME/.homebrew/bin/bd" ;;
\tgh)
\t\tcp "$GH_STANDIN" "$HOME/.homebrew/bin/gh"
\t\tchmod +x "$HOME/.homebrew/bin/gh"
\t\t;;
\therdr) cp "$HERDR_STANDIN" "$HOME/.homebrew/bin/herdr"; chmod +x "$HOME/.homebrew/bin/herdr" ;;
\tnode)
\t\tln -sfn "${process.execPath}" "$HOME/.homebrew/bin/node"
\t\tcat > "$HOME/.homebrew/bin/npm" <<'NPMSTUB'
#!${process.execPath}
${npmStubBody}
NPMSTUB
\t\tchmod +x "$HOME/.homebrew/bin/npm" ;;
esac
exit 0`,
		);
	}

	// tailscale, as far as install can tell: each call is logged and accepted, and
	// `status --json` answers as a signed-in Mac's does, naming the person's login
	// as the owner of this machine (User[Self.UserID].LoginName) and this Mac's own
	// Tailscale DNS name (Self.DNSName, trailing dot and all, as Tailscale writes it),
	// with Funnel allowed on its three ports, as a Mac that allowed it answers.
	// `funnel status --json` answers {} as this Mac's does where nothing is configured
	// for Funnel, which the door's closing reads as nothing published on its port.
	stub(
		join(bin, "tailscale"),
		String.raw`printf "%s\n" "$*" >> "$TAILSCALE_LOG"
case "$*" in
"status --json") printf '{"Self":{"UserID":7,"DNSName":"macbook.tailnet-name.ts.net.","Capabilities":["funnel","https://tailscale.com/cap/funnel-ports?ports=443,8443,10000"]},"User":{"7":{"LoginName":"person@example.com"}}}\n' ;;
"funnel status --json") printf '{}\n' ;;
esac`,
	);
	// uv, as far as install can tell: each call is logged, and a code-review-graph install
	// leaves an executable in the Factory's own tools folder, where a Run's code-map helper
	// finds it without anything outside the Factory's folders.
	stub(
		join(bin, "uv"),
		'printf "%s\\n" "$*" >> "$UV_LOG"\n' +
			'case "$*" in\n' +
			"*code-review-graph*)\n" +
			'mkdir -p "$HOME/.local/share/factory/tools/bin"\n' +
			'printf \'#!/bin/sh\\nexit 0\\n\' > "$HOME/.local/share/factory/tools/bin/code-review-graph"\n' +
			'chmod +x "$HOME/.local/share/factory/tools/bin/code-review-graph"\n' +
			";;\n" +
			"esac\n" +
			"exit 0\n",
	);

	// ps, as far as install can tell when a test names the Mac's processes: install's
	// plugin-lock check reads this list, so the test decides what runs instead of
	// depending on the Mac running it (fac-as77.55).
	if (options.processListing !== undefined) {
		stub(join(bin, "ps"), `cat <<'EOF_PS'\n${options.processListing}\nEOF_PS`);
	}

	// So the battery of the Mac that runs the tests holds no start back.
	putProgram(join(bin, "pmset"), pmsetStandIn);

	// launchd, as far as install can tell: a job it bootstraps is loaded until it is
	// booted out, so a second install leaves a loaded job alone instead of starting it
	// again. The log is what install asked; the state file is what the Mac has loaded, one
	// job a line: a label alone was loaded from this home's Library/LaunchAgents, and a
	// label, a tab and a path from that file. print answers with the path line real
	// launchd gives, which is one tab, then path = <file>. A label disable was called for is
	// a line of a second file until enable takes it out, and bootstrap refuses it, with the
	// status real launchd gives.
	stub(
		join(bin, "launchctl"),
		`printf '%s\\n' "$*" >> "$LAUNCHCTL_LOG"
loaded=$HOME/.launchctl-loaded
disabled=$HOME/.launchctl-disabled
touch "$loaded"
tab=$(printf '\\t')
is_loaded() {
	[ -e "$loaded" ] || return 1
	while IFS="$tab" read -r each rest; do [ "$each" != "$1" ] || return 0; done < "$loaded"
	return 1
}
case "$1" in
print)
	label=\${2##*/}
	while IFS="$tab" read -r each rest; do
		[ "$each" = "$label" ] || continue
		printf '%s = {\\n\\tactive count = 1\\n\\tpath = %s\\n\\tstate = running\\n}\\n' "$2" "\${rest:-$HOME/Library/LaunchAgents/$label.plist}"
		exit 0
	done < "$loaded"
	exit 1
	;;
enable | disable)
	label=\${2##*/}
	touch "$disabled"
	grep -vxF "$label" "$disabled" > "$disabled.new" || true
	[ "$1" = enable ] || printf '%s\\n' "$label" >> "$disabled.new"
	mv "$disabled.new" "$disabled"
	;;
bootstrap)
	label=\${3##*/}
	label=\${label%.plist}
	if [ -e "$disabled" ]; then
		while read -r each; do
			[ "$each" != "$label" ] || { echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5; }
		done < "$disabled"
	fi
	is_loaded "$label" || printf '%s\\n' "$label" >> "$loaded"
	exit
	;;
bootout)
	label=\${2##*/}
	is_loaded "$label" || exit 0
	: > "$loaded.new"
	while IFS= read -r line; do
		case "$line" in
		"$label" | "$label$tab"*) ;;
		*) printf '%s\\n' "$line" >> "$loaded.new" ;;
		esac
	done < "$loaded"
	mv "$loaded.new" "$loaded"
	;;
esac
exit 0`,
	);

	// beads-ui, as far as install can tell: each project's path is one workspace, keyed by
	// its path the way the running server keeps them, a start from a folder with no
	// Beads database registers nothing, and --version reports the version install.sh pins,
	// so a Mac that already runs it keeps it without install reaching for npm. The same
	// file is kept as a template outside PATH, so the npm stand-in answers a beads-ui
	// install by putting this bdui on PATH, the way the real install puts the real one
	// where the board's login job finds it.
	const bduiBody = `case "$1" in
--version|-v) printf '${pinnedValue("bdui_version")}\\n' ;;
*) printf '%s\\t%s\\n' "$PWD" "$*" >> "$BDUI_LOG" ;;
esac
case "$1" in
start)
	[ -d "$PWD/.beads" ] || exit 0
	grep -qxF "$PWD" "$BDUI_REGISTERED" || printf '%s\\n' "$PWD" >> "$BDUI_REGISTERED"
	;;
esac
exit 0`;

	stub(join(bin, "bdui"), bduiBody);
	writeFileSync(join(dir, "bdui-template"), `#!/bin/sh\n${bduiBody}\n`);
	chmodSync(join(dir, "bdui-template"), 0o755);

	// The Swift toolchain and codesign: the Factory installs no app of its own, so these
	// only record that something tried to build or sign one, and fail so that attempt
	// cannot write into the fake Mac.
	stub(join(bin, "swift"), `printf '%s\\n' "$*" >> "$SWIFT_LOG"\nexit 1`);
	stub(join(bin, "codesign"), `printf '%s\\n' "$*" >> "$CODESIGN_LOG"\nexit 1`);

	// A Mac before the core is on it has no stand-in for the core's commands, a blank one also
	// none for npm, and one without Homebrew none for brew. The links leave those names out
	// all the same, so setup must miss each of them until it installs one (fac-y6zb.2).
	const homebrewBin = join(home, ".homebrew", "bin");

	// `ps` has a stand-in only when a test names the Mac's processes, so only then is the real
	// one left out. Node has none, because stand-ins run on it, so only a blank Mac, which has
	// no JavaScript runtime until Homebrew's node brings one, goes without the real one.
	const absent = [
		...standInCommands,
		// The live Factory's own commands, in ~/.local/bin beside agy on a Mac that runs it:
		// a pretend Mac has no stand-in for them, so a bare `factory`, `gm`, `pm` or `em`
		// call would act on the live Factory (fac-as77.180.5).
		"factory",
		"gm",
		"pm",
		"em",
		...(options.processListing !== undefined ? ["ps"] : []),
		...(options.blank === true ? ["node", "npx"] : []),
	];

	const searchPath = `${bin}:${homebrewBin}:${commandsWithout(absent, process.env.PATH ?? "")}`;

	// The shell a test runs in may itself run inside a Project Manager's pane or a Run,
	// so none of its HERDR_ variables reach the Mac: project-manager/start would rename
	// the live Manager's pane with an inherited HERDR_PANE_ID through the real herdr
	// (fac-v8yg). The fixture's own HERDR_ control variables for its stand-ins are set
	// in the literal below and after it, so filtering the spread keeps those standing.
	const inherited: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(inherited)) {
		if (key.startsWith("HERDR_")) {delete inherited[key];}
	}

	// Struck again for a test that has filled its own environment since the scratch helper
	// cleaned it. XDG_CONFIG_HOME goes too: Git's global config below is this Mac's own file
	// and names no excludes file, so Git would fall back to the person's XDG ignore file.
	cleanStart(inherited);
	delete inherited.XDG_CONFIG_HOME;

	const env: NodeJS.ProcessEnv = {
		...inherited,
		HOME: home,
		GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
		GIT_CONFIG_SYSTEM: "/dev/null",
		PATH: searchPath,
		OPENCLAW_LOG: logs.openclaw,
		ARCHON_LOG: logs.archon,
		CURL_LOG: logs.curl,
		LAUNCHCTL_LOG: logs.launchctl,
		BDUI_LOG: logs.bdui,
		BDUI_REGISTERED: logs.registered,
		BDUI_TEMPLATE: join(dir, "bdui-template"),
		PI_LOG: logs.pi,
		NPM_LOG: logs.npm,
		BREW_LOG: logs.brew,
		GH_LOG: logs.gh,
		BD_CALLS_LOG: logs.bd,
		GH_SIGNED_IN: ghState,
		GH_STANDIN: ghStandin,
		GH_ACCOUNT: "4242 test-newcomer Test Newcomer",
		PI_STANDIN: piStandin,
		HERDR_STANDIN: herdrStandin,
		HERDR_LOG: logs.herdr,
		SWIFT_LOG: logs.swift,
		CODESIGN_LOG: logs.codesign,
		TAILSCALE_LOG: logs.tailscale,
		UV_LOG: logs.uv,
		PROVIDER_ADD_LOG: logs.providerAdd,
		PROVIDER_ADD_COUNT: join(dir, "provider-add.count"),
		ARCHON_DOWNLOAD_COUNT: join(dir, "archon-download.count"),
		// No test waits out install's pause between pi plugin download attempts.
		FACTORY_PROVIDER_ADD_PAUSE: "0",
		// Nor between Archon binary download attempts (fac-mre8.42).
		FACTORY_ARCHON_DOWNLOAD_PAUSE: "0",
		// No claude at the absolute Homebrew paths: the test Mac's own /opt/homebrew/bin
		// is not the stand-in Mac's, so a stand-in Mac with no claude truly has none
		// anywhere install looks (fac-as77.19.3).
		FACTORY_CLAUDE_CANDIDATES: join(dir, "no-claude-here", "claude"),
		// The stand-in by its path, so an install still running after this folder is deleted
		// fails instead of finding the real launchctl on PATH (fac-as77.176.1).
		FACTORY_LAUNCHCTL: join(bin, "launchctl"),
		// Its own Homebrew and Tailscale by their paths, so install never looks for them at
		// this Mac's real places (fac-as77.180.3): a Homebrew found at its usual prefixes
		// would put this Mac's own programs back on the stand-in Mac's PATH, and the
		// Tailscale in the Mac app is this Mac's real one. A Mac with no Homebrew has no
		// brew stand-in to name, so its variable names nothing inside its scratch folder
		// and install looks for no other.
		FACTORY_BREW_CANDIDATES: join(bin, "brew"),
		FACTORY_TAILSCALE: join(bin, "tailscale"),
	};

	if (options.claudeInstallerFails) {env.CLAUDE_INSTALLER_FAILS = "1";}

	if (options.herdrIntegrationFails) {env.HERDR_INTEGRATION_FAILS = "1";}

	if (options.providerAddFailures !== undefined) {env.PROVIDER_ADD_FAILURE_LIMIT = String(options.providerAddFailures);}

	if (options.providerAddHangs) {env.PROVIDER_ADD_HANG = "1";}

	if (options.providerAddRecordsStart) {env.PROVIDER_ADD_STARTED_LOG = logs.providerAddStarted;}

	if (options.providerAddReadsStdin) {env.PROVIDER_ADD_READS_STDIN = "1";}

	if (options.providerAddLeavesLock) {env.PROVIDER_ADD_LEAVES_LOCK = options.providerAddLeavesLock;}

	if (options.providerAddHangFirst) {env.PROVIDER_ADD_HANG_FIRST = "1";}

	if (options.archonDownloadFailures !== undefined) {env.ARCHON_DOWNLOAD_FAILURE_LIMIT = String(options.archonDownloadFailures);}

	// The Profile is the one place a Mac's settings come from, not an inherited shell.
	for (const profileKey of profileKeys) {delete env[profileKey];}

	return macIn(dir, env);
};

/**
 * Takes this Mac's own <name> off the stand-in Mac's PATH, for a test that needs a Mac without
 * it. The folder of links is swapped for one without <name>, never changed, because other Macs
 * read it too. The Mac's own stand-ins stay.
 */
export const withoutCommand = (mac: Mac, name: string): void => {
	const own = `${dirname(mac.home)}/`;

	mac.env.PATH = (mac.env.PATH ?? "")
		.split(":")
		.map((folder) => (folder.startsWith(own) ? folder : commandsWithout([name], folder)))
		.join(":");
};

/** A Mac no test is handed: the folder it stands in, the environment its commands run with, and the
 * files and links in it that name the folder, as paths inside it, and the programs its copies share. Tests get copies of it. */
type Template = { dir: string; env: Record<string, string>; naming: Naming; programs: Array<string> };

/** The templates this test file's process has built or read, by the key that names each. */
const templates = new Map<string, Template>();

/** Copy a template to `dir`, which does not exist yet, answering to its own paths there: a copy that
 * still named the template would write into it or run another Mac's commands. The stand-ins' logs come
 * along, holding the calls the template's install made as the copy's own history. */
const copyTemplate = (template: Template, dir: string): Template => {
	// The files keep their times, by which Python knows that the modules the template compiled still
	// fit their source.
	cloneFolder(template.dir, dir);

	nameCopy(template.dir, dir, template.naming);
	linkPrograms(template.dir, dir, template.programs);

	const env = Object.fromEntries(Object.entries(template.env).map(([name, value]) => [name, value.replaceAll(template.dir, dir)]));

	// These count the attempts a coming install must make afresh.
	for (const counter of [env.PROVIDER_ADD_COUNT, env.ARCHON_DOWNLOAD_COUNT]) {
		if (counter) {rmSync(counter, { force: true });}
	}

	return { dir, env, naming: template.naming, programs: template.programs };
};

/**
 * The folder every test file in one check shares, or none. `scripts/check` gives the
 * whole run one parent folder in $TMPDIR and runs every test file under it, so a
 * template published there is built once for the check instead of once per file; a
 * bare `node --test` run gives each file its own parent, named for its own process,
 * and shares nothing. Importing scratch.ts has already settled which of the two
 * $TMPDIR names.
 */
const sharedTemplateRoot = (): string | undefined => {
	const owner = /^factory-check-(\d+)-/.exec(basename(tmpdir()));

	return owner && Number(owner[1]) !== process.pid ? tmpdir() : undefined;
};

/** Block this process for `ms`, so a test file waiting on a shared template does not spin. */
const sleepSync = (ms: number): void => {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/** Whether a parsed value is the template a test file published at `dir`. */
const isTemplateAt = (dir: string, value: unknown): value is Template =>
	typeof value === "object" && value !== null && "dir" in value && value.dir === dir && "env" in value && "naming" in value;

/**
 * The template `key` names in the check's shared folder `root`: the one a test file in
 * this check published, or `build`'s, published here under a claim folder one process at
 * a time holds. What a copy needs to know of it is written beside its folder last and in one
 * step, so where that file stands the template is finished. A claim standing untouched
 * past two minutes (longer than any install here) is taken over, as its builder is gone.
 * The check removes its scratch when it ends, so templates never outlive the tree they
 * were built from.
 */
const sharedTemplate = (root: string, key: string, build: () => Template): Template => {
	const dir = join(root, `factory-installed-template-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`);
	const record = `${dir}.json`;
	const claim = `${dir}.claim`;
	const deadline = Date.now() + 180_000;

	const read = (): Template => {
		const template: unknown = JSON.parse(readFileSync(record, "utf8"));

		if (!isTemplateAt(dir, template)) {throw new Error(`${record} holds no readable template`);}

		return template;
	};

	while (true) {
		if (existsSync(record)) {return read();}

		try {
			mkdirSync(claim);
		} catch {
			try {
				if (Date.now() - statSync(claim).mtimeMs > 120_000) {
					rmSync(claim, { recursive: true, force: true });
					continue;
				}
			} catch {
				continue;
			}

			if (Date.now() > deadline) {throw new Error(`timed out waiting for the shared template at ${dir}`);}

			sleepSync(100);
			continue;
		}

		try {
			if (existsSync(record)) {return read();}

			const built = build();

			// What a builder that died halfway left.
			rmSync(dir, { recursive: true, force: true });
			const published = copyTemplate(built, dir);

			writeFileSync(`${record}.part`, JSON.stringify(published));
			renameSync(`${record}.part`, record);

			return published;
		} finally {
			rmSync(claim, { recursive: true, force: true });
		}
	}
};

/** A template made by running `build` on the Mac `start` gives. */
const buildTemplate = (build: (mac: Mac) => void, start: () => Mac): Template => {
	const mac = start();

	build(mac);
	const dir = dirname(mac.home);
	// Compiled once here, or every copy would compile what its first command loads.
	spawnSync("python3", ["-m", "compileall", "-q", join(mac.home, ".local", "share", "factory", "bin", "factory_core")]);

	// The release tree is a copy of this repo's files, made before the folder existed, so no file in it names it.
	const { files, links, others } = namingItself(dir, [join("home", ".local", "share", "factory", "release")]);

	const env = Object.fromEntries(Object.entries(mac.env).flatMap(([name, value]) => value === undefined ? [] : [[name, value]]));

	// The stand-ins and the installed commands. An install writes over some other programs in place.
	const shared = ["bin", join("home", ".local", "share", "factory", "bin"), join("home", ".local", "share", "factory", "project-manager")];
	const programs = others.filter((inside) => shared.some((folder) => inside.startsWith(`${folder}/`)) && statSync(join(dir, inside)).mode & 0o100);
	sharePrograms(dir, programs);

	return { dir, env, naming: { files, links }, programs };
};

/** A Mac copied for one test from the template `key` names, which `make` gives this process once. */
const macFromTemplate = (key: string, make: () => Template): Mac => {
	const template = templates.get(key) ?? make();

	templates.set(key, template);
	const copy = copyTemplate(template, join(scratchDir("factory-install-"), "mac"));

	return macIn(copy.dir, copy.env);
};

/**
 * A Mac with the Factory installed by `build` on a template, copied afresh for this
 * test (fac-as77.158.1). The first test in a file that names a `key` builds the template:
 * it takes the Mac `start` gives, a new one unless told otherwise, seeds it and installs on
 * it in `build`, and hands it to no test; every test naming the same key gets a copy (retargeted to
 * where it stands) whose stand-in logs hold the template install's calls. The key must
 * name everything `build` and `start` do differently, or a test would be handed
 * another test's Mac. A test about a first install, or one whose install must fail,
 * retry or download, keeps its own `makeMac` and `install`; this is for a test that
 * asks what an installed Factory does, or what a second install, a changed choice or
 * an update does on one. An install on a copy is a second install, which skips what the
 * template's did: files a first install must meet are put there before it, on a
 * `makeMac` or in `build`.
 */
export const preparedMac = (key: string, build: (mac: Mac) => void, start: () => Mac = makeMac): Mac =>
	macFromTemplate(key, () => buildTemplate(build, start));

/**
 * A Mac with the Factory installed from `options`, copied from a template one install
 * built for those options — with `installArgs` passed to that one install, as
 * `--claude` is. The template's install must succeed; a test whose install fails,
 * retries or downloads keeps its own `makeMac` and `install`, because it asks
 * about the install run itself.
 */
export const installedMac = (options: MakeMacOptions & { installArgs?: Array<string> } = {}): Mac => {
	const { installArgs, ...macOptions } = options;
	const key = `installed:${JSON.stringify(Object.fromEntries(Object.entries(options).sort(([a], [b]) => (a < b ? -1 : 1))))}`;

	const build = (mac: Mac): void => {
		const result = mac.install(installArgs ?? []);

		if (result.status !== 0) {throw new Error(`installing the template Mac failed (${result.status}):\n${result.stdout}\n${result.stderr}`);}
	};

	const make = (): Template => buildTemplate(build, () => makeMac(macOptions));
	const root = sharedTemplateRoot();

	return macFromTemplate(key, root ? () => sharedTemplate(root, key, make) : make);
};

/**
 * Copy the tree at `source` into the folder `dest`, minus the git folder, the Beads
 * database, the live project environment and the build tooling a release never ships.
 * The copy is made with rsync's `--omit-dir-times`, so no folder in it carries the
 * source tree's own modification time — not the top folder while the copy is still
 * being filled, which is when a nested check once deleted one (fac-as77.139.1):
 * `rsync -a` puts the source's old time on the top folder at the start of the copy,
 * so a copy of a checkout untouched for over six hours looks like a leftover to the
 * start sweeps in scripts/check and tests/fixtures/scratch.ts for the whole time it
 * is being filled, and restamping it afterwards would leave that window stale.
 * Folders in the copy therefore keep the time they were made at, while files inside
 * keep their times, as a release unpacking would leave them.
 */
const copyTree = (source: string, dest: string): void => {
	mkdirSync(dest, { recursive: true });
	execFileSync("rsync", ["-a", "--omit-dir-times", "--exclude", ".git", "--exclude", ".beads", "--exclude", ".archon", "--exclude", "node_modules", "--exclude", ".code-review-graph", `${source}/`, dest]);
};

/**
 * A copy of the Factory's tree with no .git folder, as a release archive unpacks: the
 * working tree's files, including uncommitted changes, minus what a release never
 * ships. `source` is the tree to copy, this checkout unless a test names another, as
 * tests/scratch.test.ts does with an old-stamped tree. The copy is a registered
 * scratch folder, removed when the test file ends.
 */
export const unpackedCopy = (source: string = repoRoot): string => {
	const copy = scratchDir("factory-release-");
	copyTree(source, copy);

	return copy;
};

const releaseSource = "https://example.com/factory/releases/tag/v9.9.9-test";

/**
 * A release archive standing in for GitHub (fac-y6zb.2): a tarball of the Factory's tree
 * with a top-level folder, as the source archive a release tag unpacks, minus the git
 * folder, the Beads database, the live project environment and the build tooling a release
 * never ships. The one-command installer unpacks it instead of downloading, so no test
 * reaches the network, and records the version and source beside it. Made once for the tests of a
 * file, which only read it.
 */
export const releaseArchive = once(() => {
	const stage = scratchDir("factory-release-stage-");
	const version = "9.9.9-test";
	copyTree(repoRoot, join(stage, `factory-${version}`));
	const archive = join(scratchDir("factory-release-archive-"), "factory.tar.gz");
	execFileSync("tar", ["-czf", archive, "-C", stage, `factory-${version}`]);

	return { archive, version, source: releaseSource };
});

/**
 * A project repo on this temporary Mac, ready for install: git and Beads as `bd init`
 * leaves them, a .env holding the check command, and an entry in the one list of projects
 * (~/.config/factory/projects), so install's per-project setup loop reaches it.
 */
export const projectRepo = (mac: Mac): string => {
	const repo = join(mac.home, "repo");
	mkdirSync(join(repo, ".beads"), { recursive: true });
	execFileSync("git", ["init", "-q", repo]);
	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(join(repo, ".archon", ".env"), "FACTORY_CHECK=true\n");
	writeFileSync(join(mac.home, ".config", "factory", "projects"), `${repo}\n`);

	return repo;
};

/** Read a log a stand-in wrote; a command never run leaves no file. */
export const logOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

/** The pi calls install made, by the agent folder each ran for.
 *
 * A call can name no folder: install probes `pi --version` with no agent folder to
 * decide whether to fetch pi, and the stand-in records that probe with an empty folder.
 * The parse stays total over those lines (folder "", command the probe), because
 * trimming the log would eat the leading tab that marks the empty folder and leave a
 * line with no command to read (fac-8rq).
 *
 * An install gets the Runs' packages in a copy that then takes the place of theirs
 * (factory_core/run_packages.py), so a call for that copy is given as one for the Runs' folder. */
export const piCalls = (log: string): Array<{ folder: string; command: string }> =>
	log
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => {
			const tab = line.indexOf("\t");

			return tab < 0 ? { folder: line, command: "" } : { folder: line.slice(0, tab).replace(/run-packages\/next$/, "pi-agent"), command: line.slice(tab + 1) };
		});

/** Runs a test's body on a Mac, and removes the Mac whether or not it held. */
export const withMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** An install that must succeed, as all it printed. */
export const installed = (mac: Mac): string => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout + result.stderr;
};

/** A step of install.sh that must succeed on this Mac, as all it printed. */
export const stepped = (mac: Mac, commands: string): string => {
	const result = mac.step(commands);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout + result.stderr;
};

/** Brings the old lines over into ADDONS and PARTS, as an install does first, and gives what it printed. */
export const carried = (mac: Mac): string =>
	stepped(mac, 'addons_py carry --profile "$profile" --person-dir "$HOME/.pi/agent"');
