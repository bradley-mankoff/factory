/**
 * One temporary Mac, for the tests whose seam is installation: a HOME with the files a Mac
 * already has, and stand-ins on PATH for the commands scripts/install.sh calls outside the
 * Factory (OpenClaw, Archon, the release's curl, herdr, tailscale, launchd, pi, npm, brew, uv and
 * bdui). A test reads back the files install leaves on that Mac and the log each stand-in
 * wrote; nothing looks inside install.sh. `bare` gives a Mac before the Factory's core is
 * on it, which setup must bring up.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const repoRoot = join(import.meta.dirname, "..", "..");

/** The example Profile this repo ships, before install copies it to a Mac. */
export const shippedProfile = (): string => readFileSync(join(repoRoot, "config", "profile"), "utf8");

/**
 * The value scripts/install.sh pins under one name at its top, read the way the installer
 * reads it. Its top is the one place the version sets live (`map/paths.txt`), so a Mac that
 * stands in for this one reports that release rather than a copy of the number here.
 */
export const pinnedValue = (name: string): string => {
	const line = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8")
		.split("\n")
		.find((each) => each.startsWith(`${name}=`));

	if (!line) {throw new Error(`scripts/install.sh pins no ${name}`);}

	return line.slice(name.length + 1);
};

/**
 * A Profile a Mac that keeps its work local writes for itself: the squash landing, the
 * worktree shape, no outer layer, the outside add-ons ticked, and placeholder repos and
 * folders. No such Profile ships in this repo (fac-qpv.6.7); a test that needs one writes
 * it here. It names `commands` and `login-jobs`, so its install keeps the command links
 * and login jobs: a test that needs the neutral stranger's install uses no Profile and
 * gets the shipped example instead (fac-amz.5).
 */
export const squashProfile =
	[
		"# A Mac whose Profile keeps its work local.",
		"LANDING=squash",
		"WORKSPACE=worktree",
		"OUTER_LAYER=none",
		'PROTECTED_TARGETS="myrepo:main,develop otherrepo"',
		'FACTORY_ADDONS="commands login-jobs"',
		"PM_MODEL=chain/pm",
		"BOARD_PORT=3917",
		"CHAINS=$HOME/.config/factory/chains.json",
		"ARCHON_HOME=$HOME/factory-local/.archon",
		"LIBRARY=$HOME/factory-local/.archon/workflows",
	].join("\n") + "\n";

/** A stand-in at one edge of the system: a command that writes down how it was called.
 * `interpreter` is what runs it, `/bin/sh` unless the stand-in needs another. */
export const stub = (path: string, body: string, interpreter = "/bin/sh") => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `#!${interpreter}\n${body}\n`);
	chmodSync(path, 0o755);
};

export type Mac = {
	home: string;
	profile: string;
	env: NodeJS.ProcessEnv;
	logs: {
		openclaw: string;
		// The approvals file install last sent back with `openclaw approvals set`, whole: a
		// test reads it as one JSON document.
		approvals: string;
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
		// Each `uv tool install` install asks for, so a test sees whether it ensured code-review-graph.
		uv: string;
		swift: string;
		codesign: string;
	};
	install: () => { status: number | null; stdout: string; stderr: string };
};

/** Every key a Profile may set, so a test never inherits the live Factory through its own shell.
 * A key the test Profile leaves out must resolve to nothing, never the live ARCHON_HOME or
 * LIBRARY every Run and Manager shell exports (fac-kdzp). */
const profileKeys = [
	"ARCHON_HOME",
	"LIBRARY",
	"CHAINS",
	"RUN_EXTENSIONS",
	"RUN_PACKAGES",
	"PM_PACKAGES",
	"PM_EXTENSIONS",
	"PM_SKILLS_DIR",
	"GIT_NAME",
	"GIT_EMAIL",
	"PM_MODEL",
	"BOARD_PORT",
	"PROJECTS_DIR",
	"FACTORY_ADDONS",
	"VETTED_EXTENSIONS",
	"PHONE",
	"FACTORYCLAW_MODEL",
	"FACTORYCLAW_THINKING",
	"LANDING",
	"PROTECTED_TARGETS",
	"OUTER_LAYER",
	"CONNECTORS",
	"WORKSPACE",
	"DEMOS_URL",
	"DEMOS_SERVE",
];

/** The value a Profile gives a key, read the way the scripts read it: source it and ask. */
export const profileValue = (home: string, path: string, key: string): string => {
	const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };

	for (const profileKey of profileKeys) {delete env[profileKey];}

	return execFileSync("/bin/sh", ["-c", '. "$1"\neval "value=\\$$2"\nprintf "%s" "$value"', "sh", path, key], {
		encoding: "utf8",
		env,
	});
};

/**
 * One temporary Mac: a HOME with the files this Mac already has, and stand-ins on PATH for
 * the commands install calls outside the Factory. With a Profile already in place, install
 * must follow it; with none, install ships the example. `archonVersion` is the Archon the
 * Mac starts with: the pinned release by default, and an earlier one for a test that
 * watches install move it. `pluginReloadFails` makes OpenClaw refuse a plugin reload, as a
 * gateway still draining its admitted work does. `bare` is a Mac before the Factory's core
 * is on it: no Archon, no Factory pi, none of the four core commands on PATH, and
 * `personalPiVersion` the version of the `pi` the person already runs. `brew` installs into
 * `~/.homebrew/bin`, which that Mac's PATH holds. `ghSignedIn` starts a Mac whose GitHub
 * command line tool is already signed in, as one that connected on an earlier run.
 */
/** pi, as the tests' stand-in: it logs its agent folder and arguments, reports the version
 * it was made with, and records an install in the agent folder's settings.json. */
const piStub = (version: string): string => `const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.PI_LOG, (process.env.PI_CODING_AGENT_DIR ?? "") + "\\t" + args.join(" ") + "\\n");
if (args[0] === "--version") process.stdout.write("${version}\\n");
// pi install records the source in the agent folder's settings.json, as pi does, so a test
// reads the list a session there loads and not only the call install made.
if (args[0] === "install") {
	const dir = process.env.PI_CODING_AGENT_DIR;
	const file = path.join(dir, "settings.json");
	const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
	const packages = settings.packages ?? [];
	if (!packages.includes(args[1])) packages.push(args[1]);
	settings.packages = packages;
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\\n");
}`;

export const makeMac = (options: {
	profile?: string;
	profileExtra?: string;
	archonVersion?: string;
	pluginReloadFails?: boolean;
	// Makes herdr's pi integration fail, as a broken integration does, so a test sees whether
	// an install keeps going without it.
	herdrIntegrationFails?: boolean;
	bare?: boolean;
	personalPiVersion?: string;
	ghSignedIn?: boolean;
} = {}): Mac => {
	const dir = mkdtempSync(join(tmpdir(), "factory-install-"));
	const home = join(dir, "home");
	const bin = join(dir, "bin");

	const logs = {
		openclaw: join(dir, "openclaw.log"),
		approvals: join(dir, "approvals.log"),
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
		// Swift and codesign, which the Factory installs no app with; a test reads these to
		// prove install builds and signs nothing.
		swift: join(dir, "swift.log"),
		codesign: join(dir, "codesign.log"),
		// Each `tailscale serve` install runs, so a test sees whether install published
		// the demo folder to the tailnet.
		tailscale: join(dir, "tailscale.log"),
		uv: join(dir, "uv.log"),
	};

	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	const profile = join(home, ".config", "factory", "profile");

	if (options.profile) {writeFileSync(profile, options.profile + (options.profileExtra ?? ""));}
	// The Human's skill folders, where install links the Factory's skills.
	mkdirSync(join(home, ".agents", "skills"), { recursive: true });
	mkdirSync(join(home, ".pi", "agent"), { recursive: true });

	// FactoryClaw's OpenClaw workspace, which a Mac with an outer layer has before install
	// runs; a Mac whose Profile names none has no such folder. A Mac with no Profile gets
	// the shipped example.
	if (!options.profile || profileValue(home, profile, "OUTER_LAYER") === "factoryclaw") {
		mkdirSync(join(home, ".openclaw", "workspace-factoryclaw"), { recursive: true });
	}

	// Where the launchd jobs go, as every Mac has it.
	mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
	mkdirSync(bin, { recursive: true });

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

	/** An Archon binary that behaves as far as install can tell: it names its version, logs
	 * each call, writes its provider receipt on `provider add`, adds its archon-cli skill
	 * under the path `skill add` is given, and lists no aliases. The skill text is the
	 * shape install stamps, not Archon's own words: one reference file teaching the gate
	 * verbs the Factory answers another way. */
	const archonStub = (version: string): string => `
printf 'ARCHON_HOME=%s LIBRARY=%s args=%s\\n' "\${ARCHON_HOME-}" "\${LIBRARY-}" "$*" >> "$ARCHON_LOG"
case "$1" in --version) printf 'archon ${version}\\n' ;; esac
case "$1 $2" in
	"provider add")
		mkdir -p "$(dirname "${receipt}")"
		printf '{"tag": "${version}", "descriptor": {"protocol": 3}}\\n' > "${receipt}"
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
	esac
# bin/archon-roles lists the aliases to unset the install-scope ones it does not set;
# this Mac starts with none, and no install test seeds one.
case "$1 $2 $3" in "ai alias list") printf '{"aliases": []}\\n' ;; esac
exit 0`;

	if (!options.bare) {
		stub(join(archonHome, "bin", "archon"), archonStub(archonVersion));
		mkdirSync(dirname(receipt), { recursive: true });
		writeFileSync(receipt, `{"tag": "${archonVersion}", "descriptor": {"protocol": 3}}\n`);
	}

	// The release asset a download gets, and the checksums file that names it: a binary for
	// the pinned release, so a Mac on an earlier one can be moved without the network.
	const asset = join(dir, "archon-release");
	const assetName = `archon-${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;
	writeFileSync(asset, `#!/bin/sh\n${archonStub(pinnedArchon)}\n`);
	chmodSync(asset, 0o755);
	stub(
		join(bin, "curl"),
		`printf '%s\\n' "$*" >> "$CURL_LOG"
url=''
out=''
while [ $# -gt 0 ]; do
	case "$1" in
		-o) out=$2; shift 2 ;;
		-*) shift ;;
		*) url=$1; shift ;;
	esac
done
case "$url" in
	*/checksums.txt) printf '%s  %s\\n' "$(shasum -a 256 "${asset}" | cut -d' ' -f1)" "${assetName}" ;;
	*/${assetName}) cp "${asset}" "$out" ;;
	*) printf 'curl: not a release URL: %s\\n' "$url" >&2; exit 22 ;;
esac`,
	);
	mkdirSync(library, { recursive: true });
	writeFileSync(join(library, ".git"), "gitdir: ../library.git\n");
	mkdirSync(join(library, "other", "mine"), { recursive: true });
	writeFileSync(join(library, "other", "mine", "mine.yaml"), "name: mine\n");

	// The installed files the version checks read, so install never reaches for the network.
	// A bare Mac has none of them: install fetches the bridge through pi and playwright
	// through npm, and the Factory's own pi through npm.
	const piAgent = join(home, ".local", "share", "factory", "pi-agent");

	if (!options.bare) {
		mkdirSync(join(piAgent, "npm", "node_modules", "pi-claude-bridge"), { recursive: true });
		writeFileSync(join(piAgent, "npm", "node_modules", "pi-claude-bridge", "package.json"), `{"version": "${pinnedValue("bridge").split("@")[1]}"}\n`);
		mkdirSync(join(home, ".local", "share", "factory", "demo", "node_modules", "playwright-core"), { recursive: true });
	}

	// The Human's plain-voice skill, which FactoryClaw's workspace copies.
	mkdirSync(join(home, "Developer", "projects", "pi-plain-voice", "skills", "plain-voice"), { recursive: true });
	writeFileSync(join(home, "Developer", "projects", "pi-plain-voice", "skills", "plain-voice", "SKILL.md"), "# plain-voice\n");

	// The pi the person already runs, at the version the test gives it, and the pi npm puts
	// in the Factory's own folder when a Mac has none.
	stub(join(bin, "pi"), piStub(options.personalPiVersion ?? pinnedValue("build_pi_version")), "/usr/bin/env node");
	const piStandin = join(dir, "pi-factory");
	stub(piStandin, piStub(pinnedValue("manager_pi_version")), "/usr/bin/env node");

	if (!options.bare) {
		const piRoot = join(home, ".local", "share", "factory", "pi");
		mkdirSync(join(piRoot, "node_modules", ".bin"), { recursive: true });
		symlinkSync(piStandin, join(piRoot, "node_modules", ".bin", "pi"));
		mkdirSync(join(piRoot, "node_modules", "@earendil-works", "pi-coding-agent", "examples", "extensions", "subagent"), {
			recursive: true,
		});
	}

	// npm, as far as install can tell: it logs each call and puts a working `pi` in the
	// prefix it is given, so install's version check finds the Factory's own copy.
	stub(
		join(bin, "npm"),
		`const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.NPM_LOG, args.join(" ") + "\\n");
const at = args.indexOf("--prefix");
const prefix = at >= 0 ? args[at + 1] : process.cwd();
const nodeBin = path.join(prefix, "node_modules", ".bin");
fs.mkdirSync(nodeBin, { recursive: true });
fs.copyFileSync(process.env.PI_STANDIN, path.join(nodeBin, "pi"));
fs.chmodSync(path.join(nodeBin, "pi"), 0o755);
fs.mkdirSync(path.join(prefix, "node_modules", "@earendil-works", "pi-coding-agent", "examples", "extensions", "subagent"), { recursive: true });`,
		"/usr/bin/env node",
	);
	// OpenClaw, as far as install can tell: each call is logged, `config set` writes the
	// value into the Mac's own openclaw.json and `config get` reads it back, the way
	// OpenClaw's CLI does. `models list --agent` applies OpenClaw's rule that an agent's
	// model resolves only when models.providers holds a matching models[] entry.
	const openclawConfig = join(home, ".openclaw", "openclaw.json");
	stub(
		join(bin, "openclaw"),
		`const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.OPENCLAW_LOG, args.join(" ") + "\\n");
const read = () => {
	try {
		return JSON.parse(fs.readFileSync(process.env.OPENCLAW_CONFIG, "utf8"));
	} catch {
		return {};
	}
};
const at = (path) => path.split(".").reduce((value, key) => (value == null ? undefined : value[key]), read());
const put = (path, value) => {
	const data = read();
	const keys = path.split(".");
	let node = data;
	for (const key of keys.slice(0, -1)) {
		if (node[key] == null || typeof node[key] !== "object") node[key] = {};
		node = node[key];
	}
	node[keys[keys.length - 1]] = value;
	fs.writeFileSync(process.env.OPENCLAW_CONFIG, JSON.stringify(data, null, 2) + "\\n");
};
const reply = (value) => process.stdout.write(JSON.stringify(value, null, 2) + "\\n");
const deny = (message) => {
	reply({ ok: false, error: { type: "cli_error", message } });
	process.exit(1);
};
switch (args[0] + " " + args[1]) {
	case "plugins inspect":
		break;
	case "plugins reload":
		if (process.env.OPENCLAW_PLUGIN_RELOAD_FAILS === "1") {
			process.stderr.write("openclaw: the previous plugin generation stays active\\n");
			process.exit(1);
		}
		break;
	case "approvals get":
		reply({ file: {} });
		break;
	case "approvals set":
		fs.writeFileSync(process.env.APPROVALS_LOG, fs.readFileSync(0, "utf8"));
		break;
	case "sessions --agent":
		// FactoryClaw's Telegram chat, which a Mac has before install sets up a project.
		reply({ sessions: [{ key: "agent:factoryclaw:telegram:direct:1" }] });
		break;
	case "config set":
		put(args[2], args.includes("--strict-json") ? JSON.parse(args[3]) : args[3]);
		break;
	case "config get": {
		const value = at(args[2]);
		if (value === undefined) deny("Config path is valid but unset: " + args[2]);
		reply(value);
		break;
	}
	case "models list": {
		const agent = args[args.indexOf("--agent") + 1];
		const model = String(at("agents.entries." + agent + ".model"));
		const provider = model.split("/")[0];
		const id = model.split("/").slice(1).join("/");
		const models = at("models.providers." + provider + ".models") || [];
		if (!models.some((entry) => entry.id === id))
			deny("Unknown model: " + model + ". Found agents.entries." + agent + ".model but no matching models.providers." + provider + ".models[] entry.");
		reply({ count: 1, models: [{ key: model }] });
		break;
	}
}
`,
		"/usr/bin/env node",
	);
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
	"api user") printf '%s\\n' "$GH_ACCOUNT" ;;
	"repo view") printf 'https://github.com/test-newcomer/%s\\n' "$3" ;;
esac
exit 0`,
	);

	if (options.ghSignedIn) {writeFileSync(ghState, "");}

	if (!options.bare) {symlinkSync(ghStandin, join(bin, "gh"));}

	// herdr, as far as install can tell: its pi integration installs into the agent folder
	// PI_CODING_AGENT_DIR names, as herdr's own command does, and every other call succeeds.
	// It sits outside the stand-in folder, so a bare Mac has no herdr until brew installs it.
	const herdrStandin = join(dir, "herdr");
	stub(
		herdrStandin,
		`case "$1 $2" in
	"integration install")
		[ "\${HERDR_INTEGRATION_FAILS:-}" = 1 ] && exit 1
		[ -n "\${PI_CODING_AGENT_DIR-}" ] || exit 0
		mkdir -p "$PI_CODING_AGENT_DIR/extensions"
		printf '// herdr pi integration\n' > "$PI_CODING_AGENT_DIR/extensions/herdr-agent-state.ts"
		;;
esac
exit 0`,
	);

	if (!options.bare) {symlinkSync(herdrStandin, join(bin, "herdr"));}
	// brew, as far as setup can tell: each install is logged, and the three formulae put
	// their command in Homebrew's folder, which the fake Mac's PATH holds.
	stub(
		join(bin, "brew"),
		`printf '%s\\n' "$*" >> "$BREW_LOG"
[ "$1" = install ] || exit 0
mkdir -p "$HOME/.homebrew/bin"
case "$2" in
	beads) printf '#!/bin/sh\\nexit 0\\n' > "$HOME/.homebrew/bin/bd"; chmod +x "$HOME/.homebrew/bin/bd" ;;
	gh)
		cp "$GH_STANDIN" "$HOME/.homebrew/bin/gh"
		chmod +x "$HOME/.homebrew/bin/gh"
		;;
	herdr) cp "$HERDR_STANDIN" "$HOME/.homebrew/bin/herdr"; chmod +x "$HOME/.homebrew/bin/herdr" ;;
esac
exit 0`,
	);
	// tailscale, as far as install can tell: each serve call is logged and accepted.
	stub(join(bin, "tailscale"), String.raw`printf "%s\n" "$*" >> "$TAILSCALE_LOG"`);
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
	// launchd, as far as install can tell: a job it bootstraps is loaded until it is
	// booted out, so a second install leaves a loaded job alone instead of starting it
	// again. The log is what install asked; the state file is what the Mac has loaded.
	stub(
		join(bin, "launchctl"),
		`printf '%s\\n' "$*" >> "$LAUNCHCTL_LOG"
loaded=$HOME/.launchctl-loaded
touch "$loaded"
case "$1" in
print)
	label=$(printf '%s' "$2" | sed 's|.*/||')
	grep -qxF "$label" "$loaded"
	exit
	;;
bootstrap)
	label=$(basename "$3" .plist)
	grep -qxF "$label" "$loaded" && exit 0
	printf '%s\\n' "$label" >> "$loaded"
	exit
	;;
bootout)
	label=$(printf '%s' "$2" | sed 's|.*/||')
	grep -vxF "$label" "$loaded" > "$loaded.new" || true
	mv "$loaded.new" "$loaded"
	;;
esac
exit 0`,
	);
	// beads-ui, as far as install can tell: each project's path is one workspace, keyed by
	// its path the way the running server keeps them, and a start from a folder with no
	// Beads database registers nothing.
	stub(
		join(bin, "bdui"),
		`printf '%s\\t%s\\n' "$PWD" "$*" >> "$BDUI_LOG"
case "$1" in
start)
	[ -d "$PWD/.beads" ] || exit 0
	grep -qxF "$PWD" "$BDUI_REGISTERED" || printf '%s\\n' "$PWD" >> "$BDUI_REGISTERED"
	;;
esac
exit 0`,
	);

	// The Swift toolchain and codesign: the Factory installs no app of its own, so these
	// only record that something tried to build or sign one, and fail so that attempt
	// cannot write into the fake Mac.
	stub(join(bin, "swift"), `printf '%s\\n' "$*" >> "$SWIFT_LOG"\nexit 1`);
	stub(join(bin, "codesign"), `printf '%s\\n' "$*" >> "$CODESIGN_LOG"\nexit 1`);

	// The PATH every stand-in sits on, Homebrew's folder beside it, and, for a bare Mac, a
	// folder of links to this Mac's own commands except the four the core installs and the
	// pi and brew the person may already have: setup must miss each of them until it installs
	// one. A non-bare Mac keeps this Mac's PATH, as it has them already.
	const homebrewBin = join(home, ".homebrew", "bin");
	let searchPath = `${bin}:${homebrewBin}:${process.env.PATH}`;

	if (options.bare) {
		const real = join(dir, "real-bin");
		mkdirSync(real, { recursive: true });
		const absent = new Set(["archon", "bd", "gh", "herdr", "pi", "brew"]);

		for (const folder of (process.env.PATH ?? "").split(":")) {
			if (!folder) {continue;}
			let names: Array<string>;

			try {
				names = readdirSync(folder);
			} catch {
				continue;
			}

			for (const name of names) {
				if (absent.has(name) || existsSync(join(real, name))) {continue;}

				try {
					symlinkSync(join(folder, name), join(real, name));
				} catch {
					// A folder that vanished or a name another folder already linked.
				}
			}
		}

		searchPath = `${bin}:${homebrewBin}:${real}`;
	}

	// The shell a test runs in may itself run inside a Project Manager's pane or a Run,
	// so none of its HERDR_ variables reach the Mac: project-manager/start would rename
	// the live Manager's pane with an inherited HERDR_PANE_ID through the real herdr
	// (fac-v8yg). The fixture's own HERDR_ control variables for its stand-ins are set
	// in the literal below and after it, so filtering the spread keeps those standing.
	const inherited: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(inherited)) {
		if (key.startsWith("HERDR_")) {delete inherited[key];}
	}

	const env: NodeJS.ProcessEnv = {
		...inherited,
		HOME: home,
		PATH: searchPath,
		OPENCLAW_LOG: logs.openclaw,
		OPENCLAW_CONFIG: openclawConfig,
		APPROVALS_LOG: logs.approvals,
		ARCHON_LOG: logs.archon,
		CURL_LOG: logs.curl,
		LAUNCHCTL_LOG: logs.launchctl,
		BDUI_LOG: logs.bdui,
		BDUI_REGISTERED: logs.registered,
		PI_LOG: logs.pi,
		NPM_LOG: logs.npm,
		BREW_LOG: logs.brew,
		GH_LOG: logs.gh,
		GH_SIGNED_IN: ghState,
		GH_STANDIN: ghStandin,
		GH_ACCOUNT: "4242 test-newcomer Test Newcomer",
		PI_STANDIN: piStandin,
		HERDR_STANDIN: herdrStandin,
		SWIFT_LOG: logs.swift,
		CODESIGN_LOG: logs.codesign,
		TAILSCALE_LOG: logs.tailscale,
		UV_LOG: logs.uv,
	};

	if (options.pluginReloadFails) {env.OPENCLAW_PLUGIN_RELOAD_FAILS = "1";}

	if (options.herdrIntegrationFails) {env.HERDR_INTEGRATION_FAILS = "1";}
	// The Profile is the one place a Mac's settings come from, not an inherited shell.
	for (const profileKey of profileKeys) {delete env[profileKey];}

	const install = () => spawnSync(join(repoRoot, "scripts", "install.sh"), [], { cwd: home, encoding: "utf8", env });

	return { home, profile, env, logs, install };
};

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
