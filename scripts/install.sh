#!/bin/sh
# Installs the Factory, or sets up one project for it.
#
#   scripts/install.sh                          install the Factory, then set up again
#                                               every project in ~/.config/factory/projects
#   scripts/install.sh --claude                 install the Factory with the Claude bridge,
#                                               and record that choice in the Profile
#   scripts/install.sh <repo> ["<check cmd>"]   set up one project and add it to that
#                                               list; the check command is needed the
#                                               first time only
#   scripts/install.sh --versions               install only the pinned Archon, its pi
#                                               provider and the Factory's own pi, which the
#                                               guided first run's Archon step uses
#                                               (SETUP.md, fac-amz.1)
#
# Everything the Factory installs is under ~/.local/share/factory, its one root (the
# Human, 2026-10-21), except Archon's home, which the Profile names; the settings a person
# edits are in ~/.config/factory. Steps outside those folders are opt-in add-ons the
# Profile names: `commands` links the Factory's commands into ~/.local/bin, drops a
# retired Factory link from ~/.agents/skills, and puts ~/.local/bin on the login shell's
# PATH through one marked line in ~/.zprofile, and `login-jobs` writes the launchd jobs
# that start the herdr server and the board at login, refresh both pi folders' model
# catalogs hourly (fac-as77.52) and run the watchdog every 2 minutes, which
# restarts a Manager whose pi has exited with work it can act on, nudges an
# idle Manager with a Notice that has waited, restarts a Manager whose turns
# all failed with work it can act on or a Notice that has waited, cancels a
# dialog no Ask shows the person, restarts a Manager marked working whose
# session stood still 35 minutes, hands a fault no rule names — a Manager
# pane in a state no rule names or a Run in a state no rule names — to one
# short-lived triage agent on the watchdog Chain, the pass's only model call, which
# sends exactly one Notice to whoever owns it, leaves alone, logged, a
# project below this Mac's priority floor or paused or retired, and reports a
# fault kind it has fixed three times in 24 hours — or one needing a Factory
# machinery change at its first instance — once to the Factory's Project
# Manager until the Bead filed for it closes (fac-as77.104.1, fac-as77.104.2,
# fac-as77.104.4, fac-as77.104.3, fac-as77.104.5, fac-as77.104.7,
# fac-as77.104.8), and
# `archon-web` writes the launchd job that starts Archon's web page at login, and
# `hub` writes the launchd job that starts
# the hub page's server at login and, where the Profile names Tailscale serving, forwards
# a path of the Mac's Tailscale address to it, so a neutral Profile's install
# writes nothing outside the Factory's folders but two jobs and a file: factory.gm
# (fac-as77.31.4), which starts the GM's pane at login on every Mac with no setting naming
# it, because the GM runs whenever the Mac is on; factory.tmp-sweep (fac-as77.76.1), which
# deletes scratch left in /tmp for two days at login and every six hours; and the GM grants file
# (`~/.local/state/factory/gm/grants`), which every install touches with no setting
# naming it (fac-amz.5, fac-0r6.2, fac-mre8.16, fac-ook.2, fac-as77.31.4, fac-as77.31.7). Project Managers
# run in the Factory's own pi folder, ~/.local/share/factory/pm-agent, beside the Run
# folder, so the person's ~/.pi/agent is never written. The Factory's own pi is pinned in
# ~/.local/share/factory/pi and run through the commands/pi script; the person's pi is left as it is
# (fac-amz.1). Tools whose home is shared with other uses (launchd) get only
# the Factory's own files.
#
# The Profile, ~/.config/factory/profile, says how the core behaves on this Mac: how Runs
# land, the Archon home and the Workflow library, and the Chains file. install reads it
# and follows it, ships config/profile when no Profile exists, and never overwrites one
# (fac-qpv.6.3). Its CLAUDE key, written by an install given --claude, says whether this Mac
# uses Claude through the bridge: a plain install ships no bridge, and install ships no
# models, writing a blank Chains file; a Mac that already holds the bridge in a Factory pi
# folder counts as having chosen Claude and gains CLAUDE=yes on its next install (fac-as77.19.1).
#
# Running either twice gives the same result. It never prints auth.json's contents.
#
# A customer keeps no clone: the one-command installer unpacks a release into the
# release tree, ~/.local/share/factory/release, which each update replaces whole and
# which is never edited. A full install syncs the tree it ran from there first (dropping
# the git folder, the Beads database and the live project environment, which a release
# never ships), so install, project setup and the guided setup all read the installed
# tree and keep working after the unpacked copy is gone (fac-y6zb.1). The guided setup's
# scripts/setup runs from that tree, and factory new calls the installed
# scripts/install.sh, which reads it too.
#
# Install records which version it installed and where from in
# ~/.local/share/factory/version.json: the release's version and its source when the
# installer passes FACTORY_VERSION and FACTORY_SOURCE, or "a clone at commit <sha>"
# when it runs from a git checkout. `factory version` prints that record.
set -eu

src=$(cd "$(dirname "$0")/.." && pwd)
factory=$HOME/.local/share/factory
# The unpacked release tree install keeps inside its own root (fac-y6zb.1).
release_dir=$factory/release
# The archon wrapper install keeps for itself and links into ~/.local/bin. The wrapper
# lives in the Factory's own folder rather than at the link's path, so replacing the link
# never writes through a link a Mac's earlier Factory left into the file it points at
# (fac-lw9).
archon_wrapper=$factory/commands/archon
pi_dir=$factory/pi-agent
pm_dir=$factory/pm-agent
# The Factory's own pi, pinned in the Factory root rather than installed over the person's:
# setup pins only this one, and the person's own pi and its version stay theirs (fac-amz.1).
# project-manager/start runs this copy through commands/pi; every pi install below runs
# it through the shim node install chose leads PATH with, only while install runs.
pi_root=$factory/pi
pi_cmd=$pi_root/node_modules/.bin/pi
config=$HOME/.config/factory
profile=$config/profile
# Two version sets. The build set is Archon and the pi it bundles: Run nodes use the pi inside
# Archon's pi provider, so builds move only when Archon does. build_pi_version is the
# @earendil-works/pi-coding-agent entry of Archon's bun.lock at the release tag
# (github.com/coleam00/Archon), 1.9.0 at v0.19.0. It is recorded here and read by the version
# set test, not installed separately. Archon, its pi and the bridge still move together, in
# one commit after a test Run, even when that leaves the Factory behind new pi features (the
# Human, 2026-10-21; fac-88m.1). The Manager set is the Factory's own pi, which Project
# Managers run through commands/pi and which moves ahead of the builds' pi, so Managers get
# pi's fixes without waiting for an Archon release (fac-zz7). install.sh makes this machine
# match both sets.
archon_version=0.19.0
build_pi_version=1.9.0
manager_pi_version=1.11.0
# One bridge for both Factory pi folders and the Managers' settings: the Factory's fork of
# pi-claude-bridge, github.com/bradley-mankoff/pi-claude-bridge at tag v0.13.4-factory.2,
# which is upstream 0.13.4 plus five commits: one making bundledClaudeExecutable() find the
# Claude Agent SDK by walking up from its own folder, one putting the original maintainer's
# name at the top of the fork README, one giving a bash call that names no timeout 1800
# seconds under a Claude model instead of Claude Code's 120 (fac-as77.100.2), one correcting
# the fork README's bash-timeout sentence to 1800 seconds, and one adding the bridge's two
# GATED_MODELS 5.6 clones, Opus 5.6 cloned from Opus 5.5 and Sonnet 5.6 from Sonnet 5.5, so
# Run agents on the build set's pi 1.9.0 list both beside the Managers' pi 1.11.0, whose
# catalog lists them itself. The fork exists because Archon 0.19.0 runs Run nodes inside
# its compiled program, where the stock lookup by bare name fails and every Claude call
# falls to the next model. Drop the fork for upstream when upstream fixes it
# (elidickinson/pi-claude-bridge#308; recheck Bead fac-mre8.9). Upstream 0.13.4 needs pi
# >=1.5.1 with no ceiling, so the fork runs under both the build set's pi 1.9.0 and the
# Managers' 1.11.0.
bridge=git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2
# The Gemini bridge a Manager Chain's antigravity/ entries need (fac-as77.98):
# @estebanforge/pi-antigravity-bridge, which reaches the person's Google AI plan
# through Google's own agy program. It goes into the Managers' pi folder only:
# inside a Run node Archon's own tools replace the bridge's shadow tools, so
# every agy command would run twice (fac-as77.99.1). It is pinned exactly, like
# the web search, so pi update --extensions cannot move it, and it sits outside
# both version sets because its release moves on its own. Its peer range is
# pi ^1.9.0, which fits the Managers' 1.11.0. 1.23.12 is the release pi-chains
# supports (its quota wording is checked against that release), and the first
# carrying both start-up warning fixes: 1.23.9 silences the duplicate
# auth-metadata warning, and 1.23.12 checks for the sign-in marker a keychain
# login leaves on disk, so it no longer reports a missing login.
antigravity_bridge=npm:@estebanforge/pi-antigravity-bridge@1.23.12
# The web search the Factory's agents research with (fac-691): pi-web-access, pinned the way
# the bridge is, so pi update --extensions cannot move it. It sits outside both version
# sets above, because its release moves on its own.
web_search=pi-web-access@0.48.0
# The Beads board, beads-ui, which the login-jobs add-on starts at login (fac-mre8.7).
# A newcomer has no bdui until install brings it with npm, so install installs this
# version globally before writing the board's login job. 0.12.6 is the version on the
# Human's Mac (/opt/homebrew/lib/node_modules/beads-ui).
bdui_version=0.12.6
# The image resize a Run's agents read through (fac-61pv): pi resizes every image it reads
# with Photon, whose code loads photon_rs_bg.wasm from its own folder. Both the build set's
# pi 1.9.0 and the Manager set's pi 1.11.0 pin @silvia-odwyer/photon-node 0.3.4 exactly, so
# install copies that file from the Factory's own pi to beside the pi provider program,
# where pi's fallback finds it, and Runs see images because install places this file.
photon_version=0.3.4
# The port the local server for the demo folder listens on, on the loopback address alone.
# The login job factory.demos and the tailscale serve command that forwards /demos to it
# both read it from here, so the two cannot name different ports (fac-3mz.10). 8793 was free
# on this Mac's tailnet when the server was added.
demos_port=8793
# The port Archon's web page listens on, the page `archon serve` gives (3090 by
# default in Archon itself). The login job factory.archon-web reads it from here, so the
# job's port is the Factory's one place for it, and the Run link a Bead carries to the page
# reads the same pin rather than naming a second port (fac-mre8.16).
archon_web_port=3090
# The port the hub page's server (bin/hub-serve) listens on, on the loopback address alone
# (fac-ook.1). The login job that starts it at login and the tailscale serve command that
# forwards the Mac's Tailscale address to it both read it from here, so the two cannot name
# different ports.
hub_port=8794
# How often the launchd job factory.models refreshes both Factory pi folders' model
# catalogs, in seconds (fac-as77.52). Hourly, the Human's choice on 2026-12-16: the
# refresh only rewrites each folder's models-store.json and interrupts no running
# session, so an hour costs nothing and a provider's rename reaches the Runs within
# the hour instead of never. Loading the job refreshes at once as well (RunAtLoad).
models_refresh_interval=3600

# How often the launchd job factory.watchdog runs bin/watchdog after it runs at load, in
# seconds (fac-as77.104.1): every 2 minutes, the Human's choice for the watchdog in Epic
# fac-as77.104, so a Manager whose pi has exited is set going again within minutes while
# each pass stays a short script, with no model call except when it hands a fault no
# rule names to the triage agent. Loading the job runs it at once as
# well (RunAtLoad).
watchdog_interval=120

# How often the login job factory.tmp-sweep runs bin/tmp-sweep after it runs at load, in
# seconds (fac-as77.76.1): six hours, so a folder an agent left stands at most two days
# plus six hours, and a Mac that sleeps through a tick loses nothing the next one does not
# catch.
tmp_sweep_interval=21600

# Each entry of a colon-separated list ($1) in order, printed one per line with the
# suffix ($2) appended when the caller gives one, so a list of folders and a list of
# programs walk the same way. An empty entry is passed on, never dropped, so the
# caller decides what it means: with a suffix it prints ./suffix (./node for a PATH
# walk), which the caller absolutises against where it stands; with no suffix it
# prints an empty line. first_executable_in skips that line, because an empty entry
# in its lists names no program to run; choose_node's PATH walk gives that entry
# its suffix, so it stands for the current directory there, as it does in PATH.
# This is the one walker first_executable_in and choose_node both use, so neither
# re-walks a colon list its own way.
each_candidate_in() {
	candidates_rest=$1
	candidates_suffix=${2-}
	while :; do
		case $candidates_rest in
		*:*) candidates_entry=${candidates_rest%%:*}; candidates_rest=${candidates_rest#*:}; candidates_last=0 ;;
		*) candidates_entry=$candidates_rest; candidates_last=1 ;;
		esac
		if [ -n "$candidates_entry" ]; then
			printf '%s%s\n' "$candidates_entry" "$candidates_suffix"
		elif [ -n "$candidates_suffix" ]; then
			printf '.%s\n' "$candidates_suffix"
		else
			printf '\n'
		fi
		[ "$candidates_last" = 1 ] && break
	done
}

# The first executable program in a colon-separated list ($1), printed for the caller, or
# nothing with failure when none of the list is executable. Homebrew and Claude Code are
# looked for in their candidate folders this way, so a test names stand-in candidates
# with FACTORY_BREW_CANDIDATES or FACTORY_CLAUDE_CANDIDATES.
first_executable_in() {
	while IFS= read -r candidate; do
		[ -n "$candidate" ] || continue
		if [ -x "$candidate" ]; then printf '%s\n' "$candidate"; return 0; fi
	done <<EOF_CANDIDATES
$(each_candidate_in "$1")
EOF_CANDIDATES
	return 1
}

# Homebrew's bin folder is often not on a new terminal's PATH: its installer leaves
# adding it as a hand step, and many skip it. When brew is not on PATH, take in the
# shell lines of the brew at its prefixes, Apple Silicon's then Intel's, so npm, bd, gh
# and herdr are found for the rest of the run, the way the one-command installer does
# (fac-y6zb.2). A test names stand-in prefixes with FACTORY_BREW_CANDIDATES. With no
# Homebrew anywhere, say in one plain sentence that it is missing and how to get it,
# instead of dying later with "command not found" (fac-y6zb.11).
ensure_homebrew_env() {
	if command -v brew >/dev/null 2>&1; then return 0; fi
	brew_candidate=$(first_executable_in "${FACTORY_BREW_CANDIDATES:-/opt/homebrew/bin/brew:/usr/local/bin/brew}") || brew_candidate=
	[ -z "$brew_candidate" ] || eval "$("$brew_candidate" shellenv < /dev/null)" || true
	if command -v brew >/dev/null 2>&1; then return 0; fi
	echo "Homebrew is needed to install the Factory; get it from https://brew.sh, then run scripts/install.sh again." >&2
	exit 1
}

# Whether the Profile names one add-on. Every step install takes outside the Factory's
# folders runs only when the Profile names its add-on, except the GM's login job, the /tmp
# sweep's login job and the GM's grants file, which every install writes with no setting
# naming them, so a neutral Profile's install writes nothing else outside them (fac-amz.5,
# fac-0r6.2, fac-as77.31.4, fac-as77.31.7, fac-as77.76.1). FACTORY_ADDONS holds the Factory's
# own add-ons and VETTED_EXTENSIONS the vetted ones; both ship empty and setup records
# the person's ticks there. An unset list, from a Profile written before the key existed,
# names nothing, so such a Mac keeps the core alone until its person opts in.
addon_on() {
	case " ${FACTORY_ADDONS-} ${VETTED_EXTENSIONS-} " in
	*" $1 "*) return 0 ;;
	esac
	return 1
}

# The Profile, this Mac's one settings file (fac-qpv.6.3). A Mac with no Profile gets the
# shipped example, which is neutral; an edited Profile is never overwritten. Every
# path that reads the Profile ships it first, because ARCHON_HOME comes from it.
ship_profile() {
	mkdir -p "$factory" "$config"
	[ -f "$profile" ] || cp "$src/config/profile" "$profile"
}

# Read the Profile into this shell. A step that needs it stops rather than run with no
# settings.
read_profile() {
	[ -f "$profile" ] || { echo "error: no Profile at $profile; run scripts/install.sh" >&2; exit 1; }
	# Clear the old key before reading, so only the Profile itself can trigger the notice
	# below, never a shell that still carries it from an earlier Manager (fac-as77.1.6).
	# CLAUDE is cleared the same way, so only the Profile, never the calling shell, says
	# whether this Mac chose Claude.
	unset WORKSPACE CLAUDE
	# shellcheck source=/dev/null
	. "$profile"
	# The Mac-wide workspace setting is gone (fac-as77.1.6): every Mac runs one Project
	# Manager per project, so a Profile that still names the old key is ignored, said once
	# here however often this read runs.
	[ -z "${WORKSPACE+x}" ] || [ -n "${WORKSPACE_NOTED-}" ] || { echo "note: WORKSPACE in $profile is no longer read and is ignored."; WORKSPACE_NOTED=1; }
	unset WORKSPACE
	# bin/archon-roles reads Archon's home from the environment.
	export ARCHON_HOME
}

# One pi package source into one pi folder, quietly: pi records the source in that folder's
# settings.json and fetches it from its repo. The pi is the Factory's own, so nothing goes
# through the copy the person runs.
pi_install() {
	PI_CODING_AGENT_DIR=$1 "$pi_cmd" install "$2" >/dev/null
}

# The pi packages the Factory depends on, each in a repo of its own (fac-qpv.8.1), by the
# name after that repo's owner. $1 is the pi folder to install into and the rest are the
# packages, so the Managers' folder and a Run's differ only in that list. A Mac's extra
# packages, which the Factory does not depend on, come from the Profile's PM_PACKAGES for
# its Managers and RUN_PACKAGES for its Runs, whose sources are whole and so take no owner's
# prefix.
pi_packages() {
	agent_dir=$1
	shift
	for package in "$@"; do
		pi_install "$agent_dir" "git:github.com/bradley-mankoff/$package"
	done
}

# Whether one Factory pi folder already holds the Claude bridge, as a git copy, as the old
# npm copy, or named in its settings. A Mac holding the bridge in a Factory pi folder counts
# as having chosen Claude, so install records CLAUDE=yes the first time it sees one there and
# keeps the bridge on later installs that name no --claude (fac-as77.19.1).
bridge_in_folder() {
	[ -d "$1/git/github.com/bradley-mankoff/pi-claude-bridge" ] && return 0
	[ -d "$1/npm/node_modules/pi-claude-bridge" ] && return 0
	[ -f "$1/settings.json" ] && grep -qsF "pi-claude-bridge" "$1/settings.json"
}

# The Claude Code program this Mac already has: the claude the person's shell finds on
# PATH first, then the folders Anthropic's installer (~/.local/bin, and ~/.claude/local
# where an earlier installer put it) and Homebrew (/opt/homebrew/bin on Apple Silicon,
# /usr/local/bin on Intel) put it in. Prints the found program's path and succeeds, or
# prints nothing and fails when the Mac has no Claude Code install can find, in which
# case the caller runs install_claude_code below and looks again (fac-as77.19.3). A test
# names stand-in Homebrew paths with FACTORY_CLAUDE_CANDIDATES, the way
# FACTORY_BREW_CANDIDATES names stand-in brew prefixes, so a stand-in Mac can truly
# have no claude anywhere while the Mac running the test has one at /opt/homebrew/bin.
find_claude_code() {
	if command -v claude >/dev/null 2>&1; then
		claude_on_path=$(command -v claude)
		if [ -x "$claude_on_path" ]; then printf '%s\n' "$claude_on_path"; return 0; fi
	fi
	first_executable_in "$HOME/.local/bin/claude:$HOME/.claude/local/claude:${FACTORY_CLAUDE_CANDIDATES:-/opt/homebrew/bin/claude:/usr/local/bin/claude}"
}

# Anthropic's official Claude Code installer, the way a person installs Claude Code
# themselves: curl -fsSL https://claude.ai/install.sh | bash, which puts claude in
# ~/.local/bin. A failed download or installer never stops the rest of install: the
# caller looks for claude again and, when it is still missing, says so in one sentence
# and skips the bridge rather than leaving one with no program behind it.
install_claude_code() {
	curl -fsSL https://claude.ai/install.sh | bash || true
}

# Writes one folder's bridge provider settings ($1): it names the found Claude Code
# ($2), which the bridge reads as provider.pathToClaudeCodeExecutable and passes to the
# Agent SDK in place of its bundled copy, and turns Claude Code's preset prompt off
# (provider.systemPromptPreset false, fac-as77.100.1): with the preset on, every Claude
# request carried Claude Code's built-in instructions with pi's own appended after them,
# so a Claude agent worked from different instructions than every other model; with it
# off, pi's prompt is the whole system text, through the same unmodified Claude Code and
# sign-in. An empty path ($2) takes the path setting out instead, for a folder an earlier
# install left naming a Claude Code this Mac no longer has, and leaves the preset off, so
# a later install that finds Claude again needs no second step to restore it.
# The settings file was just merged with the shipped one, and that merge is shallow:
# its top-level keys are the shipped ones beside what the Mac already had, but the
# shipped provider block replaced the Mac's whole block, so every provider key the Mac
# had that the shipped file does not name (its strict-MCP choice, say) would be lost.
# This step therefore folds the shipped block into the provider block the Mac already
# had, then writes the found program's path and systemPromptPreset false: the shipped
# keys take the shipped values, as the merge already did at the top level, and every
# other provider key and top-level key the Mac already has stays. A provider that is
# not an object in either file (null, say: the bridge reads it as no provider keys, so
# a Mac can hold one) counts as no provider keys, as it did before this fold, when the
# shipped block simply replaced it. The saved copy ($3) of the folder's earlier
# settings is folded in and left for the caller to remove.
write_bridge_provider() {
	python3 - "$1" "${2-}" "${3-}" <<'EOF'
import json, sys
path, executable, previous_path = sys.argv[1], sys.argv[2], sys.argv[3]

def provider_of(settings):
    provider = settings.get("provider") if isinstance(settings, dict) else None
    return provider if isinstance(provider, dict) else {}

data = json.load(open(path))
previous = provider_of(json.load(open(previous_path))) if previous_path else {}
provider = {**previous, **provider_of(data)}
data["provider"] = provider
provider["systemPromptPreset"] = False
if executable:
    provider["pathToClaudeCodeExecutable"] = executable
else:
    provider.pop("pathToClaudeCodeExecutable", None)
json.dump(data, open(path, "w"), indent=2)
open(path, "a").write("\n")
EOF
}

# Writes one pi folder's bridge settings ($1/claude-bridge.json) for the Claude Code found
# on this Mac ($2): with one found, the shipped settings are merged and name that program;
# with none, a settings file an earlier install left naming a missing claude loses that path
# instead, so no folder loads a bridge with no program behind it (fac-as77.19.3).
write_claude_bridge_settings() {
	if [ -n "${2-}" ]; then
		# The folder's own bridge settings, saved whole before the merge, so the shipped
		# provider block can be folded into it instead of replacing it (see
		# write_bridge_provider above). The save, the merge and the fold run in a subshell
		# whose EXIT trap removes the saved copy on every way out, a failed merge under
		# set -e included; the subshell keeps that trap from replacing install's own
		# (write_pi_launcher's cleanup of its node shim).
		(
			previous_bridge_settings=$1/claude-bridge.json.before-merge
			trap '[ -z "$previous_bridge_settings" ] || rm -f "$previous_bridge_settings"' EXIT
			if [ -f "$1/claude-bridge.json" ]; then cp "$1/claude-bridge.json" "$previous_bridge_settings"; else previous_bridge_settings=; fi
			merge_json "$1/claude-bridge.json" "$src/pi-agent/claude-bridge.json"
			write_bridge_provider "$1/claude-bridge.json" "$2" "${previous_bridge_settings-}"
		)
	elif [ -f "$1/claude-bridge.json" ]; then
		write_bridge_provider "$1/claude-bridge.json" ""
	fi
}

# Records this Mac's Claude choice, CLAUDE=yes, in its Profile: the key's line is replaced
# where the shipped example put it, or appended to a Profile written before the key existed.
# No other line changes, so a Mac's own Profile stays its own.
record_claude_choice() {
	python3 - "$1" <<'EOF'
import sys
path = sys.argv[1]
lines = open(path).read().splitlines()
hit = [i for i, line in enumerate(lines) if line.startswith("CLAUDE=")]
if hit:
    lines[hit[0]] = "CLAUDE=yes"
else:
    lines.append("CLAUDE=yes")
open(path, "w").write("\n".join(lines) + "\n")
EOF
}

# Whether a Chains file names any role, so install can tell the blank file a plain install
# wrote from a Mac's own model lists (fac-as77.19.1). A file that is not a JSON object with
# at least one role counts as naming none.
chains_has_roles() {
	python3 - "$1" <<'EOF'
import json, sys
try:
    chains = json.load(open(sys.argv[1]))
except Exception:
    chains = {}
sys.exit(0 if isinstance(chains, dict) and chains else 1)
EOF
}

# Adds one bridge ($2, a pi package source) to one pi folder's settings package list
# ($1), at the front, after the shipped settings merge replaced the list with the shipped
# one that names no bridge (fac-as77.19.1). The caller runs this after the bridge was
# installed into the folder; this puts it in the list the sessions there load. Nothing
# else in the file changes.
add_bridge_to_settings() {
	python3 - "$1" "$2" <<'EOF'
import json, os, sys
path, source = sys.argv[1], sys.argv[2]
data = json.load(open(path)) if os.path.exists(path) else {}
packages = data.get("packages", [])
if source not in packages:
    data["packages"] = [source, *packages]
    json.dump(data, open(path, "w"), indent=2)
    open(path, "a").write("\n")
EOF
}

# The Factory's fork of pi-claude-bridge into a pi folder's own git folder, unless that fork
# is already there at the pinned tag: its folder exists and the folder's settings name the
# pinned source. Each Factory pi folder gets its own copy, so the Factory borrows nothing
# from the person's pi but the login (the Human, 2026-10-21), and a Chain may name a
# claude-bridge model in a Manager's session as it does in a Run's. A folder that still
# holds the old npm bridge loses its npm copy here, because pi identifies an npm package by
# name and a git package by its repository URL, so leaving both would load both copies and
# register the claude-bridge provider twice; its old npm settings entry is cleared by the
# settings merge below, and the fork is put back in the shipped list after the merge when
# Claude is chosen. A second install that already has the fork asks pi for nothing again and leaves
# no npm copy behind.
#
# For one bridge install under a found Claude Code (fac-as77.19.2), the folder settings'
# npmCommand is set for that install alone and restored after it: set_bridge_npm_command
# prints the npmCommand it replaces (empty when the folder had none), and
# restore_bridge_npm_command puts that one back or takes the key out.
set_bridge_npm_command() {
	python3 - "$1" <<'EOF'
import json, os, sys
path = sys.argv[1]
data = json.load(open(path)) if os.path.exists(path) else {}
previous = data.get("npmCommand")
print(json.dumps(previous) if previous is not None else "")
command = previous if isinstance(previous, list) and previous else ["npm"]
if "--omit=optional" not in command:
    command = [*command, "--omit=optional"]
data["npmCommand"] = command
json.dump(data, open(path, "w"), indent=2)
open(path, "a").write("\n")
EOF
}

restore_bridge_npm_command() {
	python3 - "$1" "${2-}" <<'EOF'
import json, sys
path, previous = sys.argv[1], sys.argv[2]
data = json.load(open(path))
if previous:
    data["npmCommand"] = json.loads(previous)
else:
    data.pop("npmCommand", None)
json.dump(data, open(path, "w"), indent=2)
open(path, "a").write("\n")
EOF
}

# Whether the Managers' folder is in use by a running Manager (fac-as77.68.1): 0 when
# a pid record in $1, the Managers' folder's pids/ folder, names a live pid; 1 when
# none does; and 2 when install cannot tell from the records, so the caller keeps
# the bundled copy rather than guess.
# Every Manager launcher (project-manager/start for a Project Manager and an Epic
# Manager, project-manager/gm for the GM) writes its record just before exec'ing pi,
# and exec keeps the pid, so a live record is a running Manager. Real pi sets its
# process title to "pi", hiding its environment from ps, so the process list cannot
# say this; the records can. Records whose pid is gone are deleted here, for the next
# reader. No records folder at all cannot tell: a Manager started before launchers
# wrote records looks exactly like none running, so the copy stays until a Manager
# start with records has happened and stopped. A quick script, no model call.
manager_running() {
	python3 - "$1" <<'EOF'
import os, sys
pids_folder = sys.argv[1]
try:
    names = os.listdir(pids_folder)
except OSError:
    sys.exit(2)
live = cannot_tell = False
for name in sorted(names):
    try:
        pid = int(name)
    except ValueError:
        cannot_tell = True
        continue
    if pid <= 0:
        cannot_tell = True
        continue
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        try:
            os.unlink(os.path.join(pids_folder, name))
        except OSError:
            cannot_tell = True
        continue
    except PermissionError:
        live = True
        continue
    except OverflowError:
        cannot_tell = True
        continue
    except OSError:
        cannot_tell = True
        continue
    live = True
if live:
    sys.exit(0)
if cannot_tell:
    sys.exit(2)
sys.exit(1)
EOF
}

# The Runs still in flight, one `id (status)` a line, or nothing when none is, and a
# nonzero exit when Archon cannot be read: the same check bin/factory makes
# before refreshing the Runs' folder, mirrored here because install.sh stands
# alone. A preset archon_bin naming an executable program wins, because
# install_manager_archon_skill has already found the pinned Archon by the time
# the Runs' folder is asked about, and that program is the one whose runs list
# this Mac reads. `workflow runs --all` lists
# across all projects, whatever folder it runs in; Archon still needs a git repo to
# run from, so outside any repo it runs from the first project that is one, and a Mac
# with no registered project gets a throwaway empty repository instead.
runs_in_flight() {
	if [ -n "${archon_bin:-}" ] && [ -x "$archon_bin" ]; then
		:
	elif command -v archon >/dev/null 2>&1; then archon_bin=archon;
	elif [ -x "$HOME/.local/bin/archon" ]; then archon_bin="$HOME/.local/bin/archon";
	else return 1; fi
	archon_cwd=$PWD
	archon_tmp=
	if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
		archon_cwd=
		if [ -f "$HOME/.config/factory/projects" ]; then
			while IFS= read -r project; do
				if [ -n "$project" ] && git -C "$project" rev-parse --show-toplevel >/dev/null 2>&1; then archon_cwd=$project; break; fi
			done < "$HOME/.config/factory/projects"
		fi
		if [ -z "$archon_cwd" ]; then
			archon_tmp=$(mktemp -d "${TMPDIR:-/tmp}/factory-runs.XXXXXX") || return 1
			git init -q "$archon_tmp" >/dev/null 2>&1 || { rm -rf "$archon_tmp"; return 1; }
			archon_cwd=$archon_tmp
		fi
	fi
	(cd "$archon_cwd" && "$archon_bin" workflow runs --all --json 2>/dev/null) | python3 -c '
import json, sys
try:
    runs = json.load(sys.stdin).get("runs", [])
except Exception:
    sys.exit(1)
if not isinstance(runs, list):
    sys.exit(1)
for r in runs:
    if isinstance(r, dict) and r.get("status") in ("running", "paused", "pending"):
        print(str(r.get("id", "?")) + " (" + str(r.get("status", "?")) + ")")
'
	runs_status=$?
	[ -z "$archon_tmp" ] || rm -rf "$archon_tmp"
	return $runs_status
}

# Whether a Factory pi folder ($1) is in use by a running session, each folder told
# its own way (fac-as77.68.1): 0 when one is, 1 when none is, and 2 when install
# cannot tell, so the caller keeps the bundled copy rather than guess. The Managers'
# folder is told by its pid records (manager_running above); the Runs' folder is in
# use while any Run is in flight (runs_in_flight above), because a Run's pi sessions
# run from that folder and Archon's runs list is the one record of them. A folder
# that is neither is never asked about by install_bridge, and answers 2 here so a
# future caller keeps the copy too. A quick script, no model call.
folder_in_use() {
	if [ "$1" = "$pm_dir" ]; then
		manager_running "$1/pids"
	elif [ "$1" = "$pi_dir" ]; then
		in_flight=$(runs_in_flight) || return 2
		if [ -z "$in_flight" ]; then return 1; else return 0; fi
	else
		return 2
	fi
}

# The bridge is installed without its optional bundled copy (fac-as77.19.2): pi installs a
# git package's dependencies by running its npmCommand setting (plain npm by default) as
# `npm install --omit=dev ...` in the package's folder, and an --omit on that command
# line replaces any inherited npm_config_omit, so the environment cannot skip the SDK's
# optional platform package that carries the bundled Claude Code (about 321 MB). The
# setting above therefore adds --omit=optional to the command line for this one install
# (repeated --omit flags add up, leaving pi's own --omit=dev in place) and is restored
# afterwards, so no later install in the folder inherits it. Any bundled copy an earlier
# install already put in the folder is removed as well when no session is running there
# (fac-as77.68.1, below), so the folder's bridge runs the Mac's one Claude Code through
# the path its settings name. The caller installs the
# bridge only with a Claude Code found (after Anthropic's installer when the Mac had
# none, fac-as77.19.3), so a folder never loads a bridge with no program behind it.
install_bridge() {
	folder=$1
	bridge_git_dir="$folder/git/github.com/bradley-mankoff/pi-claude-bridge"
	if [ ! -d "$bridge_git_dir" ] || ! grep -qsF "\"$bridge\"" "$folder/settings.json"; then
		previous_npm_command=$(set_bridge_npm_command "$folder/settings.json")
		if pi_install "$folder" "$bridge"; then bridge_installed=1; else bridge_installed=; fi
		restore_bridge_npm_command "$folder/settings.json" "$previous_npm_command"
		[ -n "$bridge_installed" ] || return 1
	fi
	rm -rf "$folder/npm/node_modules/pi-claude-bridge"
	# An earlier install's bundled copy comes out only when no session is running in this
	# folder (fac-as77.68.1): a session read the copy's path when it started and would
	# keep calling a program that was gone, which is how the 0.11.0 update broke every
	# running Manager at once. Kept, it is named in one line here and a later install
	# removes it once no session uses the folder; sessions started after this install
	# read the new bridge settings and use this Mac's own Claude Code instead. When
	# folder_in_use cannot tell (2), the copy stays too.
	bundled_copy_present=
	for platform_package in "$bridge_git_dir"/node_modules/@anthropic-ai/claude-agent-sdk-*; do
		if [ -e "$platform_package" ]; then bundled_copy_present=1; fi
	done
	[ -n "$bundled_copy_present" ] || return 0
	in_use_status=0
	folder_in_use "$folder" || in_use_status=$?
	if [ "$in_use_status" -eq 1 ]; then
		rm -rf "$bridge_git_dir"/node_modules/@anthropic-ai/claude-agent-sdk-*
	else
		echo "Kept the Claude bridge's bundled Claude Code copy in $folder because a session may be running there; a later install removes it once no session uses the folder."
	fi
}

# The Managers' folder's Gemini bridge settings ($1/antigravity-bridge/config.json),
# merged from the shipped file so the pinned keys win while every setting the bridge
# saved itself survives: a /agy toggle, approvals.mode, and acp's other options.
# merge_json merges only the top level, which would replace whole acp and approvals
# blocks, so this merges nested objects too. The bridge reads this file from
# PI_CODING_AGENT_DIR, so it must be in the Managers' folder, not only in the
# person's ~/.pi/agent.
write_antigravity_bridge_settings() {
	python3 - "$1/antigravity-bridge/config.json" "$src/pi-agent/antigravity-bridge.json" <<'EOF'
import copy, json, os, sys
live_path, shipped_path = sys.argv[1], sys.argv[2]
shipped = json.load(open(shipped_path))
data = {}
if os.path.exists(live_path):
    data = json.load(open(live_path))
    if not isinstance(data, dict):
        sys.exit(f"antigravity-bridge settings: {live_path} is not a JSON object")

def merge(into, new):
    for key, value in new.items():
        if isinstance(value, dict) and isinstance(into.get(key), dict):
            merge(into[key], value)
        else:
            into[key] = value

merged = copy.deepcopy(data)
merge(merged, shipped)
if merged != data or not os.path.exists(live_path):
    os.makedirs(os.path.dirname(live_path), exist_ok=True)
    with open(live_path, "w") as handle:
        json.dump(merged, handle, indent=2)
        handle.write("\n")
EOF
}

# Whether this Mac has Google's own agy program on PATH, which the Gemini bridge
# needs: without it the bridge could only offer to run Google's installer, so install
# adds no bridge and no bridge settings there.
agy_installed() {
	command -v agy >/dev/null 2>&1
}

# The pinned Gemini bridge into the Managers' folder, unless it already holds it at
# the pin and its settings name it, then the shipped settings into the bridge's own
# config file. The Runs' folder gets none: inside a Run node Archon's own tools
# replace the bridge's shadow tools, so every agy command would run twice
# (fac-as77.99.1). A Mac without agy gets nothing: no package and no settings file.
install_antigravity_bridge() {
	agy_installed || return 0
	folder=$1
	bridge_npm_dir="$folder/npm/node_modules/@estebanforge/pi-antigravity-bridge"
	if [ ! -d "$bridge_npm_dir" ] || ! grep -qsF "\"$antigravity_bridge\"" "$folder/settings.json"; then
		pi_install "$folder" "$antigravity_bridge" || return 1
	fi
	write_antigravity_bridge_settings "$folder"
}

# code-review-graph for the standards review's code map (fac-1vm6.2): the tool bin/code-map
# reads in a Run's worktree. install ensures a build with the embeddings extra is where that
# helper looks: a tool the helper already finds, on PATH or in a Mac's tool folders, is left
# alone, so both Macs keep the build fac-1vm6.1 put in ~/.local/bin and no network is spent;
# otherwise uv installs it into the Factory's own tools folder, which the helper searches even
# when a Run's shell has launchd's bare PATH, so that step still writes
# nothing outside the Factory's folders (fac-amz.5). Re-running converges: a tool already in
# place is left alone. A Mac without uv, or a failed install, is reported without stopping the
# rest, and a Run there reviews from the diff alone.
install_code_review_graph() {
	mkdir -p "$factory/tools/bin"
	if command -v code-review-graph >/dev/null 2>&1; then return 0; fi
	for folder in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$factory/tools/bin"; do
		if [ -x "$folder/code-review-graph" ]; then return 0; fi
	done
	if ! command -v uv >/dev/null 2>&1; then
		echo "note: uv is not installed, so code-review-graph was not installed; Run code maps will review from the diff alone; install with: uv tool install 'code-review-graph[embeddings]'" >&2
		return 0
	fi
	UV_TOOL_BIN_DIR="$factory/tools/bin" UV_TOOL_DIR="$factory/tools/uv" uv tool install 'code-review-graph[embeddings]' >/dev/null 2>&1 || {
		echo "note: uv could not install code-review-graph, so Run code maps will review from the diff alone; retry with: uv tool install 'code-review-graph[embeddings]'" >&2
		return 0
	}
}

# The person's one pi login, linked into a Factory pi folder rather than copied, so one OAuth
# login serves their own sessions and every Factory session and no second refresh token can
# go stale. Answers 1 and links nothing on a Mac that has no personal pi. A sign-in made
# inside the Factory's own pi lives in pm-agent/auth.json as a real file, because the command
# opens pi with PI_CODING_AGENT_DIR set there; a reinstall then links that file into the Run
# folder instead, so every Run uses it (fac-y6zb.3).
link_login() {
	if [ -e "$HOME/.pi/agent/auth.json" ]; then
		ln -sfn "$HOME/.pi/agent/auth.json" "$1/auth.json"
		return 0
	fi
	pm_auth="$pm_dir/auth.json"
	if [ -s "$pm_auth" ] && [ ! -L "$pm_auth" ]; then
		if [ "$1" = "$pm_dir" ]; then
			return 0
		fi
		ln -sfn "$pm_auth" "$1/auth.json"
		return 0
	fi
	return 1
}

# Archon's own archon-cli skill, taken from the pinned Archon into the Managers' pi
# folder, so the skill always matches the installed version and adds no lines to the
# Factory (fac-w58). `archon skill add` writes .agents/skills and .claude/skills under the
# path it is given; a Manager loads <agent>/skills, so the skill is promoted there and
# archon's own drop is removed. The call needs the pinned archon binary install_versions
# puts in place, so a Mac without one stops here naming Archon as the missing
# prerequisite, never silently skipping the Managers' skill; the step stays out of the
# --versions mode, which returns before install_factory. Re-running converges: the skill
# is promoted whole and the stamp below is replaced, so an Archon upgrade cannot drop it.
install_manager_archon_skill() {
	archon_bin=${ARCHON_HOME:+$ARCHON_HOME/bin/archon}
	if [ -z "${archon_bin-}" ] || [ ! -x "$archon_bin" ]; then
		echo "error: no Archon at ${ARCHON_HOME-<unset>}/bin/archon, so the Managers' archon-cli skill is not installed; run scripts/install.sh --versions first" >&2
		return 1
	fi
	"$archon_bin" skill add "$pm_dir" >/dev/null || {
		echo "error: archon skill add into $pm_dir failed, so the Managers have no archon-cli skill" >&2
		return 1
	}
	archon_drop=$pm_dir/.agents/skills/archon-cli
	if [ ! -f "$archon_drop/SKILL.md" ]; then
		echo "error: archon skill add left no $archon_drop/SKILL.md, so the Managers have no archon-cli skill" >&2
		return 1
	fi
	rm -rf "$pm_dir/skills/archon-cli"
	mkdir -p "$pm_dir/skills"
	cp -R "$archon_drop" "$pm_dir/skills/archon-cli"
	rm -rf "$pm_dir/.agents/skills/archon-cli" "$pm_dir/.claude/skills/archon-cli"
	rmdir "$pm_dir/.agents/skills" 2>/dev/null || true
	rmdir "$pm_dir/.agents" 2>/dev/null || true
	rmdir "$pm_dir/.claude/skills" 2>/dev/null || true
	rmdir "$pm_dir/.claude" 2>/dev/null || true
	# The Factory's gate stamp, re-applied on every install: a paused Human gate is
	# answered only with factory answer, never with archon approve, respond or answer,
	# with one line why. The Epic Manager's file, em.md, keeps the authoritative rule;
	# the stamp sits after the frontmatter block, never before it: pi's parseFrontmatter
	# reads frontmatter only at the top of the file, so a stamp on top loads the skill
	# with no name (fac-2oty). The stamp is the reminder where the wrong verb would
	# otherwise be read first.
	python3 - "$pm_dir/skills/archon-cli/SKILL.md" <<'EOF'
import re, sys
path = sys.argv[1]
original = open(path).read()
text = original
stamp = (
    "> <!-- FACTORY-START: stamped by scripts/install.sh on every install; do not edit between these markers -->\n"
    "> A paused Human gate is answered only with `factory answer`, never with `archon approve`, `respond` or `answer`,"
    " because only `factory answer` records the Human's words on the Run's Bead and leaves the Notice its Project Manager reads.\n"
    "> <!-- FACTORY-END -->"
)
marked = re.compile(r"> <!-- FACTORY-START.*?FACTORY-END -->", re.DOTALL)
# Drop any stamp an earlier install left, wherever it sat: a pre-fix install put it
# before the frontmatter block, which pi's parseFrontmatter then missed, so the skill
# loaded with no name. It is re-inserted after the frontmatter below.
text = marked.sub("", text).lstrip("\n")
# Mirror pi's own parseFrontmatter: the frontmatter block runs from the opening ---
# to the first \n--- after it, so the stamp must sit after that closing line. A leading
# \n--- cannot match the opening line, which has no newline before it.
close = text.find("\n---") if text.startswith("---") else -1
if close != -1:
    rest = text[close + 4 :].lstrip()
    new = text[: close + 4] + "\n\n" + stamp + ("\n\n" + rest if rest else "\n")
else:
    new = stamp + "\n\n" + text
if new != original:
    open(path, "w").write(new)
EOF
}

# The extension files a Profile names for one pi folder's extensions/, as a Mac's Chains may
# need a registration this public repo must not hold (fac-pbg). $1 is the pi folder, $2 the
# Profile's list and $3 the key it came from, which the note for a missing path names. Each
# listed file is linked in, and a link there to a path no longer listed is removed, so
# dropping one undoes it at the next install. A path this Mac does not have is reported and
# not linked, and a link an earlier install made to it is dropped, so a Profile's own files
# leave no link that dangles on a Mac without them. The links install makes itself
# point into the Factory, its own pi and pi's sample subagent included, and herdr's
# integration is a real file, so the removal leaves them alone. An unset or empty list
# leaves the folder as it is.
link_profile_extensions() {
	agent_dir=$1
	listed=$2
	key=$3
	[ -n "$listed" ] || return 0
	mkdir -p "$agent_dir/extensions"
	for extension in $listed; do
		link=$agent_dir/extensions/$(basename "$extension")
		if [ -f "$extension" ]; then
			ln -sfn "$extension" "$link"
			continue
		fi
		echo "note: the Profile's $key names $extension, which this Mac does not have, so no session loads it" >&2
		if [ -L "$link" ] && [ "$(readlink "$link")" = "$extension" ]; then rm -f "$link"; fi
	done
	for link in "$agent_dir/extensions"/*; do
		[ -L "$link" ] || continue
		target=$(readlink "$link")
		case " $listed " in *" $target "*) continue ;; esac
		case "$target" in "$factory"/*) continue ;; esac
		rm -f "$link"
	done
}

# The unpacked release tree, synced from the tree install ran from (fac-y6zb.1). Every
# step after reads the installed tree, so install keeps working after the copy it ran
# from is gone. The sync drops the git folder, the Beads database, the live project
# environment and the build tooling, which a release never ships. Each update replaces
# the tree whole and it is never edited. When install already runs from the tree itself,
# the sync is a no-op.
sync_release() {
	mkdir -p "$release_dir"
	if [ "$(cd "$src" && pwd -P)" = "$(cd "$release_dir" && pwd -P)" ]; then return 0; fi
	rsync -a --delete --exclude .git --exclude .beads --exclude .archon --exclude node_modules "$src/" "$release_dir/"
	src=$release_dir
}

# One field of the version record an earlier install left, or unknown when the record
# is missing or unusable (fac-y6zb.1). A reinstall from the installed tree itself carries
# no new version and no git folder, so it keeps what the earlier install left.
saved_field() {
	python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2],"unknown"))' "$factory/version.json" "$1" 2>/dev/null || echo unknown
}

# Which version this install records in the Factory's root (fac-y6zb.1): the release's
# version and its source when the installer passes them in FACTORY_VERSION and
# FACTORY_SOURCE, else "a clone at commit <sha>" when this runs from a git checkout, as
# on the Human's Macs today. Read before the release sync, so a clone's commit is read
# from the checkout rather than from the synced tree, which keeps no git folder. A
# reinstall from the installed tree itself (the guided setup's factory step) carries no
# new version and no git folder, so it keeps the record an earlier install left rather
# than claiming unknown over it. The checkout check looks for the git folder in the tree
# install runs from, never a parent folder's: the installed tree sits inside the home
# folder, which some people keep in git, and git would otherwise find that repo and the
# reinstall would overwrite the release's record with the home repo's commit (fac-y6zb.1).
capture_version() {
	if [ -n "${FACTORY_VERSION-}" ]; then
		record_version=$FACTORY_VERSION
		record_source=${FACTORY_SOURCE-unknown}
	elif [ -e "$src/.git" ] && record_commit=$(git -C "$src" rev-parse HEAD 2>/dev/null); then
		record_version="clone at commit $record_commit"
		record_source=clone
	elif [ -f "$factory/version.json" ]; then
		record_version=$(saved_field version)
		record_source=$(saved_field source)
	else
		record_version=unknown
		record_source=unknown
	fi
}

# The record of which version this Mac runs and where it was installed from, in the
# Factory's root: `factory version` prints it and `factory update` reads it to decide
# what to do. Written last, so a failed install never claims its version.
write_version() {
	python3 - "$factory/version.json" "$record_version" "$record_source" <<'EOF'
import json, sys
with open(sys.argv[1], "w") as handle:
    json.dump({"version": sys.argv[2], "source": sys.argv[3]}, handle, indent=2)
    handle.write("\n")
EOF
}

# The Factory's commands on the login shell's PATH (fac-y6zb.10). A blank Mac's
# terminal PATH holds only the standard folders, so typing pm, factory or gm
# answers "command not found" even though install linked them into ~/.local/bin.
# Where the Profile names the commands add-on and this shell's PATH, the PATH a fresh
# login starts from before ~/.zprofile runs, lacks ~/.local/bin, install appends one
# marked line to ~/.zprofile that puts it there, the way Homebrew's own next steps do
# for its bin folder, and never a second copy. Nothing is written when the add-on is
# off or the PATH already has the folder. The caller prints the closing lines.
ensure_commands_on_login_path() {
	addon_on commands || return 0
	case ":$PATH:" in
	*":$HOME/.local/bin:"*) return 0 ;;
	esac
	commands_need_new_terminal=1
	line='export PATH="$HOME/.local/bin:$PATH" # factory-commands'
	zprofile=$HOME/.zprofile
	if [ -f "$zprofile" ] && grep -qF '# factory-commands' "$zprofile"; then return 0; fi
	if [ -s "$zprofile" ] && [ -n "$(tail -c 1 "$zprofile")" ]; then printf '\n' >> "$zprofile"; fi
	printf '%s\n' "$line" >> "$zprofile"
}

# gm: the one pane over the Project Managers, beside pm on PATH under the same add-on
# (fac-mre8.14). gm is also GraphicsMagick's command, which many Macs have from Homebrew,
# and ~/.local/bin goes first on the PATH, so linking over another gm would hide the
# person's own. Install therefore links ~/.local/bin/gm only when no other gm is on the
# PATH and no file already sits at that link; otherwise it links nothing there and prints
# one line naming the other gm and giving the full path that starts the GM. A link an
# earlier install made for the GM is replaced as usual. The link this command had before
# the rename is removed when it points into the Factory; a person's own link there stays.
link_gm() {
	addon_on commands || return 0
	gm_link=$HOME/.local/bin/gm
	gm_target=$factory/project-manager/gm
	mkdir -p "$(dirname "$gm_link")"
	old_foreman_link=$HOME/.local/bin/foreman
	if [ -L "$old_foreman_link" ]; then
		case "$(readlink "$old_foreman_link")" in "$factory"/*) rm -f "$old_foreman_link" ;; esac
	fi
	other_gm=
	if [ -L "$gm_link" ] && [ "$(readlink "$gm_link")" = "$gm_target" ]; then
		# A link an earlier install made for the GM: replaced as usual below.
		:
	elif [ -e "$gm_link" ] || [ -L "$gm_link" ]; then
		other_gm=$gm_link
	else
		other_gm=$(command -v gm 2>/dev/null || true)
		if [ "$other_gm" = "$gm_target" ]; then other_gm=; fi
	fi
	if [ -n "$other_gm" ]; then
		echo "note: another gm is installed at $other_gm, so ~/.local/bin/gm was not linked; start the GM with: $gm_target"
		return 0
	fi
	ln -sfn "$gm_target" "$gm_link"
}

install_factory() {
	capture_version
	# Install builds the Factory map below only from a clone of the Factory's repo. This
	# is read before the release sync moves src into the installed tree, which keeps no
	# git folder. The map is the maintainer's tool for keeping the Factory's own paths
	# straight, so an install from an unpacked release never names them (fac-y6zb.9).
	# The clone's own path is kept (fac-mre8.22): the map step below renders from it,
	# because scripts/size counts the clone's git tree and the release copy has no git
	# folder to count. Copying .git into the release tree was passed over: a release
	# never ships it, and the copy would become a second checkout. Every other step
	# after the sync still reads the release copy in $src, and an empty clone_src says
	# install ran from no clone.
	if [ -e "$src/.git" ]; then clone_src=$src; else clone_src=; fi
	sync_release
	ship_profile
	read_profile
	# Whether this Mac uses Claude, decided once here and read by every step below. A Mac
	# chose Claude when this install was asked with --claude, when its Profile already says
	# CLAUDE=yes, or when a Factory pi folder already holds the bridge, which is how a Mac
	# installed before the choice existed keeps Claude (fac-as77.19.1). The choice is recorded
	# in the Profile the first time install sees it, so later installs keep the bridge without
	# the flag. claude_new says this install is the one adding Claude by flag to a Mac that had
	# not chosen it, which is the case that leaves existing model lists alone with a sentence.
	claude_chosen=
	claude_new=
	if [ "${CLAUDE-}" = yes ] || bridge_in_folder "$pm_dir" || bridge_in_folder "$pi_dir"; then claude_chosen=1; fi
	if [ "${want_claude-}" = 1 ]; then
		[ -z "$claude_chosen" ] && claude_new=1
		claude_chosen=1
	fi
	if [ -n "$claude_chosen" ] && [ "${CLAUDE-}" != yes ]; then
		record_claude_choice "$profile"
		CLAUDE=yes
	fi
	# The Claude Code this Mac has, found once here and passed to every bridge step below:
	# with one found, both Factory pi folders install the bridge without its bundled copy
	# and name this program in their bridge settings, so Managers, Runs and the person
	# share the one Claude Code (fac-as77.19.2). A Mac that chose Claude and has none gets
	# it from Anthropic's own installer, then is looked for again, so they can sign in with
	# claude auth login (fac-as77.19.3). Still missing, every bridge step below is skipped,
	# so no folder loads a bridge with no program behind it, including one an earlier
	# install left holding a bridge whose bundled copy that install removed.
	claude_code_path=
	if [ -n "$claude_chosen" ]; then
		claude_code_path=$(find_claude_code) || claude_code_path=
		if [ -z "$claude_code_path" ]; then
			install_claude_code
			claude_code_path=$(find_claude_code) || claude_code_path=
		fi
		if [ -z "$claude_code_path" ]; then
			echo "Claude Code was not found after Anthropic's installer ran, so install skipped the Claude bridge; install Claude Code, then run curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh -s -- --claude again."
		fi
	fi
	# The Chains file the Profile names. Install ships no models: a Mac with no file there
	# gets a blank one, with no roles, and scripts/setup models asks the person for each
	# role's models (fac-as77.29.2). An existing file is the Mac's own and is never changed
	# here; adding --claude to a Mac whose file names roles says how to put Claude in its
	# model lists, while a blank file gets no such sentence. The Human edits this copy per
	# Mac, and the pi-chains package reads <agent dir>/chains.json, which install links to
	# it in both pi folders (fac-qpv.1.1, fac-qpv.8.1).
	if [ -f "$CHAINS" ]; then
		if [ -n "$claude_new" ] && chains_has_roles "$CHAINS"; then
			echo "Your model lists already exist, so install left them unchanged; run $src/scripts/setup models --yes --edit to put Claude in them."
		fi
	else
		mkdir -p "$(dirname "$CHAINS")"; printf '{}\n' > "$CHAINS"
	fi
	touch "$config/projects"
	# The GM's grants list (fac-as77.31.7): the kinds of decision the person has granted
	# the GM, one a line in its state folder beside its councils. A new install's list
	# is empty, so touch makes the file when it is missing and leaves a list the person
	# already granted byte for byte as it was; the Decided list beside it is made by
	# the first GM decision itself.
	mkdir -p "$HOME/.local/state/factory/gm"
	touch "$HOME/.local/state/factory/gm/grants"
	install_versions
	install_code_review_graph
	# The wrapper on PATH points Archon at the Profile's Archon home and Workflow library.
	# It is written into the Factory's own folder and, when the Profile names the commands
	# add-on (fac-amz.5), linked into ~/.local/bin, as pm is, so whatever stands at that
	# path is replaced: writing there would follow a link a Mac's earlier Factory left and
	# overwrite the file it points at (fac-lw9).
	mkdir -p "$factory/commands"
	if addon_on commands; then mkdir -p "$HOME/.local/bin"; fi
	cat > "$archon_wrapper" <<WRAPPER
#!/bin/sh
# Written by the Factory's scripts/install.sh: runs Archon with the Factory's Archon home
# and Workflow library, both from the Mac's Profile.
export ARCHON_HOME="\${ARCHON_HOME:-$ARCHON_HOME}"
export LIBRARY="\${LIBRARY:-$LIBRARY}"
export DEFAULT_AI_ASSISTANT="\${DEFAULT_AI_ASSISTANT:-pi}"
export ARCHON_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 PI_SKIP_VERSION_CHECK=1
# An EM's shell also exports FACTORY_EM_EPIC with its Epic, and an EM starts Runs only for
# its own Epic's Beads (fac-as77.9.1). So when the Run's message ends in a Bead id -- the
# "<pane> · <bead id>" form every build and task Run uses, fresh or adopting -- this wrapper
# asks bd whether that Bead is the Epic or sits under it at any depth, walking parents with
# \`bd show --json\`, and refuses before Archon starts anything otherwise. A message whose
# last field is not a Bead id (a factory-research question) passes as today, and outside an
# EM's shell nothing changes. A bd that cannot answer refuses, saying so, rather than guess.
if [ -n "\${FACTORY_EM_EPIC:-}" ] && [ "\${1:-}" = workflow ] && [ "\${2:-}" = run ]; then
	em_named_bead=
	for arg in "\$@"; do
		case \$arg in
		*" · "*)
			em_message_tail=\${arg##* · }
			case \$em_message_tail in
			*[!a-zA-Z0-9.-]* | -* | .* | *- | *.) ;;
			*-*) em_named_bead=\$em_message_tail ;;
			esac
			;;
		esac
	done
	if [ -n "\$em_named_bead" ]; then
		em_current_bead=\$em_named_bead
		em_found_epic=
		em_could_not_answer=
		em_parent_steps=0
		while [ -n "\$em_current_bead" ]; do
			if [ "\$em_current_bead" = "\$FACTORY_EM_EPIC" ]; then em_found_epic=1; break; fi
			em_parent_steps=\$((em_parent_steps + 1))
			if [ "\$em_parent_steps" -gt 100 ]; then em_could_not_answer=1; break; fi
			em_bead_json=\$(bd show "\$em_current_bead" --json 2>/dev/null) || { em_could_not_answer=1; break; }
			em_parent_bead=\$(printf '%s' "\$em_bead_json" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
    bead = data[0] if isinstance(data, list) and data else data
    parent = bead.get("parent", "") if isinstance(bead, dict) else ""
except Exception:
    sys.exit(1)
print(parent or "")
') || { em_could_not_answer=1; break; }
			em_current_bead=\$em_parent_bead
		done
		if [ -n "\$em_could_not_answer" ]; then
			echo "archon: bd could not answer whether Bead \$em_named_bead is under Epic \$FACTORY_EM_EPIC, so this Run is refused rather than guessed." >&2
			exit 1
		fi
		if [ -z "\$em_found_epic" ]; then
			echo "archon: Bead \$em_named_bead is outside Epic \$FACTORY_EM_EPIC, so this Run is refused; the Project Manager plans other work." >&2
			exit 1
		fi
	fi
fi
# An EM's shell exports FACTORY_PM_BRANCH with its Epic's branch, and every Run that shell
# starts must start from and land on that branch, but Archon cuts a fresh Run from the
# project's default branch unless --base says otherwise, and refuses --base on an adopting
# Run (fac-02k). So a fresh Run gets --base with FACTORY_PM_BRANCH alone; an adopting Run, a
# lane or base the caller chose, and every other shell pass through unchanged.
if [ -n "\${FACTORY_PM_BRANCH:-}" ] && [ "\${1:-}" = workflow ] && [ "\${2:-}" = run ] && [ "\$#" -ge 3 ]; then
	chosen=
	for arg in "\$@"; do
		case \$arg in
		--base | --base=* | --adopt | --adopt=* | --resume | --branch | --branch=* | -b | -b=* | --from | --from=* | --from-branch | --from-branch=* | --no-worktree | --folder | --container) chosen=1 ;;
		esac
	done
	if [ -z "\$chosen" ]; then
		branch=\$FACTORY_PM_BRANCH
		name=\$3
		shift 3
		set -- workflow run "\$name" --base "\$branch" "\$@"
	fi
fi
# The Mac builds at most the Profile's MAX_RUNS Runs at once (fac-as77.105.1, four when it
# names none): every fresh or adopting start and every resume goes through bin/run-slots,
# which leaves a background holder holding one slot lock, starts the Run under Archon's
# own detached owner so \`archon workflow cancel\` can stop it, and waits on it in the
# foreground for the Run's whole life. Once Archon accepted the Run, the holder ignores
# SIGTERM, SIGINT and SIGHUP, so a logout or restart never cancels a Run that could have
# been resumed: the Run's process dies with the session and the SIGKILL that follows
# frees the slot then. \`archon workflow cancel\` is the way to stop a Run; a SIGKILL
# cannot be caught, so its slot frees at once and its Run keeps building uncounted. A
# call is accepted only on Archon's own output (a
# start's transcript or Run id line naming its Run id, or a detached resume's acceptance
# line); the call returns after its holder reports that Archon accepted it, refused it,
# or its place in the queue, saying started with the Run's id only when accepted, queued
# with its place otherwise, and refusing with Archon's error and a nonzero exit; a queued
# line names which starts hold the slots and where the holder's log is. A queued holder
# starts the Run by itself when a slot frees, through the same Archon call below, and
# leaves the starting pane a line naming the Run id once it does. The holder removes its
# log once Archon accepted the call, even when the Run later fails, and keeps it only when Archon
# refused it; a refusal of a start already reported queued leaves a Notice in the
# starting pane naming the refusal and that log (an accepted call sends nothing else
# from the holder). A Run paused at a Human gate holds no slot, and its resume takes one
# like any start; a gate answer (approve/reject, with which factory answer resumes a
# gated Run) goes straight to Archon and takes no slot, so an answer is never queued. A
# dry run starts nothing and a registration Run takes moments beside a held checkout, so
# neither waits; when the helper is not there, the call passes through as it did before
# the cap.
if [ "\${1:-}" = workflow ] && [ "\${2:-}" = resume ] && [ "\$#" -ge 3 ]; then
	if [ -x "$factory/bin/run-slots" ]; then
		exec "$factory/bin/run-slots" -- "$ARCHON_HOME/bin/archon" "\$@"
	fi
fi
if [ "\${1:-}" = workflow ] && [ "\${2:-}" = run ] && [ "\$#" -ge 3 ] && [ "\$3" != factory-register ]; then
	dry_run=
	for arg in "\$@"; do
		case \$arg in
		--dry-run | --dry-run=*) dry_run=1 ;;
		esac
	done
	if [ -z "\$dry_run" ] && [ -x "$factory/bin/run-slots" ]; then
		exec "$factory/bin/run-slots" -- "$ARCHON_HOME/bin/archon" "\$@"
	fi
fi
exec "$ARCHON_HOME/bin/archon" "\$@"
WRAPPER
	chmod +x "$archon_wrapper"
	if addon_on commands; then ln -sfn "$archon_wrapper" "$HOME/.local/bin/archon"; fi
	# Archon's small, medium and large tiers and its @aliases name the Mac's Chain roles, so
	# a Workflow names a role and never a model or a seat (fac-qpv.1.4).
	"$src/bin/archon-roles"
	# project-manager/start finds its instructions and GLOSSARY.md beside its own folder.
	rsync -a --delete "$src/project-manager/" "$factory/project-manager/"
	# pm: the shorthand a session starts with, in the project folder it is in. The link
	# goes in only where the Profile names the commands add-on (fac-amz.5).
	if addon_on commands; then ln -sfn "$factory/project-manager/pm" "$HOME/.local/bin/pm"; fi
	# em: the Epic Manager for one Epic, beside pm under the same add-on (fac-as77.1.3).
	if addon_on commands; then ln -sfn "$factory/project-manager/em" "$HOME/.local/bin/em"; fi
	# gm: the one pane over the Project Managers, beside pm on PATH under the same add-on,
	# linked only where no other gm already answers to that name (link_gm, fac-mre8.14).
	link_gm
	# The helpers, for project-manager/start, the Workflows and the board's login job.
	rsync -a --delete "$src/bin/" "$factory/bin/"
	# The per-project step, install.sh <repo> <check>, which `factory new` runs for a project it
	# makes: the repo is not on this Mac's installed path, so the copy here runs the same code
	# as the repo's own (fac-amz.4).
	mkdir -p "$factory/scripts"
	cp "$src/scripts/install.sh" "$factory/scripts/install.sh"
	# factory: the one command that puts an Ask and lists the Mac's Asks, which screens and
	# Project Managers call (fac-3mz.1), and its sessions verb, the read-only timeline over
	# the session activity store (fac-0r6.5).
	if addon_on commands; then ln -sfn "$factory/bin/factory" "$HOME/.local/bin/factory"; fi
	if addon_on commands; then ln -sfn "$factory/bin/activity" "$HOME/.local/bin/activity"; fi
	# The login shell's PATH, so a new terminal finds the commands above (fac-y6zb.10).
	ensure_commands_on_login_path
	# The node prompts that bin/node-prompts reads into every build Workflow.
	rsync -a --delete "$src/prompts/" "$factory/prompts/"
	rsync -a --delete "$src/skills/" "$factory/skills/"
	# The Project Managers' pi folder, the Factory's own beside the Run folder, so a Manager
	# loads only what its role needs and install writes nothing into the person's own pi
	# folder or shared skills folder (fac-0r6.1). project-manager/start names this folder as
	# PI_CODING_AGENT_DIR.
	mkdir -p "$pm_dir/extensions" "$pm_dir/agents" "$pm_dir/skills" "$pm_dir/chains"
	# The Chains link, so a Manager starts on its Chain (fac-qpv.1.4): pi-chains reads
	# <agent dir>/chains.json, with PI_CHAINS_FILE naming the pane's own file when one
	# exists. A real file is a scoped edit (fac-tue.2) and is kept as it is, so the next
	# install never silently wipes it; a missing file or a link is pointed at the
	# Profile's Chains (fac-tue.1). Real files under chains/ are each pane's own routing
	# and are never linked or removed.
	if [ ! -e "$pm_dir/chains.json" ] || [ -L "$pm_dir/chains.json" ]; then
		ln -sfn "$CHAINS" "$pm_dir/chains.json"
	fi
	# The bridge a Chain's claude-bridge entries need, in this folder's own git folder, on a Mac
	# that chose Claude and has a Claude Code found; a plain install, and one whose Claude
	# Code is still missing after Anthropic's installer, ships no bridge there (fac-as77.19.1, fac-as77.19.3).
	if [ -n "$claude_code_path" ]; then install_bridge "$pm_dir"; fi
	# The Gemini bridge in this folder's npm/ folder and its pinned settings in
	# antigravity-bridge/config.json, before the merges below replace the package list;
	# they put it back in the list (fac-as77.98).
	install_antigravity_bridge "$pm_dir"
	# The Needed group (fac-qpv.8.1): the Chains, the Flows checks, the bash timeout that
	# keeps a hung command from holding the session, the Beads context that adds the
	# project's bd prime output to the first prompt, and the Bead links a Manager's replies
	# carry. Each is a package in a repo of its own, so install depends on them instead of
	# holding them; the ding and soft delete stay the person's own packages, added only where
	# the Profile's PM_PACKAGES names them (fac-iaw.3).
	pi_packages "$pm_dir" pi-chains pi-flows pi-bash-timeout pi-beads pi-links
	# The web search a Manager's agents use (fac-691). It is an npm package from another author,
	# so it is installed here by its pinned source rather than through pi_packages.
	pi_install "$pm_dir" "npm:$web_search"
	# The Factory skills, linked from their one installed copy, so each Manager reads its
	# own role's skills from there (bin/manager-skills prints them for
	# project-manager/start and project-manager/gm to name with --skill) and no second
	# copy exists. A dangling link
	# to a skill the repo no longer ships is removed first, so a dropped skill does not
	# linger.
	for link in "$pm_dir/skills"/*; do
		if [ -L "$link" ] && [ ! -e "$link" ]; then rm -f "$link"; fi
	done
	for skill in "$src/skills"/*; do
		ln -sfn "$factory/skills/$(basename "$skill")" "$pm_dir/skills/$(basename "$skill")"
	done
	# Archon's own skill for Managers, from the pinned Archon with the Factory's gate
	# stamp, so a Manager's archon-cli always matches the installed Archon (fac-w58).
	install_manager_archon_skill
	# The Mac's own Factory skills, from the folder the Profile's PM_SKILLS_DIR names.
	# Each skill there is linked into the Managers' pi folder alone, so a Manager loads
	# it and nothing else does: no Run, no screen and no other Mac. A Mac's own skill of
	# the same name as a Factory one wins, because that Mac's file is the one its Human
	# edits. A Profile that names none, or a folder this Mac does not have, leaves the
	# Managers as they are, so a one-Mac Profile loses nothing. A link into a skill the
	# folder no longer holds is removed, so dropping one undoes it at the next install.
	if [ -n "${PM_SKILLS_DIR-}" ]; then
		if [ -d "$PM_SKILLS_DIR" ]; then
			for skill in "$PM_SKILLS_DIR"/*; do
				[ -d "$skill" ] || continue
				ln -sfn "$skill" "$pm_dir/skills/$(basename "$skill")"
			done
			for link in "$pm_dir/skills"/*; do
				[ -L "$link" ] || continue
				target=$(readlink "$link")
				case "$target" in "$PM_SKILLS_DIR"/*)
					[ -e "$target" ] || rm -f "$link" ;; esac
				done
		else
			echo "note: the Profile's PM_SKILLS_DIR names $PM_SKILLS_DIR, which this Mac does not have, so no Manager loads a Mac's own skill" >&2
		fi
	fi
	# The twelve extensions that make a Manager a Manager: the status check (fac-k10), the
	# blocked mark (fac-3mz.5), the Notices (fac-qpv.2.1), the pane name keeper (fac-mfes.2),
	# the Scout's lookup gate (fac-60v.20.6), the recorder that appends each turn to the
	# session activity store (fac-0r6.5), the check that ends a Project Manager's turn
	# by telling the GM when its project runs out of work (fac-as77.31.6), the
	# model-roles block that warns at a Manager's start and refuses its prompts while
	# a Factory role has no model (fac-as77.29.3), the Ask reminder that sends a
	# Manager back to put a question-only ending in as an Ask (fac-mre8.36), and the
	# generic tool-result cap that lets a file or diff an agent opens pass whole to
	# pi's own 50KB limit, stores any other text tool result over 16KB whole and shows
	# a preview inside 16KB (fac-as77.130.1, fac-as77.130.2, fac-as77.154.1), and the placeholder tool
	# declaration a tool-less muse-sdk Ember request carries, direct or routed through
	# a Chain to Ember, so the Muse host serves it under contributor mode
	# (fac-as77.132.4, fac-as77.132.6), and the resume report that tells herdr which
	# command brings the Manager back through its launcher after the herdr server
	# restarts (fac-as77.143.1), named to load and report before herdr's own pi
	# integration handles the same session start,
	# linked from the installed project-manager/ folder so this one folder holds them and
	# start passes no extension paths of its own.
	for extension in status-check blocked-mark notices pane-name activity scout-lookups out-of-work model-roles ask-reminder tool-result-cap tool-less-ember agent-resume; do
		ln -sfn "$factory/project-manager/$extension.ts" "$pm_dir/extensions/$extension.ts"
	done
	# The check text status-check.ts reads from beside itself (fac-oky): one file holds
	# the words for pm --status-check, /status-check and /new-and-status-check.
	ln -sfn "$factory/project-manager/status-check.md" "$pm_dir/extensions/status-check.md"
	# The /worktree-check prompt template (fac-cnb.2): it ships beside status-check.md and
	# is linked into the prompts folder pi loads slash commands from, so a Manager runs it
	# as /worktree-check with --all passed through when the person gives it.
	# The /chains prompt template (fac-tue.1): it ships beside status-check.md and is linked
	# the same way, so a Manager runs it as /chains with --holistic for the Mac-wide file.
	mkdir -p "$pm_dir/prompts"
	ln -sfn "$factory/project-manager/worktree-check.md" "$pm_dir/prompts/worktree-check.md"
	ln -sfn "$factory/project-manager/chains.md" "$pm_dir/prompts/chains.md"
	# pi's sample subagent extension (fac-60v.20.16) and the Scout, so a Manager sends Scouts
	# and starts factory-research for a question that can wait. The extension is linked from
	# the Factory's own pi, not copied, so it moves with pi's pinned version and adds nothing
	# to the Factory's size; the agents folder is the one that extension reads. The watchdog
	# triage definition is not copied here: install puts it in the Run folder's agents/
	# alone, the one folder at the Factory root bin/watchdog reads it from, so no Manager's
	# subagent tool offers a triage agent whose tell_pm, report_pm and look tools do not
	# exist in a Manager's session; an earlier install's copy here is removed.
	ln -sfn "$pi_root/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent" "$pm_dir/extensions/subagent"
	rsync -a --delete --exclude triage.md "$src/pi-agent/agents/" "$pm_dir/agents/"
	rm -f "$pm_dir/agents/triage.md"
	# herdr's pi integration, which forwards a pane's agent state and the blocked mark that
	# project-manager/blocked-mark.ts raises. herdr installs it into the folder
	# PI_CODING_AGENT_DIR names, so it lands here rather than in the person's pi. A Mac
	# without herdr has no Manager panes either; the note says what is missing rather than
	# stopping an install that sets up the rest.
	if command -v herdr >/dev/null 2>&1; then
		PI_CODING_AGENT_DIR="$pm_dir" herdr integration install pi >/dev/null 2>&1 ||
			echo "note: herdr's pi integration did not install; a Manager's pane state and blocked mark will not reach herdr" >&2
	fi
	# The Manager's settings: a Run's thinking levels and hidden thinking block, merged
	# first so the two folders cannot drift, then the Manager's own file, whose package list
	# replaces the one pi wrote. That replacement is what lets a source the Profile drops
	# stop loading at the next install, as a Run's does.
	merge_json "$pm_dir/settings.json" "$src/pi-agent/settings.json"
	merge_json "$pm_dir/settings.json" "$factory/project-manager/agent-settings.json"
	if agy_installed; then add_bridge_to_settings "$pm_dir/settings.json" "$antigravity_bridge"; fi
	# The shipped package lists name no bridge. A Mac that chose Claude and has a Claude Code
	# gets the bridge in its Manager folder's list here, after the merges above replaced any
	# earlier list; a plain install, and one whose Claude Code is still missing, keeps the
	# shipped list with no bridge (fac-as77.19.1, fac-as77.19.3).
	if [ -n "$claude_code_path" ]; then add_bridge_to_settings "$pm_dir/settings.json" "$bridge"; fi
	# Extra packages this Mac's Managers load, from the Profile's PM_PACKAGES, working like
	# RUN_PACKAGES below: each goes into this folder alone and never into the person's pi.
	# They go in after the merge, which would otherwise replace pi's record of them.
	for package in ${PM_PACKAGES-}; do
		pi_install "$pm_dir" "$package"
	done
	# Extra extension files this Mac's Managers load, from the Profile's PM_EXTENSIONS: each is
	# linked into this folder's extensions/ alone, so a Manager loads an extension file no
	# package carries (fac-0r6.1).
	link_profile_extensions "$pm_dir" "${PM_EXTENSIONS-}" PM_EXTENSIONS
	# The bridge's settings, read from PI_CODING_AGENT_DIR, so a Manager's claude-bridge
	# models start without a notice, on a Mac that chose Claude and has Claude Code; with
	# none found, a settings file an earlier install left naming a missing claude loses
	# that path instead.
	write_claude_bridge_settings "$pm_dir" "$claude_code_path"
	# The folders a Manager trusts, so pi does not stop at a trust prompt: the Archon
	# workspaces folder of the Mac install runs on, written from that Mac's Archon home
	# rather than shipped as one person's path, so a stranger's Managers trust their own
	# folders, and the Factory's epics folder, where em puts every Epic Manager's
	# worktree, so an EM's pi starts working instead of stopping at the trust
	# question (fac-as77.1.9); project setup adds the project's repo in the same file below.
	merge_json "$pm_dir/trust.json" "{\"$ARCHON_HOME/workspaces\": true, \"$factory/epics\": true}"
	# A Manager borrows the person's login, never a copy. The installer says so in one line,
	# and a Mac with no personal pi is told the one command that logs the Manager folder in.
	# A reinstall after a sign-in made inside the Factory's pi keeps that sign-in instead.
	if link_login "$pm_dir"; then
		if [ -e "$HOME/.pi/agent/auth.json" ]; then
			echo "Project Managers use your pi login at ~/.pi/agent/auth.json; no separate login is needed."
		else
			echo "Project Managers keep the sign-in made in the Factory's pi; no separate login is needed."
		fi
	else
		echo "Project Managers have no pi login yet; log in once with: PI_CODING_AGENT_DIR=$pm_dir $factory/commands/pi"
	fi
	# The Workflow library, at the path the Profile names, holds the core group factory/
	# and the person's own groups beside it. The person's groups are their own git repo
	# that Project Managers add to (fac-60v.24), so a library that already exists is never
	# touched: both of the Human's Macs keep theirs as it is. When the Mac has none, the
	# Profile's LIBRARY_REPO names the repo to clone, for a person who keeps their library
	# in a repo of their own and sets up a second Mac; otherwise install makes the library
	# as the person's own new git repo with a first commit and no remote, pushing it
	# somewhere the person's choice later. Either way the git folder sits beside the
	# library under the Archon home, because Archon refuses a .git folder inside the
	# library, named here by its full path because the Profile may put the library anywhere.
	if [ ! -e "$LIBRARY/.git" ]; then
		mkdir -p "$(dirname "$LIBRARY")"
		if [ -n "${LIBRARY_REPO-}" ]; then
			git clone -q --separate-git-dir="$ARCHON_HOME/library.git" "$LIBRARY_REPO" "$LIBRARY"
		else
			git init -q --separate-git-dir="$ARCHON_HOME/library.git" "$LIBRARY"
			git -C "$LIBRARY" -c user.name="${GIT_NAME:-Factory}" -c user.email="${GIT_EMAIL:-factory@localhost}" commit -q --allow-empty -m "Initial commit"
		fi
		printf 'gitdir: %s\n' "$ARCHON_HOME/library.git" > "$LIBRARY/.git"
	fi
	# The core Workflows ship with the core (fac-qpv.6.2): they are copied from this repo,
	# replacing the installed factory group whole. Every other group in the library is the
	# person's own and install never writes to it.
	"$src/scripts/install-workflows" "$LIBRARY"
	cp "$src/GLOSSARY.md" "$factory/GLOSSARY.md"
	# Retired skills: review happens in Runs, whose review prompts stay under prompts/
	# (fac-0r6.3), and Managers read Archon's own archon-cli from their pi folder, so the
	# shared folder's code-review, manage-run and archon skills are retired (fac-w58).
	# Where the Profile names the commands add-on, remove the link an earlier install left
	# in the shared skills folder when it points at the Factory's copy; a person's own
	# copy, link or real skill folder is left alone, as for every skill the Factory does
	# not ship. The shared manage-run and archon folders the person keeps are removed by
	# hand once the installed archon-cli loads. The other Factory skills are no longer
	# linked here (fac-0r6.1): a Manager reads them from the Manager pi folder's skills/.
	if addon_on commands; then
		for retired in code-review manage-run archon; do
			link=$HOME/.agents/skills/$retired
			if [ -L "$link" ]; then
				case "$(readlink "$link")" in "$factory"/*) rm -f "$link" ;; esac
			fi
		done
	fi
	# The record-demo skill's tools: trim-idle, and playwright-core driving the Human's
	# own Chrome (channel 'chrome'), so no browser is downloaded.
	rsync -a --delete --exclude node_modules --exclude package.json --exclude package-lock.json "$src/demo/" "$factory/demo/"
	[ -d "$factory/demo/node_modules/playwright-core" ] || npm install --silent --prefix "$factory/demo" playwright-core@1.63.0 >/dev/null

	# The Factory's pi folder. Both files are merged, not copied: pi adds its own
	# settings as it runs, and project setup adds each project's repo to trust.json.
	mkdir -p "$pi_dir"
	# The Chains, Flows and bash timeout, so an AI node of a Run registers a model per role
	# (fac-qpv.1.1), is sent back before it stops short (fac-qpv.3.1), and a command that
	# never returns cannot hold a Run open past Archon's idle timeout (fac-rh9). pi install
	# records them in this folder's settings.json, and every session here loads them.
	ln -sfn "$CHAINS" "$pi_dir/chains.json"
	pi_packages "$pi_dir" pi-chains pi-flows pi-bash-timeout
	# The web search a research or task node searches with (fac-691), pinned as above.
	pi_install "$pi_dir" "npm:$web_search"
	# The bridge a Run's claude-bridge entries need, in this folder's own git folder, on a Mac
	# that chose Claude and has a Claude Code found; a plain install, and one whose Claude
	# Code is still missing after Anthropic's installer, ships no bridge there (fac-as77.19.1, fac-as77.19.3).
	# The bridge is put back into the settings list after the merge below, which replaces the
	# list with the shipped one naming no bridge.
	if [ -n "$claude_code_path" ]; then install_bridge "$pi_dir"; fi
	# The session activity recorder, the Factory's one extension loaded in both a Project
	# Manager's session and every Run node's, so each Manager turn and each Run's nodes land
	# in the local store beside the Notices (fac-0r6.5). It is a real file, not a Profile's
	# link, so install replaces it on every run and a dropped RUN_EXTENSIONS entry does not
	# remove it.
	mkdir -p "$pi_dir/extensions"
	cp "$src/project-manager/activity.ts" "$pi_dir/extensions/activity.ts"
	# The Flow-check heartbeat (fac-as77.95): while a checked node's checks run at settle,
	# it reports them as activity, which Archon counts only on a node that opted into
	# interactive per node. A real file like the recorder above, so install replaces it on
	# every run; it lives beside activity.ts in this repo because install's Run folder is
	# the only place it loads -- a Manager's session never runs Flow checks.
	cp "$src/project-manager/flow-check-heartbeat.ts" "$pi_dir/extensions/flow-check-heartbeat.ts"
	# The generic tool-result cap (fac-as77.130.1, fac-as77.130.2, fac-as77.154.1): a file
	# or diff an agent opens passes whole to pi's own 50KB limit, and any other text
	# tool result over 16KB is stored whole in scratch space and shown as a preview
	# inside 16KB, in every Run node as in a Manager's session. A real file like the
	# recorder above, linked into the Managers' folder and copied here, so install
	# replaces it on every run and no Profile key names it.
	cp "$src/project-manager/tool-result-cap.ts" "$pi_dir/extensions/tool-result-cap.ts"
	# The placeholder tool declaration for a tool-less muse-sdk Ember request, direct
	# or routed through a Chain to Ember (fac-as77.132.4, fac-as77.132.6): a real file
	# like the cap above, linked into the Managers' folder and copied here, so a Run's
	# tool-less Ember request carries it as a Manager's does.
	cp "$src/project-manager/tool-less-ember.ts" "$pi_dir/extensions/tool-less-ember.ts"
	merge_json "$pi_dir/settings.json" "$src/pi-agent/settings.json"
	# The shipped package list names no bridge. A Mac that chose Claude and has a Claude Code
	# gets the bridge in its Run folder's list here, after the merge above replaced any
	# earlier list; a plain install, and one whose Claude Code is still missing, keeps the
	# shipped list with no bridge (fac-as77.19.1, fac-as77.19.3).
	if [ -n "$claude_code_path" ]; then add_bridge_to_settings "$pi_dir/settings.json" "$bridge"; fi
	# The folders a Run trusts, written for the Mac install runs on the same way: that
	# Mac's Archon workspaces folder, so a stranger's Runs trust their own folders.
	merge_json "$pi_dir/trust.json" "{\"$ARCHON_HOME/workspaces\": true}"
	write_claude_bridge_settings "$pi_dir" "$claude_code_path"
	# Extra pi packages this Mac's Runs load, which the core does not install: the Profile's
	# RUN_PACKAGES lists sources as pi install takes them, such as
	# git:github.com/bradley-mankoff/pi-soft-delete, and each goes into this folder alone
	# (fac-iaw.3). Unset or empty installs none. They go in after the merge above, because pi
	# records each in settings.json and the merge would otherwise replace that list with the
	# Factory's own; a Mac that drops a source from its Profile stops loading it at the next
	# install.
	for package in ${RUN_PACKAGES-}; do
		pi_install "$pi_dir" "$package"
	done
	# Extra pi extensions this Mac's Runs load, which the core cannot ship: the other Mac's
	# Chains reach GPT through two ChatGPT logins, registered by an extension that names work
	# accounts (fac-pbg). The Profile's RUN_EXTENSIONS lists absolute paths to extension files,
	# each linked into this folder's extensions/ alone.
	link_profile_extensions "$pi_dir" "${RUN_EXTENSIONS-}" RUN_EXTENSIONS
	# The subagent extension reads agent definitions from <pi folder>/agents; a Run loads
	# no subagent extension, and the Manager's copy and the Scout are set up above.
	rsync -a --delete "$src/pi-agent/agents/" "$pi_dir/agents/"
	# The watchdog triage agent's one extension (fac-as77.104.5): bin/watchdog loads it
	# with -e from this folder, beside the agents folder holding its definition in the Run
	# folder alone, when it starts that agent detached with the Managers' pi folder as it
	# is, plus -e its own extension and the --tools allowlist naming its seven tools; it is
	# a real file, not a link into extensions/, so no Run or Manager session loads it.
	cp "$src/pi-agent/triage-tools.ts" "$pi_dir/triage-tools.ts"
	# This folder borrows the person's login too. On a computer with no personal pi, log in
	# once with PI_CODING_AGENT_DIR set to this folder instead (the Human, 2026-10-21); the
	# Manager folder's notice above already says it for a Mac with neither.
	link_login "$pi_dir" || true

	# The demo videos a Run records for a Human gate, in a folder the Factory owns
	# (fac-3mz.7). Every project's .archon/.env names it as FACTORY_DEMOS.
	mkdir -p "$factory/demos"
	publish_demos
	# The login jobs that start the herdr server and the board, refresh both pi
	# folders' model catalogs and run the watchdog every 2 minutes (with no model call
	# except its triage handoff), only where the
	# Profile names the login-jobs add-on, so a neutral install writes no LaunchAgent
	# (fac-amz.5, fac-as77.104.1).
	if addon_on login-jobs; then herdr_job; fi
	if addon_on login-jobs; then board_job; fi
	# The hourly model catalog refresh is a login job too (fac-as77.52): Archon's
	# bundled pi never refreshes the Runs' catalog, so without this job a renamed
	# model breaks every Run while Managers keep working.
	if addon_on login-jobs; then models_job; fi
	# The watchdog every 2 minutes is a login job too (fac-as77.104.1): without it a
	# Manager whose pi has exited sits stopped until the person looks, which is the
	# clog the watchdog Epic exists to end.
	if addon_on login-jobs; then watchdog_job; fi
	# Archon's web page at login, only where the Profile names the archon-web add-on: a
	# Mac that does not name it, such as the other Mac, gets no such job (fac-mre8.16).
	if addon_on archon-web; then archon_web_job; fi
	# The hub page's server at login, only where the Profile names the hub add-on, with
	# its Tailscale forwarding where the Profile names Tailscale serving (fac-ook.2).
	if addon_on hub; then publish_hub; fi
	# The GM's pane at login, on every Mac with no setting naming it: the GM runs whenever
	# the Mac is on, so unlike the jobs above this one is no add-on's to tick (fac-as77.31.4).
	gm_job
	# The sweep of stale /tmp scratch at login and every six hours, on every Mac with no
	# setting naming it: a full disk breaks every Mac alike, so like the GM's job it is no
	# add-on's to tick (fac-as77.76.1).
	tmp_sweep_job
	# Which version this Mac runs and where it was installed from, so a problem report
	# can name it. Written after every other step, so a failed install never claims its
	# version (fac-y6zb.1).
	write_version
	# The Factory map, a page of every Factory path, built from map/paths.txt; it names
	# any listed path that is missing, so a stale entry shows up on every install. Last,
	# so paths the steps above create are not reported missing on a first install. Only
	# a clone builds it: from an unpacked release every listed path is missing and the
	# size view has no git repo to count, so the map is skipped entirely (fac-y6zb.9).
	if [ -n "$clone_src" ]; then "$clone_src/map/render"; fi
	# With Claude chosen, the closing word on what a running Manager keeps (fac-as77.68.1):
	# it already read its bridge settings at its start, so it keeps the Claude Code copy
	# it started with -- kept above when one was there for it to keep -- and reads the
	# Mac's own Claude Code, which this install's settings name, when they restart.
	if [ -n "$claude_code_path" ]; then
		echo "Running Managers keep the Claude Code they started with until they restart, when they pick up this Mac's own Claude Code."
	fi
	# Last, so it stays the closing lines: a shell whose PATH still lacks ~/.local/bin
	# cannot run the commands this install linked, so the person opens a new terminal,
	# whose login shell reads the ~/.zprofile line above, to use pm, factory and
	# gm (fac-y6zb.10).
	if [ "${commands_need_new_terminal-}" = 1 ]; then
		echo "open a new terminal to use pm, em, factory and gm: this install put ~/.local/bin on PATH for new logins."
	fi
}

# Forwards one path of this Mac's Tailscale address to a loopback server, so only the
# tailnet reaches it: $1 is the path ("/demos" or "/hub/"), $2 the server's port, and $3
# what is published, named in the messages below ("the demo videos", "the hub page").
# The Tailscale CLI ships inside the Mac app and is often not on PATH, so the app's own
# binary is used when PATH has none, as bin/land finds gh. Setting the same path again
# changes nothing, so a second install is safe.
serve_on_tailnet() {
	tailscale_bin=$(command -v tailscale 2>/dev/null) || tailscale_bin=/Applications/Tailscale.app/Contents/MacOS/Tailscale
	[ -x "$tailscale_bin" ] || {
		echo "skipped publishing $3: no tailscale command on PATH or in /Applications/Tailscale.app" >&2
		return 0
	}
	"$tailscale_bin" serve --bg --set-path "$1" "http://127.0.0.1:$2" >/dev/null ||
		echo "note: tailscale could not publish $3; run: tailscale serve --bg --set-path $1 http://127.0.0.1:$2" >&2
}

# Publishes the Factory's demo folder on this Mac's own tailnet when the Profile asks, so
# a gate's video link, <DEMOS_URL>/<run id>.mp4, plays wherever the Human taps it
# (fac-3mz.7). DEMOS_SERVE=tailscale starts a login job that serves the folder on the
# loopback address at the pinned port, and forwards the /demos path of the Mac's Tailscale
# address to it with tailscale serve, which only the tailnet can reach; without that key
# install publishes nothing. The Mac App Store and standalone editions of Tailscale cannot
# serve a folder from disk ("Path serving is not supported on macOS due to sandbox
# restrictions"), but both forward a path to a local server, which is how this Mac already
# serves its other services (fac-3mz.10).
publish_demos() {
	[ "${DEMOS_SERVE-}" = tailscale ] || return 0
	# The demo job is a login job too, so it needs the login-jobs add-on as well as the
	# serve key (fac-amz.5).
	addon_on login-jobs || return 0
	demos_job
	serve_on_tailnet /demos "$demos_port" "the demo videos"
}

# The local web server for the demo folder, as its own launchd job started at login.
# Tailscale on this Mac forwards /demos to it (publish_demos), so a gate's video plays from
# any screen without the video leaving the tailnet. bin/demos-serve binds the loopback
# address and answers Range requests, which Safari on iPhone needs (fac-3mz.10).
demos_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.demos</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/demos-serve</string><string>$factory/demos</string><string>$demos_port</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.demos "$new"
}

# One launchd job at login, $1 the job's label and $2 the plist body. The file is written
# only when its text changes and the job loaded only when this Mac has not loaded it, so a
# second install changes nothing and leaves a running job alone rather than starting it
# again.
login_job() {
	plist=$HOME/Library/LaunchAgents/$1.plist
	new=$2
	# A blank Mac has no LaunchAgents folder, so the first write would fail with
	# "No such file or directory" and stop the guided setup's second install (fac-y6zb.10).
	mkdir -p "$(dirname "$plist")"
	if [ ! -f "$plist" ] || [ "$(cat "$plist")" != "$new" ]; then
		printf '%s\n' "$new" > "$plist"
		launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
		# bootout returns before the job is gone; bootstrapping too early fails with 5.
		for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
			launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || break
			sleep 0.1
		done
	fi
	launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$plist"
}

# The folders every login job's PATH ends with, after the ones that job needs itself:
# Homebrew's on an Intel Mac, then the standard ones launchd's bare PATH leaves out. One
# copy, so no job's PATH can drift from another's.
standard_path=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin

# The herdr server where Project Managers run, as its own launchd job started at login.
# It runs the default server, the one the Human's own terminals attach to, so he sees
# the same panes his Project Managers run in (fac-6l8).
# launchd hands the job a bare PATH, and herdr-sidebar draws Markdown by running glow by
# name (fac-0se), so the plist carries the folders glow is installed in, Homebrew's and the
# person's own, ahead of the standard ones. login_job writes the file again and reloads the
# job only when the text differs, so the install that first writes this PATH restarts herdr
# with it, and a later install that writes the same text leaves the running server alone. A shell
# that cannot find herdr would otherwise write a job with no program, and reloading that job
# stops the running server (fac-i5vd).
herdr_job() {
	command -v herdr >/dev/null 2>&1 || {
		echo "skipped the herdr login job: herdr is not on this shell's PATH, so the job was left as it was" >&2
		return 0
	}
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.herdr</string>
	<key>ProgramArguments</key>
	<array><string>$(command -v herdr)</string><string>server</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.herdr "$new"
}

# beads-ui at its pinned version, for the board's login job below. A newcomer has no bdui
# until install brings it, so without this the board's job would never start (fac-mre8.7).
# A Mac that already runs the pinned version keeps it without reaching for npm; a failed
# install is reported where the job is skipped rather than stopping the rest.
install_bdui() {
	if command -v bdui >/dev/null 2>&1 && [ "$(bdui --version 2>/dev/null)" = "$bdui_version" ]; then return 0; fi
	command -v npm >/dev/null 2>&1 || {
		echo "note: npm is not on PATH, so beads-ui $bdui_version was not installed and the board's login job was skipped" >&2
		return 1
	}
	if ! npm install --silent -g "beads-ui@$bdui_version" >/dev/null 2>&1 || ! command -v bdui >/dev/null 2>&1; then
		echo "note: beads-ui $bdui_version could not be installed, so the board's login job was skipped; retry with: npm install -g beads-ui@$bdui_version" >&2
		return 1
	fi
}

# The Beads board, beads-ui, as its own launchd job started at login (fac-qpv.7.3). A Bead
# link in a reply opens the board, so the board has to be running after a reboot and has to
# know the link's project: the job runs bin/board, which starts the board on the Profile's
# port and registers every project in ~/.config/factory/projects with it. install brings
# beads-ui itself first, so a newcomer gets the board too, then runs the same script, so
# the board is up today and the job finds a server already listening; loading a job runs
# it, and a second server there would race for the port.
board_job() {
	install_bdui || {
		echo "skipped the board's login job: bdui (beads-ui) is not installed" >&2
		return 0
	}
	"$factory/bin/board" || echo "note: the board did not start; its job starts it at the next login" >&2
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.bdui</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/board</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>$(dirname "$(command -v bdui)"):$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.bdui "$new"
}

# The GM's pane, as its own launchd job started at login on every Mac, with no setting
# naming it (fac-as77.31.4). The job runs bin/gm-login, which opens the GM's herdr pane
# in the Profile's projects folder and starts project-manager/gm in it, opening nothing
# when a GM already runs; running the GM launcher under launchd itself would exec pi
# with no pane. Loading the job runs bin/gm-login today, so the GM is up from this
# install, and login_job reloading only when the plist text changes leaves a running
# GM alone at a later install. AbandonProcessGroup is load-bearing: when a job dies,
# launchd kills every process still in the job's process group, and bin/gm-login
# starts the herdr server itself in the background on a Mac with no factory.herdr job.
# Without the key that server — and the GM's pane with it — dies the moment gm-login
# exits, which is exactly the neutral-Profile Mac this job exists for. A Mac running
# factory.herdr is unaffected either way: that job owns its server.
gm_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.gm</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/gm-login</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
	<key>AbandonProcessGroup</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.gm "$new"
}

# The sweep of stale scratch in /tmp (fac-as77.76.1). Agents put scratch files and throwaway
# clones there, are told to delete them when done, and sometimes do not; macOS clears /tmp
# only at boot, which a Mac may not reach for weeks, so on 2026-12-18 a other Mac's disk
# filled. bin/tmp-sweep deletes each folder untouched for two days that nothing has open.
# It runs at load and then every tmp_sweep_interval seconds. login_job writes the file
# again and reloads the job only when its text changes, so a second install leaves the
# schedule standing. launchd's bare PATH holds /usr/sbin, where lsof lives.
tmp_sweep_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.tmp-sweep</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/tmp-sweep</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
	<key>StartInterval</key><integer>$tmp_sweep_interval</integer>
</dict>
</plist>
PLIST
)
	login_job factory.tmp-sweep "$new"
}

# Archon's web page, the page `archon serve` gives, as its own launchd job started at
# login (fac-mre8.16). A Bead's link to a Run opens that page, so the page has to be
# running after a reboot on a newcomer's Mac: the job runs the Factory's archon wrapper,
# so Archon uses the Profile's Archon home, with `serve` at the pinned web port above.
# Loading the job runs it, so the page is up today. login_job writes the file again and
# reloads the job only when its text changes, so a second install leaves it running.
archon_web_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.archon-web</string>
	<key>ProgramArguments</key>
	<array><string>$archon_wrapper</string><string>serve</string><string>--port</string><string>$archon_web_port</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.archon-web "$new"
}

# The hub page on this Mac's own tailnet, where the Profile asks for both the hub add-on
# and Tailscale serving (fac-ook.2): the login job below starts the page's server on the
# loopback address at the pinned port, and `tailscale serve` forwards the /hub/ path of
# the Mac's Tailscale address to it, tailnet only, as publish_demos forwards /demos,
# so the person's phone reaches the page from anywhere on their tailnet and nothing else
# does. Without Tailscale serving the page is reached on the Mac alone, at the same port.
# The mount carries its trailing slash, and Tailscale strips the /hub prefix before it
# proxies (its serve handler wraps the proxy in http.StripPrefix of the mount point
# without the slash): a bare /hub lands on /hub/, /hub/data.json reaches the server as
# /data.json, and the page builds that data address from its own address, slash-ended,
# so it loads through the mount and at the Mac's own root alike.
publish_hub() {
	hub_job
	[ "${DEMOS_SERVE-}" = tailscale ] || return 0
	record_hub_tailscale
	serve_on_tailnet /hub/ "$hub_port" "the hub page"
}

# The person's Tailscale login and this Mac's own Tailscale name, recorded in the
# Profile for the hub page's server to check answers over Tailscale against
# (fac-ook.4): the login (User[Self.UserID].LoginName in `tailscale status --json`)
# is who may answer, and the name (Self.DNSName there, its trailing dot dropped)
# is the one name such an answer may arrive under besides the loopback address.
# Those two lines are written, replacing any an earlier install recorded, and no
# other line of the Profile is touched; a name Tailscale does not give writes no
# name line. When Tailscale names no owner — no command, a signed-out Mac, a
# tagged machine — nothing is written and an earlier line stands.
record_hub_tailscale() {
	tailscale_bin=$(command -v tailscale 2>/dev/null) || tailscale_bin=/Applications/Tailscale.app/Contents/MacOS/Tailscale
	[ -x "$tailscale_bin" ] || return 0
	identity=$(
		"$tailscale_bin" status --json 2>/dev/null |
			python3 -c 'import json, sys
try:
    status = json.load(sys.stdin)
    print(status["User"][str(status["Self"]["UserID"])]["LoginName"])
    print(status["Self"].get("DNSName", "").rstrip("."))
except Exception:
    pass' 2>/dev/null
	) || identity=
	login=$(printf '%s\n' "$identity" | sed -n '1p')
	name=$(printf '%s\n' "$identity" | sed -n '2p')
	[ -n "$login" ] || return 0
	python3 - "$profile" "$login" "$name" <<'EOF'
import sys

path, login, name = sys.argv[1], sys.argv[2], sys.argv[3]


def quoted(key, value):
    return key + "='" + value.replace("'", "'\\''") + "'"


try:
    with open(path) as handle:
        lines = handle.read().splitlines()
except OSError:
    lines = []
lines = [
    each
    for each in lines
    if not each.startswith("HUB_TAILSCALE_LOGIN=") and not each.startswith("HUB_TAILSCALE_NAME=")
]
lines.append(quoted("HUB_TAILSCALE_LOGIN", login))
if name:
    lines.append(quoted("HUB_TAILSCALE_NAME", name))
with open(path, "w") as handle:
    handle.write("\n".join(lines) + "\n")
EOF
}

# The hub page's server, as its own launchd job started at login (fac-ook.2). It binds
# the loopback address alone at the pinned port, so where tailscale serve forwards /hub/
# to it (publish_hub) only the tailnet reaches it, and on the Mac alone the page is at
# that port with no forwarding. Loading the job runs it, so the page is up today.
# Where the page is forwarded to the tailnet, publish_hub also records the
# person's Tailscale login and this Mac's Tailscale name in the Profile
# (record_hub_tailscale above), which the hub server checks answers over
# Tailscale against.
# login_job writes the file again and reloads the job only when its text changes, so a
# second install leaves it running. The job's PATH carries the Factory's commands
# folder first, ahead of ~/.local/bin: bin/hub-serve calls a bare `archon`, which is
# the wrapper install keeps in that folder, and without the commands add-on no
# ~/.local/bin/archon link exists — with only the usual folders every Archon read
# would fail and the page would silently show no Runs at all (fac-ook.2).
hub_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.hub</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/hub-serve</string><string>$hub_port</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>$factory/commands:/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.hub "$new"
}

# The model catalog refresh, hourly (fac-as77.52): bin/refresh-models runs the Factory's
# pi with `update --models` for both Factory pi folders, so the Runs' catalog stays as
# fresh as the Managers' and a Chain entry a Manager runs on works in a Run too. It
# starts at load and then every models_refresh_interval seconds; it only rewrites each
# folder's models-store.json, so it interrupts no running session. login_job writes the
# file again and reloads the job only when its text changes, so a second install leaves
# the schedule standing. The job's PATH carries Homebrew's bin folder for the refresh's
# own tools: the Factory's pi needs none of it, since commands/pi names the node install
# chose by absolute path, so launchd's bare PATH cannot stop it (fac-as77.55).
models_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.models</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/refresh-models</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
	<key>StartInterval</key><integer>$models_refresh_interval</integer>
</dict>
</plist>
PLIST
)
	login_job factory.models "$new"
}

# The watchdog, every 2 minutes (fac-as77.104.1): bin/watchdog reads herdr's
# panes, Archon's Runs and each Manager's Beads, and restarts a Manager whose
# pi has exited with work it can act on, nudges a Manager idle with a Notice
# that has waited longer than one pass, restarts a Manager whose last turns
# all failed with work it can act on or a Notice that has waited, cancels a
# dialog no Ask shows the person with Escape, restarts a Manager marked
# working whose session stood still 35 minutes — each restart on its own
# conversation — hands a fault no rule names, a Manager pane in a state no
# rule names or a Run in a state no rule names (a transcript unstirred 60
# minutes, a gate no Ask names, an ended Run named in no Notice file), to one
# short-lived triage agent on the watchdog Chain, the pass's only model call, which
# sends exactly one Notice to whoever owns it, leaves alone, logged, a
# project below this Mac's priority floor or paused or retired, and reports a
# fault kind three times in 24 hours, or one needing a Factory machinery
# change at its first instance, once to the Factory's Project Manager until
# the Bead filed for it closes (fac-as77.104.2, fac-as77.104.4,
# fac-as77.104.3, fac-as77.104.5, fac-as77.104.7, fac-as77.104.8). It starts
# at load and then every
# watchdog_interval seconds; loading the job runs a pass at
# once, so an exited Manager is set going at login too. login_job writes the file
# again and reloads the job only
# when its text changes, so a second install leaves the schedule standing. The job's
# PATH carries the Factory's commands folder first, ahead of Homebrew's and the person's
# own bin folder, the way the hub job's does: bin/watchdog asks a bare `archon` about
# Runs through bin/factory, which finds the wrapper install keeps in that folder with
# no commands add-on needed, and herdr and bd by name in the folders after it.
watchdog_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.watchdog</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/watchdog</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>$factory/commands:/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>RunAtLoad</key><true/>
	<key>StartInterval</key><integer>$watchdog_interval</integer>
</dict>
</plist>
PLIST
)
	login_job factory.watchdog "$new"
}

# The Archon home config's retention switch. Retention is on by default since Archon
# 0.18.0 and retires an ended Run's logs, artifacts and frozen workflow source after 14
# days; the Human's rule (2026-10-19) keeps every Run as its Workflow at the commit it ran
# from plus its logs, so install writes retention.days: false into $ARCHON_HOME/config.yaml
# and leaves every other key alone. A Mac that already turned it off changes nothing.
# Archon writes its own config as one flow-style mapping, so appending block-style lines
# after it is invalid YAML that every later Archon command would fail to load: the switch
# goes inside the mapping instead. Standard library only, so install needs no YAML package.
write_archon_retention() {
	python3 - "$ARCHON_HOME/config.yaml" <<'EOF'
import os, re, sys
path = sys.argv[1]
if os.path.exists(path):
    with open(path) as handle:
        text = handle.read()
else:
    text = ""
if not text.strip():
    new = "retention:\n  days: false\n"
elif text.lstrip().startswith("{"):
    body = text.rstrip("\n")
    if re.search(r"retention\s*:", body):
        body = re.sub(r"retention\s*:\s*(\{[^{}]*\}|[^{},]+)",
                      "retention: {days: false}", body, count=1)
    elif re.match(r"^\{\s*\}\s*$", body):
        body = "{retention: {days: false}}"
    else:
        body = re.sub(r"\}\s*$", ", retention: {days: false}}", body, count=1)
    new = body + "\n"
else:
    lines, out, seen_retention, i = text.splitlines(), [], False, 0
    while i < len(lines):
        line = lines[i]
        indent = len(line) - len(line.lstrip())
        key = line.strip()
        is_retention = indent == 0 and (key == "retention:" or key.startswith(("retention: ", "retention:\t")))
        if is_retention and not seen_retention:
            seen_retention = True
            if key == "retention:":
                out.append(line)
                i += 1
                children_at, seen_days = len(out), False
                while i < len(lines):
                    child = lines[i]
                    cindent = len(child) - len(child.lstrip())
                    if child.strip() == "" or cindent > 0:
                        if re.match(r"days\s*:", child.strip()):
                            out.append(f"{child[:cindent]}days: false")
                            seen_days = True
                        else:
                            out.append(child)
                        i += 1
                    else:
                        break
                if not seen_days:
                    out.insert(children_at, "  days: false")
                continue
            out.append("retention:")
            out.append("  days: false")
            i += 1
            continue
        out.append(line)
        i += 1
    if not seen_retention:
        out += ["retention:", "  days: false"]
    new = "\n".join(out) + "\n"
if not os.path.exists(path) or text != new:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as handle:
        handle.write(new)
EOF
}

# The providers Archon 0.19.0 dropped. Archon removed its bundled Copilot and OpenCode
# providers in 0.19.0, and a settings file naming either fails to load there with the
# removal message, so install removes both entries from the assistants in
# $ARCHON_HOME/config.yaml as a plain file edit and leaves every other entry and key
# alone. This runs before install runs any Archon command at all, the version probe
# included: a Mac whose binary is already the pinned one would otherwise have that
# probe read the very settings 0.19.0 refuses, and a Mac moving to it would meet them
# at its first command under the new binary. The edit is harmless under an older Archon, so it
# lands before the version move. Asking Archon itself to unset them was passed over:
# that command is an Archon command, so it would read the settings it must remove
# first. A settings file naming neither is left byte for byte unchanged, so running
# install twice gives the same file. Archon writes the settings as one flow-style
# mapping, so the common shape is entries inside assistants: {...}; a block-style
# assistants: section loses the same two entries with their nested lines. Standard
# library only, like the retention edit beside it.
remove_dropped_archon_providers() {
	python3 - "$ARCHON_HOME/config.yaml" <<'EOF'
import os, re, sys
path = sys.argv[1]
if not os.path.isfile(path):
    sys.exit(0)
with open(path) as handle:
    text = handle.read()
dropped = {"copilot", "opencode"}

def structural_chars(scanned):
    """(index, character, bracket depth before it) outside quotes, in order."""
    characters, depth, quote, i = [], 0, None, 0
    while i < len(scanned):
        character = scanned[i]
        if quote:
            if character == "\\":
                i += 1
            elif character == quote:
                quote = None
        elif character in "\"'":
            quote = character
        else:
            characters.append((i, character, depth))
            if character in "{[":
                depth += 1
            elif character in "}]":
                depth -= 1
        i += 1
    return characters

def matching_close(scanned, start):
    return next(
        (start + index for index, character, depth in structural_chars(scanned[start:]) if character == "}" and depth == 1),
        -1,
    )

def top_level_entries(scanned):
    entries, last = [], 0
    for index, character, depth in structural_chars(scanned):
        if character == "," and depth == 0:
            entries.append(scanned[last:index])
            last = index + 1
    entries.append(scanned[last:])
    return entries

def entry_key(entry):
    return next(
        (entry[:index].strip().strip("\"'") for index, character, depth in structural_chars(entry) if character == ":" and depth == 0),
        "",
    )

updated = text
flow_match = re.search(r"(?<![A-Za-z0-9_-])[\"']?assistants[\"']?\s*:\s*\{", text)
if flow_match:
    start = flow_match.end() - 1
    end = matching_close(text, start)
    if end != -1:
        entries = [entry.strip() for entry in top_level_entries(text[start + 1:end]) if entry.strip()]
        kept = [entry for entry in entries if entry_key(entry) not in dropped]
        if len(kept) != len(entries):
            inner = "{ " + ", ".join(kept) + " }" if kept else "{}"
            updated = text[:start] + inner + text[end + 1:]
else:
    lines = text.splitlines()
    section_at = next((i for i, line in enumerate(lines) if line[:1] not in ("", " ", "\t") and re.match(r"[\"']?assistants[\"']?\s*:\s*$", line.strip())), -1)
    if section_at != -1:
        kept_lines, i, removed = lines[:section_at + 1], section_at + 1, False
        while i < len(lines):
            line = lines[i]
            stripped = line.strip()
            indent = len(line) - len(line.lstrip())
            if stripped and indent == 0:
                kept_lines.extend(lines[i:])
                break
            if stripped and entry_key(stripped) in dropped:
                removed = True
                i += 1
                while i < len(lines):
                    child = lines[i]
                    if child.strip() and len(child) - len(child.lstrip()) > indent:
                        i += 1
                    else:
                        break
                continue
            kept_lines.append(line)
            i += 1
        if removed:
            updated = "\n".join(kept_lines) + ("\n" if text.endswith("\n") else "")
if updated != text:
    with open(path, "w") as handle:
        handle.write(updated)
EOF
}

# Archon's own upgrade notice is switched off by seeding its update cache. The pinned
# Archon (0.19.0) has no switch for the check: before a workflow run it refetches the
# latest release from GitHub when its cache in $ARCHON_HOME/update-check.json is over an
# hour old, and announces anything newer, with `brew upgrade archon` advice that breaks a
# Factory when the newer Archon is breaking for it (fac-as77.15; seen on the test Mac, fac-mre8.25).
# The Factory updates Archon itself when the pin moves, so install writes the cache naming
# the pinned release as the latest. checkedAt sits 36,500 days ahead because a just-now
# check would only delay the notice: the hourly refetch would learn the newer release
# and the daily announcement would follow. 36,500 days outlives any pin, and the next
# Factory update rewrites the cache when the pin moves. Filtering the notice out of the
# archon wrapper's output was passed over: it would stream a run's output through a
# filter and miss the direct binary calls bin/archon-register makes.
seed_archon_update_check() {
	python3 - "$ARCHON_HOME/update-check.json" "$archon_version" <<'EOF'
import json, os, sys, time
path, version = sys.argv[1], sys.argv[2]
ms_in_36_500_days = 36_500 * 24 * 60 * 60 * 1000
cache = {
    "latestVersion": version,
    "releaseUrl": f"https://github.com/coleam00/Archon/releases/tag/v{version}",
    "checkedAt": int(time.time() * 1000) + ms_in_36_500_days,
}
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w") as handle:
    json.dump(cache, handle)
    handle.write("\n")
EOF
}

# The image resize a Run's agents read through (fac-61pv): pi resizes every image it
# reads with Photon, whose code loads photon_rs_bg.wasm from its own folder. Archon 0.19.0
# runs pi nodes inside the compiled program $ARCHON_HOME/plugins/archon-provider-pi, which
# carries Photon's code with the build machine's folder baked in, so that file is never
# found and every resize returns nothing. pi then looks for photon_rs_bg.wasm in three
# fallback places: beside the running program (the plugins folder), in a photon folder
# beside it, and in the Run's working folder. install puts the Factory's own pi copy beside
# the provider program, where the first fallback finds it. The copy must match the Photon
# version the Runs' pi expects, $photon_version, which both the build set's pi and the
# Manager set's pi pin exactly; a different version copies nothing, leaves any file already
# beside the provider alone, and says Runs cannot see images and why, so a version move
# never ships a mismatched binary and still finishes.
install_photon_wasm() {
	src_wasm=$pi_root/node_modules/@silvia-odwyer/photon-node/photon_rs_bg.wasm
	src_pkg=$pi_root/node_modules/@silvia-odwyer/photon-node/package.json
	dest=$ARCHON_HOME/plugins/photon_rs_bg.wasm
	installed_version=""
	if [ -f "$src_pkg" ]; then
		installed_version=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version",""))' "$src_pkg" 2>/dev/null || true)
	fi
	if [ "$installed_version" = "$photon_version" ] && [ -f "$src_wasm" ]; then
		mkdir -p "$(dirname "$dest")"
		if [ ! -f "$dest" ] || ! cmp -s "$src_wasm" "$dest"; then
			cp "$src_wasm" "$dest"
		fi
		return 0
	fi
	if [ -z "$installed_version" ]; then
		echo "note: Runs cannot see images: the Factory's pi has no photon-node $photon_version at $src_wasm, so photon_rs_bg.wasm was not installed beside the pi provider" >&2
	else
		echo "note: Runs cannot see images: the Factory's pi carries photon-node $installed_version but Runs need $photon_version, so photon_rs_bg.wasm was not installed beside the pi provider" >&2
	fi
	return 0
}

# `archon provider add pi` downloads the pi provider plugin from Archon's GitHub release
# and offers no timeout of its own, so a hung download once held install for half an hour
# before failing with a bare ECONNRESET (fac-mre8.24). It runs with stdin from /dev/null,
# never the terminal install itself ran under: under gui-run one attempt hung for its
# whole timeout when the same command by hand took seconds, suspected to be Archon
# waiting on a confirmation prompt no one could see, and a command fed /dev/null reaches
# the end of its input at any prompt instead of waiting (fac-mre8.50). Passing the
# terminal through was passed over for exactly that wait. python3, which install already
# relies on, bounds the wait instead: each attempt gets the timeout its caller passes
# in $1 (1200 seconds from install_versions; a test passes 1), and an attempt that runs
# out exits 124. 1200 seconds is long on purpose: the plugin is 97 MB, so a slow but working
# connection (phone tethering, congested Wi-Fi, rural DSL) needs more than a few
# minutes, and a limit that kills every attempt would make install never finish on
# such a link, while 1200 seconds still beats the 34-minute hang seen. The download's
# own output goes to the file named in $2, which the caller writes to stderr as before:
# capturing it is what lets install read Archon's own words after a failure and name
# the plugin lock when Archon said it was locked, instead of blaming every failure on
# a dropped network (fac-mre8.50); checking only whether a lock directory stands after
# the failure was passed over, because an attempt that merely timed out leaves one
# behind too. On a timeout python3 sends SIGTERM first and SIGKILL only after a short
# grace, so Archon can remove its own partial staging file instead of leaving up to
# 97 MB behind in $ARCHON_HOME/plugins.
add_pi_provider() {
	python3 -c '
import subprocess, sys
with open(sys.argv[3], "wb") as error_output:
    proc = subprocess.Popen([sys.argv[1], "provider", "add", "pi"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=error_output)
    try:
        sys.exit(proc.wait(timeout=int(sys.argv[2])))
    except subprocess.TimeoutExpired:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        sys.exit(124)
' "$ARCHON_HOME/bin/archon" "$1" "$2"
}

# Whether an Archon plugin command is still running, for the lock check below: 0 when
# one is, 1 when none is, and 2 when the running commands cannot be read, so the caller
# leaves the lock alone rather than guess. A command matches when a word names the
# archon program and the word right after it is plugin, plugins or provider, the
# subcommands that take the plugin lock; only the first word naming archon is read, so
# an Archon server or workflow command matches nothing even when its arguments (a Run's
# prompt, say) mention plugins or providers, and the pi provider program,
# archon-provider-pi, is not the archon program (fac-as77.55). The checker's own process
# and its ancestors are skipped, because a shell that launched install with a command
# string mentioning a plugin command is no plugin command itself, and a live plugin
# command is never install's ancestor (fac-mre8.50).
archon_plugin_command_running() {
	python3 - <<'EOF'
import os, subprocess, sys
try:
    listing = subprocess.run(["ps", "-axww", "-o", "pid=,ppid=,command="], capture_output=True, text=True, timeout=10)
except Exception:
    sys.exit(2)
if listing.returncode != 0:
    sys.exit(2)
processes = []
parents = {}
for line in listing.stdout.splitlines():
    fields = line.strip().split(None, 2)
    if len(fields) != 3:
        continue
    try:
        pid, ppid = int(fields[0]), int(fields[1])
    except ValueError:
        continue
    parents[pid] = ppid
    processes.append((pid, fields[2]))
own_pids = set()
ancestor_pid = os.getpid()
while ancestor_pid and ancestor_pid not in own_pids:
    own_pids.add(ancestor_pid)
    ancestor_pid = parents.get(ancestor_pid, 0)
for pid, command in processes:
    if pid in own_pids:
        continue
    tokens = command.split()
    for index, token in enumerate(tokens):
        if token.rsplit("/", 1)[-1] != "archon":
            continue
        if index + 1 < len(tokens) and tokens[index + 1] in ("plugin", "plugins", "provider"):
            sys.exit(0)
        break
sys.exit(1)
EOF
}

# Remove Archon's plugin lock when nothing still owns it, so a retry can run. An attempt
# that timed out or was killed cannot remove its own lock, and the empty directory it
# leaves at $ARCHON_HOME/plugins/.mutation-lock then fails every later plugin command
# with "Plugin mutation locked" (fac-mre8.50). The lock goes only when it is empty --
# rmdir refuses a non-empty directory, so a lock holding anything stays -- and only
# when no Archon plugin command is still running, because removing a live command's
# lock would let two plugin mutations race. Remove it unconditionally was passed over
# for that race; leaving it was passed over because the retry could then never succeed.
clear_stale_plugin_lock() {
	plugin_lock=$ARCHON_HOME/plugins/.mutation-lock
	[ -d "$plugin_lock" ] || return 0
	plugin_command_status=0
	archon_plugin_command_running || plugin_command_status=$?
	if [ "$plugin_command_status" -eq 0 ]; then
		# Confirm the sighting a second later: a plugin command that was only just
		# finishing when first seen is gone by then, and its lock is stale in fact,
		# while one truly still running is still there and still blocks the clear.
		sleep 1
		plugin_command_status=0
		archon_plugin_command_running || plugin_command_status=$?
	fi
	[ "$plugin_command_status" -eq 1 ] || return 0
	rmdir "$plugin_lock" 2>/dev/null || true
}

# Archon and its pi provider from the release, checked against its checksums.txt, and the
# Factory's own pi from npm, each only when the installed version differs. The pi goes into
# the Factory's root and is run through the commands/pi script; the person's pi is never installed over or
# upgraded (fac-amz.1).
install_versions() {
	# Before any Archon command runs, version probe included (see the function).
	remove_dropped_archon_providers
	os=$(uname -s | tr 'A-Z' 'a-z')
	arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
	if ! "$ARCHON_HOME/bin/archon" --version 2>/dev/null | grep -q "v$archon_version\$"; then
		url=https://github.com/coleam00/Archon/releases/download/v$archon_version
		mkdir -p "$ARCHON_HOME/bin"
		# The Archon download survives GitHub resetting it partway through: the release
		# rehearsal saw it die twice with curl (92), HTTP/2 stream not closed cleanly,
		# after about 30 minutes each (fac-mre8.42). curl -C - resumes from the
		# archon.new the failed attempt leaves behind, so a retry keeps the half hour
		# already downloaded instead of starting over; restarting whole on every
		# retry was passed over for exactly that reason. Three attempts per round,
		# with a pause a test sets to 0 through FACTORY_ARCHON_DOWNLOAD_PAUSE. A
		# server that refuses the resume range (curl 33) loses the partial file, so
		# the next attempt starts over. A resumed file whose checksum does not match
		# -- a partial left by an older pin, say -- is deleted and downloaded fresh
		# on the second round. When every attempt fails, archon.new stays in place,
		# so running install again resumes it; the checksum check below still stands
		# between any download and the binary that replaces the installed one.
		archon_download_pause=${FACTORY_ARCHON_DOWNLOAD_PAUSE:-5}
		archon_checksum_matched=0
		for round in 1 2; do
			download_status=0
			for attempt in 1 2 3; do
				download_status=0
				curl -fsSL -C - -o "$ARCHON_HOME/bin/archon.new" "$url/archon-$os-$arch" || download_status=$?
				if [ "$download_status" -eq 33 ]; then
					rm -f "$ARCHON_HOME/bin/archon.new"
					download_status=1
				fi
				if [ "$download_status" -eq 0 ]; then break; fi
				if [ "$attempt" -lt 3 ]; then
					echo "note: the Archon download from GitHub failed partway through, so install resumes it" >&2
					sleep "$archon_download_pause"
				fi
			done
			if [ "$download_status" -ne 0 ]; then
				echo "error: the Archon download from GitHub failed partway through, so run scripts/install.sh again to resume the install." >&2
				exit 1
			fi
			want_checksum=$(curl -fsSL "$url/checksums.txt" | awk -v f="archon-$os-$arch" '$2 == f {print $1}')
			if [ "$(shasum -a 256 "$ARCHON_HOME/bin/archon.new" | cut -d' ' -f1)" = "$want_checksum" ]; then
				archon_checksum_matched=1
				break
			fi
			rm -f "$ARCHON_HOME/bin/archon.new"
			if [ "$round" -eq 1 ]; then
				echo "note: the Archon download from GitHub did not match its checksum, so install downloads it again from the start" >&2
			fi
		done
		if [ "$archon_checksum_matched" -ne 1 ]; then
			echo "error: Archon $archon_version download does not match its checksum" >&2
			exit 1
		fi
		chmod +x "$ARCHON_HOME/bin/archon.new" && mv "$ARCHON_HOME/bin/archon.new" "$ARCHON_HOME/bin/archon"
	fi
	# The plugin download is one network fetch and the usual failure is a dropped
	# connection, so one retry after a short pause saves most failed installs. When the
	# retry fails too, say which step failed and that running install again resumes it,
	# instead of leaving Archon's bare error as the last line (fac-mre8.24). A retry
	# that ran out of time (exit 124) gets its own sentence: a slow connection that
	# needs longer than the limit is not a dropped network, and naming
	# FACTORY_PROVIDER_ADD_TIMEOUT is the way out, since running install again alone
	# would hit the same limit. A retry Archon refused on its plugin lock gets its own
	# sentence too, naming the lock and its path: install greps the captured words for
	# .mutation-lock (see the capture above), so a lock merely standing after a failure
	# does not make install blame the lock for a failure the lock did not cause.
	# provider_add_timeout and provider_add_pause resolve
	# those settings once (1200 and 5 seconds by default; a test sets the pause to 0
	# and the timeout to 1), so the bound an attempt runs under and the bound the
	# timeout sentence names cannot drift apart.
	if ! grep -qs "\"tag\": \"v$archon_version\"" "$ARCHON_HOME/plugins/installed/coleam00/Archon/plugins/provider-pi/receipt.json"; then
		provider_add_timeout=${FACTORY_PROVIDER_ADD_TIMEOUT:-1200}
		provider_add_pause=${FACTORY_PROVIDER_ADD_PAUSE:-5}
		provider_add_error_file=$(mktemp)
		provider_status=0
		for attempt in 1 2; do
			provider_status=0
			add_pi_provider "$provider_add_timeout" "$provider_add_error_file" || provider_status=$?
			cat "$provider_add_error_file" >&2
			if [ "$provider_status" -eq 0 ]; then
				break
			fi
			if [ "$attempt" -eq 1 ]; then
				echo "note: the Archon pi plugin download from GitHub failed, so install tries once more" >&2
				sleep "$provider_add_pause"
				# The failed attempt may have been killed before it could remove
				# Archon's plugin lock, and a lock still standing would fail this
				# retry at once; clear it when empty and unowned (see the function).
				clear_stale_plugin_lock
			fi
		done
		if [ "$provider_status" -ne 0 ]; then
			if [ "$provider_status" -eq 124 ]; then
				provider_add_message="error: the Archon pi plugin download from GitHub failed because it ran out of time after $provider_add_timeout seconds, which usually means a slow connection, so set FACTORY_PROVIDER_ADD_TIMEOUT to a larger number of seconds and run scripts/install.sh again to resume the install."
			elif grep -qsF ".mutation-lock" "$provider_add_error_file"; then
				provider_add_message="error: the Archon pi plugin download from GitHub failed because Archon's plugin lock is held at $ARCHON_HOME/plugins/.mutation-lock, so if no Archon plugin command is running, remove that lock and run scripts/install.sh again to resume the install."
			else
				provider_add_message="error: the Archon pi plugin download from GitHub failed, usually because the network dropped, so run scripts/install.sh again to resume the install."
			fi
			echo "$provider_add_message" >&2
			rm -f "$provider_add_error_file"
			exit 1
		fi
		rm -f "$provider_add_error_file"
	fi
	write_archon_retention
	seed_archon_update_check
	mkdir -p "$pi_root" "$factory/commands"
	# Writing the launcher also changes this shell for the rest of install: it leads
	# PATH with the shim for the node it chose and removes that folder when install
	# ends. The npm install below is the first step that needs it, so install_versions
	# states the effect here rather than hiding it inside write_pi_launcher.
	write_pi_launcher
	[ "$("$factory/commands/pi" --version 2>/dev/null)" = "$manager_pi_version" ] ||
		npm install --prefix "$pi_root" --silent "@earendil-works/pi-coding-agent@$manager_pi_version" >/dev/null
	install_photon_wasm
}

# The first node that starts, as an absolute path: each node on PATH in order, then the
# folders a Mac keeps node in. An empty PATH segment stands for the current directory,
# as it does in PATH itself, so it is walked too and made absolute against where
# install stands; skipping it silently would break the promise above. A bare "env
# node" launcher takes whatever node is first on the PATH of whoever starts pi, and
# Homebrew's node 26.5.0 has not started since 2026-12-10 (libllhttp.9.4.dylib
# missing), which crashed every pi herdr spawned (fac-as77.55). Each candidate must
# answer --version; a broken one is skipped. A test names stand-in fallbacks with
# FACTORY_NODE_FALLBACKS, a colon-separated list like FACTORY_BREW_CANDIDATES and
# FACTORY_CLAUDE_CANDIDATES take.
choose_node() {
	candidates=$(
		each_candidate_in "$PATH" /node
		each_candidate_in "${FACTORY_NODE_FALLBACKS-/opt/homebrew/opt/node@22/bin/node:/opt/homebrew/bin/node:/usr/local/bin/node}"
	)
	while IFS= read -r candidate; do
		[ -n "$candidate" ] || continue
		[ -x "$candidate" ] || continue
		"$candidate" --version >/dev/null 2>&1 || continue
		case $candidate in
		/*) printf '%s\n' "$candidate" ;;
		./*) printf '%s/%s\n' "$(pwd)" "${candidate#./}" ;;
		*) printf '%s/%s\n' "$(pwd)" "$candidate" ;;
		esac
		return 0
	done <<EOF_CANDIDATES
$candidates
EOF_CANDIDATES
	return 1
}

# A path quoted for a script this one writes: single quotes around it, with each single
# quote in it escaped as the four characters that close, escape and reopen the quote, so
# a folder holding a quote, a dollar or a backtick reaches the script as itself instead
# of breaking out of the double quotes it sat in before.
quoted_path() {
	printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

# A shim `node` running the chosen one, in a new folder printed for the caller: npm and
# the other tools install runs start with "#!/usr/bin/env node" too. A shim, not the chosen
# node's own folder, which would also put that folder's npm ahead of the one the shell
# chose. The shim is needed only while install runs, so the caller removes it on exit.
shim_node() {
	node_shim=$(mktemp -d "${TMPDIR:-/tmp}/factory-node.XXXXXX")
	printf '#!/bin/sh\nexec %s "$@"\n' "$(quoted_path "$1")" >"$node_shim/node"
	chmod +x "$node_shim/node"
	printf '%s\n' "$node_shim"
}

# commands/pi runs the Factory's pi with the node install chose, so a broken node elsewhere
# on PATH never stops a Manager or a Run. It is a script, not a link to the package's
# bin/pi, whose first line is "#!/usr/bin/env node". The old link is removed first: writing
# through it would overwrite the package's own file.
#
# Interface: this writes $factory/commands/pi and, beyond writing it, changes the
# caller's shell for the rest of install. It exports a PATH led by the shim folder it
# makes for the chosen node, so every tool install runs afterwards, npm first, starts
# with that node however its first line names one; and it installs an EXIT trap that
# removes the shim folder when install ends. A caller that does not want either effect
# must not call it. install_versions makes the call and states both effects there.
write_pi_launcher() {
	pi_node=$(choose_node) || {
		echo "error: no node on this Mac starts (every node it tried failed node --version), so the Factory's pi cannot run; install a working node with brew install node@22 and run scripts/install.sh again." >&2
		exit 1
	}
	node_shim=$(shim_node "$pi_node")
	PATH=$node_shim:$PATH
	export PATH
	trap 'rm -rf "$node_shim"' EXIT
	rm -f "$factory/commands/pi"
	printf '#!/bin/sh\nexec %s %s "$@"\n' "$(quoted_path "$pi_node")" "$(quoted_path "$pi_cmd")" >"$factory/commands/pi"
	chmod +x "$factory/commands/pi"
}

# Merges the keys of JSON file $2 into JSON file $1, creating $1 if missing. The merge
# itself is bin/merge-json's, the one implementation a Manager's start trusts its
# checkout through too (fac-uf8d.3), so install and the launcher cannot drift apart.
merge_json() {
	"$src/bin/merge-json" "$1" "$2"
}

# The project's root Bead (fac-3s1x.1): one Epic in the project's own Beads standing for
# the project itself, labelled project-root with no parent and titled with the project's
# folder name. A child made under the root by hand inherits the label, so a labelled
# Epic with a parent is never taken for the root (fac-mre8.31). The
# GM reads these to order projects, and their descriptions to route an idea to the
# project that owns what it shows or changes. Made when the project has none, with every open
# top-level Epic moved under it keeping their ids (bd update --parent keeps an Epic's id
# and its children); a root the person or the GM already set is never changed, so a
# second run is safe. A new root starts with the three empty headings of the project's
# ownership statement (Owns; Does not own; Reads from), which the project's own Manager
# fills in at its status check; an existing description is left alone. "Open" reads as
# not closed, so paused work still nests while closed history stays top-level. A
# project whose Beads cannot be read keeps its setup without one, with a note, so one
# broken project never stops the rest.
ensure_root_bead() {
	repo=$1
	command -v bd >/dev/null 2>&1 || { echo "note: bd is not installed, so $repo keeps no root Bead" >&2; return 0; }
	python3 - "$repo" "$(basename "$repo")" <<'EOF'
import json, subprocess, sys
repo, name = sys.argv[1], sys.argv[2]
label = "project-root"

def run_bd(*args):
    return subprocess.run(["bd", *args], cwd=repo, capture_output=True, text=True)

def read_bead_list(args):
    done = run_bd(*args)
    if done.returncode != 0:
        return None
    try:
        parsed = json.loads(done.stdout)
    except ValueError:
        return None
    return parsed if isinstance(parsed, list) else None

labelled = read_bead_list(["list", "--all", "--label", label, "--json", "-n", "0"])
top = read_bead_list(["list", "--no-parent", "-t", "epic", "--json", "-n", "0"])
if labelled is None or top is None:
    sys.stderr.write(f"note: {repo} has no readable Beads database, so it keeps no root Bead\n")
    sys.exit(0)
# The root Bead is the labelled Epic with no parent: a child that inherited the label
# carries a parent, so it never counts here (fac-mre8.31).
roots = [bead for bead in labelled if isinstance(bead, dict) and not bead.get("parent") and bead.get("issue_type") in (None, "epic")]
if roots:
    roots.sort(key=lambda bead: str(bead.get("created_at", "")))
    root = roots[0]["id"]
else:
    made = run_bd("create", "--silent", "--type=epic", f"--title={name}", f"--labels={label}",
               "-d", "Owns:\n\nDoes not own:\n\nReads from:")
    if made.returncode != 0:
        sys.stderr.write(f"note: {repo} keeps no root Bead: {(made.stderr or made.stdout).strip()}\n")
        sys.exit(0)
    root = made.stdout.strip()
for bead in top:
    if bead.get("id") == root or label in (bead.get("labels") or []):
        continue
    moved = run_bd("update", bead["id"], "--parent", root)
    if moved.returncode != 0:
        sys.stderr.write(f"note: {bead['id']} stays top-level: {(moved.stderr or moved.stdout).strip()}\n")
EOF
}

setup_project() {
	repo=$(cd "$1" && pwd)
	# A per-project run through the installed copy (`factory new` calls the installed
	# scripts/install.sh, whose own folder holds no source tree) reads the installed
	# release tree instead, so setting up a project keeps working with no clone on the
	# Mac (fac-y6zb.1). A run from a checkout or an unpacked copy keeps its own tree.
	if [ ! -d "$src/workflows/factory" ] && [ -d "$release_dir/workflows/factory" ]; then
		src=$release_dir
	fi
	# A linked worktree (fac-uf8d.1) holds a `.git` file naming its main checkout's git
	# folder, not a folder of its own, and shares that checkout's one Beads database,
	# so it is set up like any checkout: `-e` takes both spellings or install would
	# stop at the first linked worktree a Manager's start put on the projects list,
	# leaving every later project unset up.
	[ -e "$repo/.git" ] && [ -d "$repo/.beads" ] || { echo "error: $repo needs git and Beads (bd init --role maintainer) first" >&2; exit 1; }
	# bd infers the contributor role in a repo that has an `upstream` remote (a fork), then
	# reads the empty contributor planning store instead of the repo's own .beads, so bd ready
	# shows no work (fac-3zx). Set on every setup, so the next install repairs a fork made
	# before this fix. The role is the repo's own git config, never a file in a commit, so a
	# branch cut from upstream's branch still carries none of it.
	git -C "$repo" config beads.role maintainer
	# The pane's herdr name, from the one rule in bin/pm-pane, so it matches the name
	# start gives the pane.
	pane=$("$src/bin/pm-pane" "$repo")
	read_profile
	# Demo videos are the Factory's, so one FACTORY_DEMOS serves every project (fac-3mz.7).
	demos=$factory/demos
	mkdir -p "$demos"

	# The Factory's Workflows are shared from the Workflow library (install_factory). A
	# copy that earlier setups put in the repo would win over the shared one, so it goes.
	rm -rf "$repo/.archon/workflows/factory"
	# A repo set up for the first time has no .archon folder for the .env below.
	mkdir -p "$repo/.archon"

	# The commit identity a Run uses (fac-woi). The Profile names both keys or neither, so
	# this is the one gate that decides; the .env and the repo's git config below both take
	# the answer, and a Profile that names half of one leaves the project's git as it is.
	git_name=${GIT_NAME-}
	git_email=${GIT_EMAIL-}
	if [ -z "$git_name" ] || [ -z "$git_email" ]; then
		git_name=
		git_email=
	fi

	# A Manager started in a linked worktree links the main checkout's `.env` into it
	# (project-manager/start), so this folder's `.env` can be that link. Writing this
	# checkout's pane name through it would overwrite the main checkout's
	# FACTORY_PM_AGENT with pm-<linked folder>, so a linked `.env` keeps the pane
	# name its main checkout's setup writes, while the settings every checkout of the
	# project shares (the check command, the pi folder, the demos folder and the
	# commit identity) still go to the one shared file. A linked worktree with a
	# `.env` file of its own is set up as its own checkout, pane name included.
	if [ -L "$repo/.archon/.env" ]; then
		pane=
	fi
	python3 - "$repo/.archon/.env" "$pi_dir" "$pane" "$demos" "${2-}" "$git_name" "$git_email" <<'EOF'
import os, sys
path, pi_dir, pane, demos, check, git_name, git_email = sys.argv[1:]
lines = open(path).read().splitlines() if os.path.exists(path) else []
env = dict(l.split("=", 1) for l in lines if "=" in l and not l.startswith("#"))
want = {"PI_CODING_AGENT_DIR": pi_dir}
if pane:
    want["FACTORY_PM_AGENT"] = pane
want["FACTORY_DEMOS"] = demos
if check:
    want["FACTORY_CHECK"] = check
elif "FACTORY_CHECK" not in env:
    sys.exit("error: give the project's check command the first time, for example: scripts/install.sh <repo> 'python3 -m unittest'")
# The Profile's commit identity, which a Run's nodes read from this env (fac-woi). The
# shell passes both keys or neither, so one name here covers all four variables.
if git_name:
    want.update({"GIT_AUTHOR_NAME": git_name, "GIT_COMMITTER_NAME": git_name,
                 "GIT_AUTHOR_EMAIL": git_email, "GIT_COMMITTER_EMAIL": git_email})
for k, v in want.items():
    v = "'" + v.replace("'", "'\\''") + "'" if any(c in v for c in " \"'$;&|") else v
    hit = [i for i, l in enumerate(lines) if l.startswith(k + "=")]
    if hit:
        lines[hit[0]] = f"{k}={v}"
    else:
        lines.append(f"{k}={v}")
new = "\n".join(lines) + "\n"
if not os.path.exists(path) or open(path).read() != new:
    open(path, "w").write(new)
EOF
	# The project's repo commits as the Profile's identity whatever this Mac's global git
	# email is, so a public repo never takes the work one (fac-woi). The `.env` above gives
	# a Run's nodes the same identity as variables.
	if [ -n "$git_name" ]; then
		git -C "$repo" config user.name "$git_name"
		git -C "$repo" config user.email "$git_email"
	fi
	# Kept out of git by the repo's own exclude file, not .gitignore, so setup leaves the
	# working tree clean: a changed .gitignore and an untracked pack stopped the Project
	# Manager's git pull --rebase. The exclude file git reads is the common dir's: a
	# linked worktree's own git dir is its private folder under the main checkout's
	# `.git/worktrees/`, whose exclude file git never reads.
	exclude=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/info/exclude
	mkdir -p "$(dirname "$exclude")"
	for p in .archon/.env; do
		grep -qxF "$p" "$exclude" 2>/dev/null || echo "$p" >> "$exclude"
	done

	# The Factory's pi folder trusts the project's repo too, in case a Run opens it directly;
	# without trust, pi stops at a "Trust project folder?" prompt. A Manager starts in the
	# repo, so the Manager's folder trusts it too.
	merge_json "$pi_dir/trust.json" "{\"$repo\": true}"
	merge_json "$pm_dir/trust.json" "{\"$repo\": true}"

	# The project's root Bead, which a full install gives every listed project and
	# `factory new` gives a new one through this same step (fac-3s1x.1).
	ensure_root_bead "$repo"

	mkdir -p "$config"
	grep -qxF "$repo" "$config/projects" 2>/dev/null || echo "$repo" >> "$config/projects"
}

# Sourcing defines the functions above and returns without running any step, so an agent or
# a test can load one function alone (fac-a6c). Only running this file as a command installs.
# The return probe tells sourced from executed no matter how the command was invoked: run
# through an interpreter (sh scripts/install.sh) $0 names the interpreter, so a $0 check
# would mistake the run for a source and exit without installing.
if return 0 2>/dev/null; then return 0; fi

# --claude, wherever a person puts it on the full install command, asks for Claude on this
# Mac (fac-as77.19.1): the flag is taken out here, preserving every other argument exactly,
# and install_factory records the choice in the Profile so later installs keep Claude without
# it. The per-project form takes no bridge either way, so the flag changes nothing there.
want_claude=
args_total=$#
args_seen=0
while [ "$args_seen" -lt "$args_total" ]; do
	arg=$1
	shift
	if [ "$arg" = --claude ]; then want_claude=1; else set -- "$@" "$arg"; fi
	args_seen=$((args_seen + 1))
done

# A terminal whose PATH lacks Homebrew's bin folder still installs: take in its shell
# lines, or stop with where to get it, before any step calls a Homebrew tool by name.
ensure_homebrew_env

# The Archon step of the guided first run (SETUP.md, fac-amz.1): install only the pinned
# Archon and the Factory's own pi, so a newcomer's both arrive before the rest. It
# ships the example Profile when the Mac has none, because ARCHON_HOME comes from it.
if [ "${1-}" = --versions ]; then
	ship_profile
	read_profile
	install_versions
	exit 0
fi

if [ $# -eq 0 ]; then
	install_factory
	# ~/.config/factory/projects is the one list of projects. A listed folder that is
	# gone from this Mac is skipped with a note rather than stopping install. A listed
	# project with no check command is skipped the same way, naming the command that
	# sets it up; asked for by name, that project keeps its error (fac-v18t).
	while IFS= read -r repo; do
		if [ -z "$repo" ]; then continue; fi
		if [ ! -d "$repo" ]; then echo "skipped: $repo is in $config/projects but not on this Mac" >&2; continue; fi
		if [ -e "$repo/.git" ] && [ -d "$repo/.beads" ] && ! grep -qs '^FACTORY_CHECK=' "$repo/.archon/.env"; then
			echo "skipped: $repo has no check command; set it up with: scripts/install.sh $repo '<check>'" >&2
			continue
		fi
		setup_project "$repo"
	done < "$config/projects"
else
	setup_project "$@"
fi
