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
#   scripts/install.sh --beside-runs            change nothing, and print why this install
#                                               cannot go in while Runs are going or paused,
#                                               or nothing when it can
#
# Everything the Factory installs is under ~/.local/share/factory, its one root (the
# Human, 2026-10-21), except Archon's home, which the Profile names; the settings a person
# edits are in ~/.config/factory. Steps outside those folders are opt-in parts the
# Profile's PARTS names: `commands` links the Factory's commands into ~/.local/bin, drops a
# retired Factory link from ~/.agents/skills, and puts ~/.local/bin on the login shell's
# PATH through one marked line in ~/.zprofile, and `login-jobs` writes the launchd jobs
# that start the herdr server and the board at login, refresh both pi folders' model
# catalogs hourly (fac-as77.52) and run bin/watchdog every 2 minutes.
# `archon-web` writes the launchd job that starts Archon's web page at login, and
# `hub` writes the launchd job that starts
# the hub page's server at login and, where the Profile names Tailscale serving, forwards
# a path of the Mac's Tailscale address to it. Installing the Factory also switches off,
# once for each tool on a Mac, the usage counts Beads and GitHub's command line tool
# report, through each tool's own saved setting: `bd metrics off`, which changes Beads'
# ~/.config/bd/config.yaml, and `gh config set telemetry disabled`, which changes
# GitHub's ~/.config/gh/config.yml (fac-as77.218.2). A small file in the Factory's folder,
# usage-counts-off, names each tool already switched off, so a later install leaves a
# count a person turned back on alone. A tool that is missing, or whose command fails, is
# noted by name and left off that file, so the next install tries it again. No PARTS name
# turns this off. So a neutral Profile's install writes nothing outside the Factory's
# folders but five jobs and those two changed settings elsewhere. The jobs are factory.gm
# (fac-as77.31.4), which starts the GM's pane at login on every Mac with no setting naming
# it, because the GM runs whenever the Mac is on; factory.tmp-sweep (fac-as77.76.1), which
# deletes scratch left in /tmp for two days at login and every six hours; factory.run-look
# (fac-as77.172.1), which starts the Runs that wait; factory.keep-awake, which keeps the Mac awake
# while a build or check runs; factory.daily-promotion (fac-as77.92.6),
# which runs bin/daily-promotion at 09:00, because every Mac's projects have a develop branch
# to move onto main (fac-amz.5, fac-0r6.2, fac-mre8.16, fac-ook.2, fac-as77.31.4). A part
# taken out of PARTS loses its launchd jobs at the next install. The assistant door is no part:
# its ASSISTANT_DOOR setting opens or closes it at once through factory_core/door/control.py,
# and install applies the Profile's value through that same module (publish_door), so a neutral
# Profile's install writes no door job, fetches no sign-in kit and publishes nothing.
# `usage-app` and `memory-app`
# turn the login jobs of two menu bar apps on, and install turns them off without those names;
# it writes neither app nor its job file, which belong to repos of their own. An install into
# any home but the account's own leaves every login job out (may_change_login_jobs). Project Managers
# run in the Factory's own pi folder, ~/.local/share/factory/pm-agent, beside the Run
# folder, so the person's ~/.pi/agent is never written. The Factory's own pi is pinned in
# ~/.local/share/factory/pi and run through the commands/pi script; the person's pi is left as it is
# (fac-amz.1). Tools whose home is shared with other uses (launchd) get only
# the Factory's own files.
#
# The Profile, ~/.config/factory/profile, says how the core behaves on this Mac: how Runs
# land, the Archon home and the Workflow library, and the Chains file. install reads it
# and follows it, ships config/profile when no Profile exists, and never overwrites one
# (fac-qpv.6.3) besides moving an EO_MODEL line to EM_MODEL where a Profile written before the
# rename holds one (fac-as77.189.9). Its CLAUDE key, written by an install given --claude, says whether this Mac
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
# when it runs from a git checkout. `factory version` prints that record. A full
# install also notes the settings it ran with, which is what "saved, not applied yet" is
# worked out against (bin/factory_core/settings.py says how).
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
# The form of the records that two versions of the Factory share while Runs finish on the earlier one:
# the Run queue, record.db, upkeep.json and all else outside the versions' folders. Raised only for a
# change the version before cannot live with, because such an install waits until no Run is going or
# paused; AGENTS.md says how a record changes without that.
shared_records=1
# The Beads board, beads-ui, which the login-jobs part starts at login (fac-mre8.7).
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

# How often the launchd job factory.watchdog runs bin/watchdog, in seconds.
watchdog_interval=120

# How often the login job factory.run-look looks whether a Run that waits may start, in seconds. The
# same twenty seconds stand between two starts (SPACING_SECONDS in bin/run-slots).
run_look_interval=20

# How often the login job factory.keep-awake looks whether a build or check is running, in seconds.
keep_awake_interval=30

# How often the login job factory.tmp-sweep runs bin/tmp-sweep after it runs at load, in
# seconds (fac-as77.76.1): six hours, so a folder an agent left stands at most two days
# plus six hours, and a Mac that sleeps through a tick loses nothing the next one does not
# catch.
tmp_sweep_interval=21600

# Python for the short steps below. They need the standard library alone, so it starts without the
# person's settings and packages: a broken one cannot stop an install, and each of some twenty starts
# takes half the time.
py() {
	python3 -E -S "$@"
}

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

# Whether the Profile's PARTS names one part. Install writes outside the Factory's folders
# only for a part PARTS names, except the login jobs of the GM, of the /tmp sweep, of keep-awake and of the look
# that starts waiting Runs, which every install writes with no setting naming them (fac-amz.5,
# fac-0r6.2, fac-as77.31.4, fac-as77.76.1), and except the two saved settings a full install
# changes in Beads' and GitHub's own config files, once for each tool on a Mac, to switch
# their usage counts off, which no part names (fac-as77.218.2). A part PARTS does not name is
# switched off: drop_unasked_jobs takes its login jobs away, and switch_app_jobs turns an
# app's job off. PARTS ships empty and setup records the person's ticks there.
# install_factory has refused any name the settings list does not know; usage-page and
# memory-page are known there but asked about only by the status page. A value may run over
# lines or end in a carriage return, so it is read word by word.
part_on() {
	for part in $(printf '%s' "${PARTS-}" | tr '\r' ' '); do
		[ "$part" != "$1" ] || return 0
	done
	return 1
}

# The Profile, this Mac's one settings file (fac-qpv.6.3). A Mac with no Profile gets the
# shipped example, which is neutral; an edited Profile is never overwritten. Every
# path that reads the Profile ships it first, because ARCHON_HOME comes from it.
ship_profile() {
	mkdir -p "$config"
	[ -f "$profile" ] || cp "$src/config/profile" "$profile"
}

# The Epic agent's model setting moved from EO_MODEL to EM_MODEL with its role: a Profile
# written before holds the old key, so the full install puts the new key in its place holding
# what the old held (its Chain renamed), through the settings module's own key move, and
# leaves the old line commented as that move leaves every key it replaces. The full install
# only (install_factory, beside the seed below): the --versions step moves nothing, beside
# the version still in use, and a move made there would read at the full install as before
# the switch. $1 says whether eo still stands in the Chains file, which is what tells an
# EM_MODEL line with no EO_MODEL beside it from the renamed agent's own: while eo stands,
# such a line is the retired role's setting, left when that role's setting left the list,
# and the agent keeps its model through the Chain instead, which the seed fills with eo's
# models. A second full install changes nothing here: no EO_MODEL line stands, and eo is
# gone from the Chains file.
move_epic_agent_model() {
	if grep -Eq '^[[:space:]]*(export[[:space:]]+)?EO_MODEL=' "$profile"; then
		python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import replace_old_keys, em_model_value; replace_old_keys(sys.argv[2], ["EO_MODEL"], "EM_MODEL", em_model_value)' "$src/bin" "$profile"
	elif [ "${1:-0}" = 1 ] && grep -Eq '^[[:space:]]*(export[[:space:]]+)?EM_MODEL=' "$profile" && ! grep -Eq '^[[:space:]]*(export[[:space:]]+)?EM_MODEL="?chain/em"?[[:space:]]*$' "$profile"; then
		python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import replace_old_keys; replace_old_keys(sys.argv[2], ["EM_MODEL"], "EM_MODEL", lambda values: "chain/em")' "$src/bin" "$profile"
	fi
}

# Every setting install needs, asked of the one settings list in one call (fac-as77.145.11).
# The list is the one in the tree this install runs from, never another tree's, whose reading
# could differ from the tree doing the installing: after sync_release that is the release
# being installed. A step that needs the settings stops rather than run with none. One
# install reads here again for each project it sets up, so only the first reading says the
# warnings. In a full install (want_applied_capture) that first reading also hands over
# applied_capture, which note_applied_capture hands back at the end; why it is kept in this
# shell meanwhile is said at the top of bin/factory_core/settings.py.
read_profile() {
	[ -f "$profile" ] || { echo "error: no Profile at $profile; run scripts/install.sh" >&2; exit 1; }
	# Cleared first, so only the Profile, through the list, never the calling shell, says
	# whether this Mac chose Claude, which parts it has, or where anything stands.
	unset ARCHON_HOME LIBRARY CHAINS CLAUDE PARTS PM_SKILLS_DIR LIBRARY_REPO GIT_NAME GIT_EMAIL DEMOS_SERVE ASSISTANT_DOOR
	profile_quiet=
	capture_applied=
	if [ -n "${install_profile_read-}" ]; then profile_quiet=--quiet; elif [ -n "${want_applied_capture-}" ]; then capture_applied=--capture-applied; fi
	install_profile_read=1
	install_settings=$(python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import main; main(sys.argv[2:])' "$src/bin" $profile_quiet $capture_applied ARCHON_HOME LIBRARY CHAINS CLAUDE PARTS PM_SKILLS_DIR LIBRARY_REPO GIT_NAME GIT_EMAIL DEMOS_SERVE ASSISTANT_DOOR) || {
		echo "error: the settings could not be read from the settings list in $src/bin, so install stopped" >&2
		exit 1
	}
	eval "$install_settings"
	# bin/archon-roles reads Archon's home from the environment.
	export ARCHON_HOME
}

# Hands the capture back at a successful end, with the values this install rewrote itself
# beside it: applied_CLAUDE and the two applied_HUB_TAILSCALE names are set only where it
# rewrote them. An install that did everything but keep this note still succeeded, so a
# failure here is passed over.
note_applied_capture() {
	set -- --record-applied "${applied_capture-}"
	if [ -n "${applied_CLAUDE+x}" ]; then set -- "$@" "CLAUDE=$applied_CLAUDE"; fi
	if [ -n "${applied_HUB_TAILSCALE_LOGIN+x}" ]; then set -- "$@" "HUB_TAILSCALE_LOGIN=$applied_HUB_TAILSCALE_LOGIN"; fi
	if [ -n "${applied_HUB_TAILSCALE_NAME+x}" ]; then set -- "$@" "HUB_TAILSCALE_NAME=$applied_HUB_TAILSCALE_NAME"; fi
	python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.settings import main; main(sys.argv[2:])' "$src/bin" "$@" || true
}

# One pi package source into one pi folder, quietly: pi records the source in that folder's
# settings.json and fetches it from its repo. The pi is the Factory's own, so nothing goes
# through the copy the person runs.
pi_install() {
	PI_CODING_AGENT_DIR=$1 "$pi_cmd" install "$2" >/dev/null
}

# The one add-on list, asked through its module: `carry` brings this Mac's ADDONS up to
# date, and its PARTS (carrying the old lines into them the first time, and refusing a bad
# line or name before install changes anything), `packages` and `extensions` name what
# one pi loads, `source` a shipped add-on's pinned source, and `write-packages` writes
# one folder's final package list from the list. The module reads the Profile itself, so
# no step here names a package source of its own.
addons_py() {
	PYTHONPATH="$src/bin${PYTHONPATH:+:$PYTHONPATH}" python3 -m factory_core.addons "$@"
}

# The sets of the Runs' packages, through their module: `next` makes a copy to change and
# prints its folder, and `use` puts it in place.
run_packages_py() {
	PATH="$factory/commands:$PATH" PYTHONPATH="$src/bin${PYTHONPATH:+:$PYTHONPATH}" python3 -m factory_core.run_packages "$@"
}

# Every package source the list names for one pi folder ($2: managers or runs) in one
# class ($3: shipped or extra), one per line, for a folder ($1) to install with pi.
# The classes keep the order install has always asked pi in: the shipped packages, then
# this Mac's own, each in the list's order.
pi_packages_for() {
	for package in $(addons_py packages --profile "$profile" --pi "$2" --only "$3"); do
		pi_install "$1" "$package"
	done
}

# One folder's ($1) final package list, written from the one list for its pi ($2): the
# bridges included only where this Mac has their programs, as the steps above that
# install them already decided (a Claude Code found for Claude, agy for Gemini).
write_addon_packages() {
	claude_flag=
	agy_flag=
	[ -z "$claude_code_path" ] || claude_flag=--claude
	agy_installed && agy_flag=--agy
	addons_py write-packages "$1" --profile "$profile" --pi "$2" $claude_flag $agy_flag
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
	py - "$1" "${2-}" "${3-}" <<'EOF'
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
	py - "$1" <<'EOF'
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
	py - "$1" <<'EOF'
import json, sys
try:
    chains = json.load(open(sys.argv[1]))
except Exception:
    chains = {}
sys.exit(0 if isinstance(chains, dict) and chains else 1)
EOF
}

# Whether the Chains file at $1 still holds an eo line: the one fact that tells the install
# switching the Epic agent from eo to em that the switch has not happened yet on this Mac
# (fac-as77.189.9). A file that cannot be read as an object holds no eo.
chains_holds_eo() {
	py - "$1" <<'EOF'
import json, sys
try:
    chains = json.load(open(sys.argv[1]))
except Exception:
    chains = {}
sys.exit(0 if isinstance(chains, dict) and "eo" in chains else 1)
EOF
}

# The Factory's fork of pi-claude-bridge into a pi folder's own git folder, unless that fork
# is already there at the pinned tag: its folder exists and the folder's settings name the
# pinned source. Each Factory pi folder gets its own copy, so the Factory borrows nothing
# from the person's pi but the login (the Human, 2026-10-21), and a Chain may name a
# claude-bridge model in a Manager's session as it does in a Run's. A folder that still
# holds the old npm bridge loses its npm copy here, because pi identifies an npm package by
# name and a git package by its repository URL, so leaving both would load both copies and
# register the claude-bridge provider twice; its old npm settings entry is cleared when
# the folder's final package list is written from the one list below, which names the fork
# there when Claude is chosen. A second install that already has the fork asks pi for nothing again and leaves
# no npm copy behind. Its pinned source ($2) is the shipped list's, asked of the module.
#
# For one bridge install under a found Claude Code (fac-as77.19.2), the folder settings'
# npmCommand is set for that install alone and restored after it: set_bridge_npm_command
# prints the npmCommand it replaces (empty when the folder had none), and
# restore_bridge_npm_command puts that one back or takes the key out.
set_bridge_npm_command() {
	py - "$1" <<'EOF'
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
	py - "$1" "${2-}" <<'EOF'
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

# The bridge is installed without its optional bundled copy (fac-as77.19.2): pi installs a
# git package's dependencies by running its npmCommand setting (plain npm by default) as
# `npm install --omit=dev ...` in the package's folder, and an --omit on that command
# line replaces any inherited npm_config_omit, so the environment cannot skip the SDK's
# optional platform package that carries the bundled Claude Code (about 321 MB). The
# setting above therefore adds --omit=optional to the command line for this one install
# (repeated --omit flags add up, leaving pi's own --omit=dev in place) and is restored
# afterwards, so no later install in the folder inherits it. The folder's bridge then runs the
# Mac's one Claude Code through the path its settings name. The caller installs the
# bridge only with a Claude Code found (after Anthropic's installer when the Mac had
# none, fac-as77.19.3), so a folder never loads a bridge with no program behind it.
install_bridge() {
	folder=$1
	bridge_source=$2
	bridge_git_dir="$folder/git/github.com/bradley-mankoff/pi-claude-bridge"
	if [ ! -d "$bridge_git_dir" ] || ! grep -qsF "\"$bridge_source\"" "$folder/settings.json"; then
		previous_npm_command=$(set_bridge_npm_command "$folder/settings.json")
		if pi_install "$folder" "$bridge_source"; then bridge_installed=1; else bridge_installed=; fi
		restore_bridge_npm_command "$folder/settings.json" "$previous_npm_command"
		[ -n "$bridge_installed" ] || return 1
	fi
	rm -rf "$folder/npm/node_modules/pi-claude-bridge"
}

# One pi folder's Gemini bridge settings ($1/antigravity-bridge/config.json),
# merged from the shipped file so the pinned keys win while every setting the bridge
# saved itself survives: a /agy toggle, approvals.mode, and acp's other options.
# merge_json merges only the top level, which would replace whole acp and approvals
# blocks, so this merges nested objects too. The bridge reads this file from
# PI_CODING_AGENT_DIR, so it must be in the Managers' folder, not only in the
# person's ~/.pi/agent.
write_antigravity_bridge_settings() {
	py - "$1/antigravity-bridge/config.json" "$src/pi-agent/antigravity-bridge.json" <<'EOF'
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

# The pinned Gemini bridge into one pi folder ($1), unless it already holds it at
# the pin and its settings name it, then the shipped settings into the bridge's own
# config file. The Runs' folder gets it only where ADDONS adds runs to it;
# factory_core/addons.py says why it ships for the Managers alone.
# A Mac without agy gets nothing: no package and no settings file. Its pinned source
# ($2) is the shipped list's, asked of the module. The settings go into another folder ($3)
# where the package goes into a copy of the Runs' packages.
install_antigravity_bridge() {
	agy_installed || return 0
	folder=$1
	bridge_source=$2
	bridge_npm_dir="$folder/npm/node_modules/@estebanforge/pi-antigravity-bridge"
	if [ ! -d "$bridge_npm_dir" ] || ! grep -qsF "\"$bridge_source\"" "$folder/settings.json"; then
		pi_install "$folder" "$bridge_source" || return 1
	fi
	write_antigravity_bridge_settings "${3-$folder}"
}

# Beads and GitHub's tool each report which commands are used unless a person switches that
# off, and the Factory installs both, so its users were counted without being asked
# (fac-as77.218.2). Switch each off once on a Mac through its own saved setting, `bd metrics off`
# and `gh config set telemetry disabled`, which also covers commands a person types themselves,
# as an environment variable only a Factory launcher carried never could. Each tool already
# switched off stands one per line in $factory/usage-counts-off, so a later install leaves a
# person's own choice to turn a count back on alone. A tool that is missing, or whose command
# fails, prints one note naming it and is left off that list, so the next install tries it again;
# neither stops install.
switch_off_usage_counts() {
	mkdir -p "$factory"
	usage_counts_off=$factory/usage-counts-off
	touch "$usage_counts_off"
	if ! grep -qxF bd "$usage_counts_off"; then
		if command -v bd >/dev/null 2>&1 && bd metrics off >/dev/null 2>&1; then
			printf 'bd\n' >> "$usage_counts_off"
		else
			echo "note: Beads (bd) usage counts were not switched off, so they are still reported; turn them off with: bd metrics off — the next install tries again" >&2
		fi
	fi
	if ! grep -qxF gh "$usage_counts_off"; then
		if command -v gh >/dev/null 2>&1 && gh config set telemetry disabled >/dev/null 2>&1; then
			printf 'gh\n' >> "$usage_counts_off"
		else
			echo "note: GitHub's command line tool (gh) usage counts were not switched off, so they are still reported; turn them off with: gh config set telemetry disabled — the next install tries again" >&2
		fi
	fi
}

# code-review-graph for the reviews' code map (fac-1vm6.2): the tool bin/code-map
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
		put_link "$HOME/.pi/agent/auth.json" "$1/auth.json"
		return 0
	fi
	pm_auth="$pm_dir/auth.json"
	if [ -s "$pm_auth" ] && [ ! -L "$pm_auth" ]; then
		if [ "$1" = "$pm_dir" ]; then
			return 0
		fi
		put_link "$pm_auth" "$1/auth.json"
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
	py - "$pm_dir/skills/archon-cli/SKILL.md" <<'EOF'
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

# The Runs' packages in a set of their own, with one link naming the set in use
# (bin/factory_core/run_packages.py says why). Plain folders of an earlier install move into
# the first set.
lay_out_run_packages() {
	sets=$factory/run-packages
	# What roll_back puts back if this install fails after its switch: the set already in use,
	# before this layout makes one on a Mac that has none.
	if [ -L "$sets/in-use" ]; then
		old_set_name=$(readlink "$sets/in-use")
	else
		mkdir -p "$sets/1"
		ln -s 1 "$sets/in-use"
	fi
	for kind in npm git; do
		if [ -L "$pi_dir/$kind" ]; then continue; fi
		if [ -d "$pi_dir/$kind" ]; then
			rm -rf "$sets/in-use/$kind"
			mv "$pi_dir/$kind" "$sets/in-use/$kind"
		fi
		mkdir -p "$sets/in-use/$kind"
		ln -s "../run-packages/in-use/$kind" "$pi_dir/$kind"
	done
}

# put_back <file>: puts a file back as install_factory saved it in rollback_dir, or takes it away where
# there was none.
put_back() {
	saved=$rollback_dir/${1##*/}
	if [ -f "$saved" ]; then
		# A file install never reached (a refused install stopped it first) is already as
		# saved: putting it back would still rewrite it, mtime and all, and a refused
		# install changes nothing, the Profile included.
		if [ -f "$1" ] && cmp -s "$saved" "$1"; then return 0; fi
		cp "$saved" "$1.rollback"
		mv -f "$1.rollback" "$1"
	else
		rm -f "$1"
	fi
}

# roll_back: puts back what a failed install had already changed, so no step after the switch --
# a login job, a project's setup -- leaves the new version and set in use. The EXIT
# trap (install_exit below) calls it, because any of those steps can end the install under set -e. What
# goes back: the release tree sync_release replaced (kept whole beside it by a copy on this disk),
# the two links (versions/in-use and run-packages/in-use, which the lasting paths and the Runs' pi
# folder lead through), the version record, the Runs' settings and bridge settings, and the core
# Workflows, put back by running the earlier version's own install-workflows, and -- before
# the switch, where the eo-to-em rename writes them -- the Profile and the Chains file,
# saved before they moved. An extension link
# into project-manager/ that the earlier version has no file for is taken away, since it would
# dangle. What it does not put back: Archon, the Factory's pi and code-review-graph, which are
# installed before the switch, what the failed release wrote into the Managers' pi folder
# (its packages, settings and agents), a login job file it already rewrote, and the Runs' agents
# and trust.json. Everything else an install writes through the lasting paths (the Managers'
# linked skills and extensions) leads to the earlier version again once its link is back.
roll_back() {
	if [ "${release_saved-}" = 1 ] && [ -d "$factory/release-before" ]; then
		echo "note: the install failed, so the earlier release tree is put back" >&2
		rm -rf "$release_dir"
		mv "$factory/release-before" "$release_dir"
	fi
	# The rename's own moves went in before the switch, so they go back whether the switch
	# was reached or not: the earlier version whose tree may have been restored reads
	# EO_MODEL and eo in the Chains file.
	if [ "${rename_saved-}" = 1 ] && [ -n "${rollback_dir-}" ]; then
		put_back "$profile"
		if [ "${chains_saved-}" = 1 ]; then put_back "$CHAINS"; fi
	fi
	[ "${switched_version-}" = 1 ] || return 0
	echo "note: the install failed after the new version went in, so the earlier version and set of the Runs' packages are put back" >&2
	if [ -n "${old_version_name-}" ] && [ -d "$factory/versions/$old_version_name" ]; then
		put_link "$old_version_name" "$factory/versions/in-use"
		if [ -n "${LIBRARY-}" ] && [ -x "$factory/versions/$old_version_name/scripts/install-workflows" ]; then
			"$factory/versions/$old_version_name/scripts/install-workflows" "$LIBRARY" || true
		fi
	fi
	if [ -n "${old_set_name-}" ]; then
		put_link "$old_set_name" "$factory/run-packages/in-use"
	fi
	if [ -n "${rollback_dir-}" ]; then
		put_back "$factory/version.json"
		put_back "$pi_dir/settings.json"
		put_back "$pi_dir/claude-bridge.json"
	fi
	for link in "$pi_dir/extensions"/*.ts; do
		[ -L "$link" ] || continue
		case "$(readlink "$link")" in
			"$factory/project-manager/"*) [ -e "$link" ] || rm -f "$link" ;;
		esac
	done
}

# install_exit: the EXIT trap of a whole install. It keeps the status the install ended with,
# rolls a failed one back (above), and takes away install's own scratch: the node shim
# write_pi_launcher made and the saved settings roll_back needed. Set at the top of
# install_factory, and again by write_pi_launcher, which an install that runs no install_factory
# (the --versions step) also calls.
install_exit() {
	status=$?
	if [ "$status" -ne 0 ]; then roll_back || true; fi
	[ -z "${node_shim-}" ] || rm -rf "$node_shim"
	[ -z "${rollback_dir-}" ] || rm -rf "$rollback_dir"
	rm -rf "$factory/release-before"
	exit "$status"
}

# put_link <target> <link>: has a link lead to its target. One that leads elsewhere is replaced by a
# rename, because a step of a Run may start at any moment and must not find it missing.
put_link() {
	if [ -L "$2" ] || [ -e "$2" ]; then
		if [ "$(readlink "$2")" = "$1" ]; then return 0; fi
		ln -sfn "$1" "$2.new"
		py -c 'import os, sys; os.replace(*sys.argv[1:])' "$2.new" "$2"
	else
		ln -s "$1" "$2"
	fi
}

# link_factory_extensions <pi folder> <name>...: links the Factory's own pi extensions into one pi
# folder and takes away every other link there to a file of project-manager/, so an extension that
# was renamed or dropped leaves none behind.
link_factory_extensions() {
	agent_dir=$1
	shift
	mkdir -p "$agent_dir/extensions"
	for extension in "$@"; do
		put_link "$factory/project-manager/$extension.ts" "$agent_dir/extensions/$extension.ts"
	done
	for link in "$agent_dir/extensions"/*.ts; do
		[ -L "$link" ] || continue
		case "$(readlink "$link")" in "$factory/project-manager/"*) ;; *) continue ;; esac
		extension=${link##*/}
		case " $* " in *" ${extension%.ts} "*) ;; *) rm -f "$link" ;; esac
	done
	# Copies an older install made of the same files.
	rm -f "$agent_dir/extensions/activity.ts"
}

# The extension files this Mac's ADDONS names for one pi folder ($1) and pi ($2: managers
# or runs), as a Mac's Chains may need a registration this public repo must not hold
# (fac-pbg). Each file the list names for that pi is linked into its extensions/, and a
# link there to a path outside the Factory that the list no longer names is removed,
# one note line for each link removed, so taking a line out of ADDONS undoes it at
# the next install. The links install makes
# itself point into the Factory, its own pi and pi's sample subagent included, and
# herdr's integration is a real file, so the removal leaves them alone. The list was
# validated at the start of install_factory, so every path named here is on this Mac.
link_addons_extensions() {
	agent_dir=$1
	mkdir -p "$agent_dir/extensions"
	listed=$(addons_py extensions --profile "$profile" --pi "$2")
	printf '%s\n' "$listed" | while IFS= read -r extension; do
		[ -n "$extension" ] || continue
		put_link "$extension" "$agent_dir/extensions/${extension##*/}"
	done
	for link in "$agent_dir/extensions"/*; do
		[ -L "$link" ] || continue
		target=$(readlink "$link")
		case "$target" in "$factory"/*) continue ;; esac
		case "
$listed
" in *"
$target
"*) continue ;; esac
		echo "note: removed $link because ADDONS does not name it" >&2
		rm -f "$link"
	done
}

# The Mac's own Factory skills, from the folder the Profile's PM_SKILLS_DIR names.
# Each skill there is linked into the Managers' pi folder alone, so a Manager loads
# it and nothing else does: no Run, no screen and no other Mac. A Mac's own skill of
# the same name as a Factory one wins, because that Mac's file is the one its Human
# edits. A Profile that names none, or a folder this Mac does not have, leaves the
# Managers as they are, so a one-Mac Profile loses nothing. A link into a skill the
# folder no longer holds is removed, so dropping one undoes it at the next install.
link_profile_skills() {
	[ -n "${PM_SKILLS_DIR-}" ] || return 0
	if [ ! -d "$PM_SKILLS_DIR" ]; then
		echo "note: the Profile's PM_SKILLS_DIR names $PM_SKILLS_DIR, which this Mac does not have, so no Manager loads a Mac's own skill" >&2
		return 0
	fi
	for skill in "$PM_SKILLS_DIR"/*; do
		[ -d "$skill" ] || continue
		ln -sfn "$skill" "$pm_dir/skills/${skill##*/}"
	done
	for link in "$pm_dir/skills"/*; do
		[ -L "$link" ] || continue
		target=$(readlink "$link")
		case "$target" in "$PM_SKILLS_DIR"/*) [ -e "$target" ] || rm -f "$link" ;; esac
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
	# The tree being replaced is kept whole beside it, a copy that on this disk costs almost no
	# space, so an install that fails can put it back (roll_back). Without it, a later apply would
	# run the failed release's installer while version.json still names the earlier version.
	if [ -n "$(ls -A "$release_dir" 2>/dev/null)" ]; then
		rm -rf "$factory/release-before"
		cp -cRp "$release_dir" "$factory/release-before" || cp -Rp "$release_dir" "$factory/release-before"
		release_saved=1
	fi
	rsync -a --delete --exclude .git --exclude .beads --exclude .archon --exclude node_modules --exclude .code-review-graph --exclude __pycache__ "$src/" "$release_dir/"
	src=$release_dir
}

# One field of the version record an earlier install left, or unknown when the record
# is missing or unusable (fac-y6zb.1). A reinstall from the installed tree itself carries
# no new version and no git folder, so it keeps what the earlier install left.
saved_field() {
	py -c 'import json,sys; print(json.load(open(sys.argv[1])).get(sys.argv[2],"unknown"))' "$factory/version.json" "$1" 2>/dev/null || echo unknown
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
# what to do. Written at the end of install_factory; the per-project setup loop after it can
# still fail, and roll_back puts this record back with the rest.
write_version() {
	py - "$factory/version.json" "$record_version" "$record_source" <<'EOF'
import json, sys
with open(sys.argv[1], "w") as handle:
    json.dump({"version": sys.argv[2], "source": sys.argv[3]}, handle, indent=2)
    handle.write("\n")
EOF
}

# The Factory's commands on the login shell's PATH (fac-y6zb.10). A blank Mac's
# terminal PATH holds only the standard folders, so typing pm, factory or gm
# answers "command not found" even though install linked them into ~/.local/bin.
# Where the Profile names the commands part and this shell's PATH, the PATH a fresh
# login starts from before ~/.zprofile runs, lacks ~/.local/bin, install appends one
# marked line to ~/.zprofile that puts it there, the way Homebrew's own next steps do
# for its bin folder, and never a second copy. Nothing is written when the part is
# off or the PATH already has the folder. The caller prints the closing lines.
ensure_commands_on_login_path() {
	part_on commands || return 0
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

# gm: the one pane over the Project Managers, beside pm on PATH under the same part
# (fac-mre8.14). gm is also GraphicsMagick's command, which many Macs have from Homebrew,
# and ~/.local/bin goes first on the PATH, so linking over another gm would hide the
# person's own. Install therefore links ~/.local/bin/gm only when no other gm is on the
# PATH and no file already sits at that link; otherwise it links nothing there and prints
# one line naming the other gm and giving the full path that starts the GM. A link an
# earlier install made for the GM is replaced as usual.
link_gm() {
	part_on commands || return 0
	gm_link=$HOME/.local/bin/gm
	gm_target=$factory/project-manager/gm
	mkdir -p "${gm_link%/*}"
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

# The login jobs as PARTS and DEMOS_SERVE ask for them: those asked for are written and loaded, the others
# taken away.
set_login_jobs() {
	publish_demos
	# The login jobs that start the herdr server and the board, refresh both pi
	# folders' model catalogs and run the watchdog every 2 minutes, only where the
	# Profile names the login-jobs part, so a neutral install writes no LaunchAgent
	# (fac-amz.5, fac-as77.104.1).
	if part_on login-jobs; then herdr_job; fi
	if part_on login-jobs; then board_job; fi
	# The hourly model catalog refresh is a login job too (fac-as77.52): Archon's
	# bundled pi never refreshes the Runs' catalog, so without this job a renamed
	# model breaks every Run while Managers keep working.
	if part_on login-jobs; then models_job; fi
	# The watchdog every 2 minutes is a login job too (fac-as77.104.1): without it a
	# Manager whose pi has exited sits stopped until the person looks, which is the
	# clog the watchdog Epic exists to end.
	if part_on login-jobs; then watchdog_job; fi
	# Archon's web page at login, only where the Profile names the archon-web part: a
	# Mac that does not name it gets no such job (fac-mre8.16).
	if part_on archon-web; then archon_web_job; fi
	# The hub page's server at login, only where the Profile names the hub part, with
	# its Tailscale forwarding where the Profile names Tailscale serving (fac-ook.2).
	if part_on hub; then publish_hub; fi
	# The assistant door, as the Profile's one setting says: opened where it is yes, and
	# taken away where its job file stands and the setting is no longer yes. A closed door
	# with no job file calls nothing at all — no Funnel, no kit, no server (fac-as77.181.6).
	if [ "${ASSISTANT_DOOR-}" = yes ]; then publish_door;
	elif [ -f "$HOME/Library/LaunchAgents/factory.assistant-door.plist" ]; then drop_door; fi
	drop_unasked_jobs
	switch_app_jobs
	# The GM's pane at login, on every Mac with no setting naming it: the GM runs whenever
	# the Mac is on, so unlike the jobs above this one is no part to tick (fac-as77.31.4).
	gm_job
	# The sweep of stale /tmp scratch at login and every six hours, on every Mac with no
	# setting naming it: a full disk breaks every Mac alike, so like the GM's job it is no
	# part to tick (fac-as77.76.1).
	tmp_sweep_job
	# Every Mac's projects have a develop branch, so like the GM's and the sweep's jobs the
	# daily promotion job is no add-on's to tick (fac-as77.92.6).
	daily_promotion_job
	# The look that starts the Runs that wait, on every Mac with no setting naming it: a start
	# that had to wait would never begin without it (fac-as77.172.1).
	run_look_job
	# And what keeps the Mac awake while a build or check runs, on every Mac with no setting too.
	keep_awake_job
}

install_factory() {
	trap install_exit EXIT
	capture_version
	ship_profile
	# What a failed install puts back before anything of the rename has moved: the Profile
	# as it stands. The Chains file is saved beside the seed below, where its path is read.
	# roll_back restores each (put_back).
	rollback_dir=$(mktemp -d)
	rename_saved=1
	if [ -f "$profile" ]; then cp "$profile" "$rollback_dir/"; fi
	# This Mac's own add-ons and parts: the first install carries the old lines into ADDONS
	# and PARTS and leaves them as comments, and every install refuses a bad ADDONS line or an
	# unknown name in PARTS here, before the release tree or anything else is changed.
	addons_py carry --profile "$profile" --person-dir "$HOME/.pi/agent"
	sync_release
	want_applied_capture=1
	# This install starts with no capture and no rewritten value of its own to pass at its
	# end, whatever the shell that started it handed down.
	unset applied_capture applied_CLAUDE applied_HUB_TAILSCALE_LOGIN applied_HUB_TAILSCALE_NAME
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
		applied_CLAUDE=yes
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
	# role's models (fac-as77.29.2). An existing file is the Mac's own, and install only
	# adds the roles that are new to it, as bin/archon-roles --seed-chains says. Adding --claude
	# to a Mac whose file names roles says how to put Claude in its model lists, while a
	# blank file gets no such sentence. The Human edits this copy per Mac, and the pi-chains
	# package reads <agent dir>/chains.json, which install links to it in both pi folders
	# (fac-qpv.1.1, fac-qpv.8.1).
	if [ -f "$CHAINS" ]; then
		if [ -n "$claude_new" ] && chains_has_roles "$CHAINS"; then
			echo "Your model lists already exist, so install added no Claude models to them; run $src/scripts/setup models --yes --edit to put Claude in them."
		fi
	else
		mkdir -p "$(dirname "$CHAINS")"; printf '{}\n' > "$CHAINS"
	fi
	if [ -f "$CHAINS" ]; then cp "$CHAINS" "$rollback_dir/"; chains_saved=1; fi
	# The switch to the new Epic agent name, done once, while this file still holds eo and
	# before the Profile, this file or any start uses the new name: the retired agent's
	# records are set aside, each such agent still running is ended and its pane closed
	# (factory_core.managers.retire_retired_epic_agent), and the model setting moves, eo
	# standing here telling an EM_MODEL line of the old role's from the renamed agent's own.
	# After this step every em row is the renamed agent's own, so nothing keeps a moment of
	# the rename. A second install finds no eo here and does neither.
	epic_agent_switch=
	if chains_holds_eo "$CHAINS"; then
		epic_agent_switch=1
		python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.managers import retire_retired_epic_agent; retire_retired_epic_agent()' "$src/bin"
	fi
	move_epic_agent_model "${epic_agent_switch:-0}"
	# Before the seed takes eo out of this file, each still-open eo agent keeps its models
	# in its pane's own Chains file, where pi-chains still finds chain/eo at its next
	# request until the agent restarts itself under em (factory_core.managers).
	python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.managers import preserve_epic_agent_chains; preserve_epic_agent_chains(sys.argv[2], sys.argv[3])' "$src/bin" "$CHAINS" "$pm_dir/chains"
	"$src/bin/archon-roles" --seed-chains "$CHAINS"
	# And again after the seed, so each such pane's file gains the roles the seed adds: the
	# first pass could only copy the file as it stood, which may lack a newer role the open
	# agent's model-roles block would otherwise refuse it for until it restarts.
	python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.managers import preserve_epic_agent_chains; preserve_epic_agent_chains(sys.argv[2], sys.argv[3])' "$src/bin" "$CHAINS" "$pm_dir/chains"
	touch "$config/projects"
	install_versions
	install_code_review_graph
	switch_off_usage_counts
	# The wrapper on PATH points Archon at the Profile's Archon home and Workflow library.
	# It is written into the Factory's own folder and, when the Profile names the commands
	# part (fac-amz.5), linked into ~/.local/bin, as pm is, so whatever stands at that
	# path is replaced: writing there would follow a link a Mac's earlier Factory left and
	# overwrite the file it points at (fac-lw9).
	mkdir -p "$factory/commands"
	if part_on commands; then mkdir -p "$HOME/.local/bin"; fi
	# Put in place whole, because a step of a Run may call it at any moment.
	cat > "$archon_wrapper.new" <<WRAPPER
#!/bin/sh
# Written by the Factory's scripts/install.sh: runs Archon with the Factory's Archon home
# and Workflow library, both from the Mac's Profile.
export ARCHON_HOME="\${ARCHON_HOME:-$ARCHON_HOME}"
export LIBRARY="\${LIBRARY:-$LIBRARY}"
export DEFAULT_AI_ASSISTANT="\${DEFAULT_AI_ASSISTANT:-pi}"
export ARCHON_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 PI_SKIP_VERSION_CHECK=1
# Starting or resuming a Run goes through the Factory's queue, which holds the rules for it
# (bin/run-slots, factory_core/starting.py), and so does the look the login job factory.run-look
# makes at it, which starts Runs in this same environment. Everything else is Archon's own.
case "\${1:-} \${2:-}" in
"workflow run" | "workflow resume" | "factory look")
	if [ -x "$factory/bin/run-slots" ]; then exec "$factory/bin/run-slots" -- "$ARCHON_HOME/bin/archon" "\$@"; fi
	;;
esac
exec "$ARCHON_HOME/bin/archon" "\$@"
WRAPPER
	chmod +x "$archon_wrapper.new"
	mv -f "$archon_wrapper.new" "$archon_wrapper"
	if part_on commands; then ln -sfn "$archon_wrapper" "$HOME/.local/bin/archon"; fi
	# Archon's small, medium and large tiers and its @aliases name the Mac's Chain roles, so
	# a Workflow names a role and never a model or a seat (fac-qpv.1.4).
	"$src/bin/archon-roles"
	# The packages Runs load are changed in a copy before the switch, so an install which fails
	# there leaves the earlier version, its Workflows and its set of the Runs' packages in use.
	# What changes packages later (the board job's npm install) and every other step after the
	# switch -- a login job, a project's setup -- rolls the whole switch back through the EXIT
	# trap (roll_back) when it fails, links, Workflows, settings and record together.
	#
	# The Project Managers' pi folder, the Factory's own beside the Run folder, so a Manager
	# loads only what its role needs and install writes nothing into the person's own pi
	# folder or shared skills folder (fac-0r6.1). project-manager/start names this folder as
	# PI_CODING_AGENT_DIR.
	mkdir -p "$pm_dir/extensions" "$pm_dir/agents" "$pm_dir/skills" "$pm_dir/chains"
	# The bridge a Chain's claude-bridge entries need, in this folder's own git folder, on a Mac
	# that chose Claude and has a Claude Code found; a plain install, and one whose Claude
	# Code is still missing after Anthropic's installer, ships no bridge there (fac-as77.19.1, fac-as77.19.3).
	if [ -n "$claude_code_path" ]; then install_bridge "$pm_dir" "$(addons_py source pi-claude-bridge)"; fi
	# The Gemini bridge in this folder's npm/ folder and its pinned settings in
	# antigravity-bridge/config.json, before the final package list is written below;
	# the list puts it back in (fac-as77.98).
	install_antigravity_bridge "$pm_dir" "$(addons_py source pi-antigravity-bridge)"
	# The shipped packages the one list in factory_core/addons.py marks for the Managers
	# (fac-qpv.8.1, fac-691), the bridges apart. The ding and soft delete stay the
	# person's own packages, added only where ADDONS names them for the Managers (fac-iaw.3).
	pi_packages_for "$pm_dir" managers shipped
	# Extra packages this Mac's Managers load, from ADDONS, working like the Runs' below:
	# each goes into this folder alone and never into the person's pi.
	pi_packages_for "$pm_dir" managers extra
	# Archon's own skill for Managers, from the pinned Archon with the Factory's gate
	# stamp, so a Manager's archon-cli always matches the installed Archon (fac-w58).
	install_manager_archon_skill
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
	# What the record-demo skill takes its pictures with: playwright-core driving the Human's own Chrome
	# (channel 'chrome'), so no browser is downloaded, and xterm.js, which draws a terminal program's
	# screen for terminal-shot in that same Chrome, with its Unicode add-on so emoji take two columns.
	if [ ! -d "$factory/demo/node_modules/playwright-core" ] || [ ! -d "$factory/demo/node_modules/@xterm/xterm" ] || [ ! -d "$factory/demo/node_modules/@xterm/addon-unicode11" ]; then
		npm install --silent --prefix "$factory/demo" playwright-core@1.63.0 @xterm/xterm@6.0.0 @xterm/addon-unicode11@0.9.0 >/dev/null
	fi
	# The Runs' packages, in a copy of the set in use, because Runs may be going
	# (bin/factory_core/run_packages.py). Descriptor 9 holds the lock a refresh takes too, until the
	# copy is in place, or what one of the two adds would be lost.
	mkdir -p "$pi_dir" "$factory/run-packages"
	exec 9>>"$factory/run-packages/lock"
	python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX)'
	lay_out_run_packages
	next=$(run_packages_py next)
	# The shipped packages the same list marks for the Runs, the bridge apart. pi install
	# records them in this folder's settings.json, and every session here loads them.
	pi_packages_for "$next" runs shipped
	# The bridge a Run's claude-bridge entries need, on the same Macs as the Managers' above. It is
	# put back into the folder's package list when that is written below.
	if [ -n "$claude_code_path" ]; then install_bridge "$next" "$(addons_py source pi-claude-bridge)"; fi
	# The Gemini bridge in this folder only where ADDONS adds runs to the shipped bridge
	# and this Mac has agy.
	gemini_bridge=$(addons_py source pi-antigravity-bridge)
	if agy_installed && addons_py packages --profile "$profile" --pi runs --only all --agy | grep -qxF "$gemini_bridge"; then
		install_antigravity_bridge "$next" "$gemini_bridge" "$pi_dir"
	fi
	# Extra pi packages this Mac's Runs load, which the core does not install: ADDONS lists
	# sources as pi install takes them, such as
	# git:github.com/bradley-mankoff/pi-soft-delete, and each goes into this folder alone
	# (fac-iaw.3). None named installs none. A Mac that drops a line from ADDONS stops
	# loading it at the next install, when the folder's list is written whole below.
	pi_packages_for "$next" runs extra
	# The settings are merged, not copied, because pi adds its own as it runs. The package list in them
	# includes the bridge only where this Mac chose Claude and has a Claude Code (fac-as77.19.1,
	# fac-as77.19.3).
	merge_json "$next/settings.json" "$src/pi-agent/settings.json"
	write_addon_packages "$next/settings.json" runs
	if [ -f "$pi_dir/claude-bridge.json" ]; then cp "$pi_dir/claude-bridge.json" "$next/"; fi
	write_claude_bridge_settings "$next" "$claude_code_path"

	# What a failure from here on puts back: the version in use now (its folder's name), the version
	# record, and the Runs' settings and bridge settings as they stand, saved whole beside
	# install's scratch. The switch is marked before either link moves, so a failure between the
	# two moves rolls both back; putting back a link that has not moved does no harm.
	if [ -d "$factory/versions/in-use" ]; then
		old_version_name=$(basename "$(cd "$factory/versions/in-use" && pwd -P)")
	fi
	for file in "$factory/version.json" "$pi_dir/settings.json" "$pi_dir/claude-bridge.json"; do
		if [ -f "$file" ]; then cp "$file" "$rollback_dir/"; fi
	done
	switched_version=1

	# From here on the new version is in use. First the programs, prompts, skills and Workflows, in a
	# folder of this version's own, and the paths used below led to it. The wrapper above answers when
	# these ask which Runs are going.
	version_folder=$(PATH="$factory/commands:$PATH" "$src/scripts/install-version")
	if [ -f "$next/claude-bridge.json" ]; then mv -f "$next/claude-bridge.json" "$pi_dir/claude-bridge.json"; fi
	run_packages_py use
	exec 9>&-
	# The core Workflows ship with the core (fac-qpv.6.2): they are copied from this version's
	# folder, whose programs they name, replacing the installed factory group whole. Every other
	# group in the library is the person's own and install never writes to it.
	"$version_folder/scripts/install-workflows" "$LIBRARY"
	# What every AI step of a Run loads of the Factory's own, beside those packages.
	link_factory_extensions "$pi_dir" record flow-check-heartbeat end-leftovers tool-less-ember
	# Extra pi extensions this Mac's Runs load, which the core cannot ship, such as one that
	# registers a person's own logins and names their accounts (fac-pbg). ADDONS lists
	# absolute paths to extension files, each linked into this folder's extensions/ alone.
	link_addons_extensions "$pi_dir" runs
	# The Chains link, so an AI node of a Run registers a model per role (fac-qpv.1.1).
	put_link "$CHAINS" "$pi_dir/chains.json"
	# The folders a Run trusts, written for the Mac install runs on: that Mac's Archon workspaces
	# folder, so a stranger's Runs trust their own folders. Project setup adds each project's repo.
	merge_json "$pi_dir/trust.json" "{\"$ARCHON_HOME/workspaces\": true}"
	# pm: the shorthand a session starts with, in the project folder it is in. The link
	# goes in only where the Profile names the commands part (fac-amz.5).
	if part_on commands; then ln -sfn "$factory/project-manager/pm" "$HOME/.local/bin/pm"; fi
	# em: the Epic Manager for one Epic, beside pm under the same part (fac-as77.1.3).
	if part_on commands; then ln -sfn "$factory/project-manager/em" "$HOME/.local/bin/em"; fi
	# gm: the one pane over the Project Managers, beside pm on PATH under the same part,
	# linked only where no other gm already answers to that name (link_gm, fac-mre8.14).
	link_gm
	# factory: the one command every screen, person and Manager asks the Factory through.
	if part_on commands; then
		ln -sfn "$factory/bin/factory" "$HOME/.local/bin/factory"
		# A command this release renamed or dropped has left a link into it that now leads nowhere.
		for link in "$HOME/.local/bin"/*; do
			if [ -L "$link" ] && [ ! -e "$link" ]; then
				case "$(readlink "$link")" in "$factory"/*) rm -f "$link" ;; esac
			fi
		done
	fi
	# The login shell's PATH, so a new terminal finds the commands above (fac-y6zb.10).
	ensure_commands_on_login_path
	# The Chains link, so a Manager starts on its Chain (fac-qpv.1.4): pi-chains reads
	# <agent dir>/chains.json, with PI_CHAINS_FILE naming the pane's own file when one
	# exists. A real chains.json is kept as it is, so the next install never silently wipes
	# it; a missing file or a link is pointed at the Profile's Chains (fac-tue.1). Real
	# files under chains/ are each pane's own routing, created only when a scoped /chains
	# edit is saved (fac-as77.139.2), and are never linked or removed.
	if [ ! -e "$pm_dir/chains.json" ] || [ -L "$pm_dir/chains.json" ]; then
		ln -sfn "$CHAINS" "$pm_dir/chains.json"
	fi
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
		ln -sfn "$factory/skills/${skill##*/}" "$pm_dir/skills/${skill##*/}"
	done
	link_profile_skills
	# The extensions that make a Manager a Manager, linked from the installed project-manager/, so
	# each file's own header says what it is for and this folder holds no copy. who.ts and
	# missing-roles-query.ts are shared by them and are no extension themselves.
	link_factory_extensions "$pm_dir" status-check blocked-mark notices factory-manager record scout-lookups out-of-work model-roles ask-reminder tool-less-ember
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
	# the Factory's own pi, not copied, so it moves with pi's pinned version; the agents folder
	# is the one that extension reads.
	ln -sfn "$pi_root/node_modules/@earendil-works/pi-coding-agent/examples/extensions/subagent" "$pm_dir/extensions/subagent"
	rsync -a --delete "$src/pi-agent/agents/" "$pm_dir/agents/"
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
	# first so the two folders cannot drift, then the Manager's own file. Neither holds a
	# package list: write_addon_packages below writes the Managers' list whole, which
	# is what lets a source ADDONS drops stop loading at the next install, as a Run's does.
	merge_json "$pm_dir/settings.json" "$src/pi-agent/settings.json"
	merge_json "$pm_dir/settings.json" "$factory/project-manager/agent-settings.json"
	# Extra extension files this Mac's Managers load, from ADDONS: each is linked into
	# this folder's extensions/ alone, so a Manager loads an extension file no package
	# carries (fac-0r6.1).
	link_addons_extensions "$pm_dir" managers
	# The package list the Managers load, bridges included only where this Mac has their
	# programs (fac-as77.19.1, fac-as77.19.3): written after every install above, so pi's
	# own record of them cannot stand beside it.
	write_addon_packages "$pm_dir/settings.json" managers
	# The bridge's settings, read from PI_CODING_AGENT_DIR, so a Manager's claude-bridge
	# models start without a notice, on a Mac that chose Claude and has Claude Code; with
	# none found, a settings file an earlier install left naming a missing claude loses
	# that path instead.
	write_claude_bridge_settings "$pm_dir" "$claude_code_path"
	# The folders a Manager trusts, so pi does not stop at a trust prompt: the Archon
	# workspaces folder of the Mac install runs on, written from that Mac's Archon home
	# rather than shipped as one person's path, so a stranger's Managers trust their own
	# folders, and the Factory's epics folder, where em puts every Epic Manager's
	# worktree, so an Epic Manager's pi starts working instead of stopping at the trust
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
	# Retired skills: review happens in Runs, whose review prompts stay under prompts/
	# (fac-0r6.3), and Managers read Archon's own archon-cli from their pi folder, so the
	# shared folder's code-review, manage-run and archon skills are retired (fac-w58).
	# Where the Profile names the commands part, remove the link an earlier install left
	# in the shared skills folder when it points at the Factory's copy; a person's own
	# copy, link or real skill folder is left alone, as for every skill the Factory does
	# not ship. The shared manage-run and archon folders the person keeps are removed by
	# hand once the installed archon-cli loads. The other Factory skills are no longer
	# linked here (fac-0r6.1): a Manager reads them from the Manager pi folder's skills/.
	if part_on commands; then
		for retired in code-review manage-run archon; do
			link=$HOME/.agents/skills/$retired
			if [ -L "$link" ]; then
				case "$(readlink "$link")" in "$factory"/*) rm -f "$link" ;; esac
			fi
		done
	fi
	# The subagent extension reads agent definitions from <pi folder>/agents; a Run loads
	# no subagent extension, and the Manager's copy and the Scout are set up above.
	rsync -a --delete "$src/pi-agent/agents/" "$pi_dir/agents/"
	# What earlier releases kept here and nothing reads now.
	rm -f "$pi_dir/triage-tools.ts" "$factory/map.html" "$factory/demo/trim-idle"
	# This folder borrows the person's login too. On a computer with no personal pi, log in
	# once with PI_CODING_AGENT_DIR set to this folder instead (the Human, 2026-10-21); the
	# Manager folder's notice above already says it for a Mac with neither.
	link_login "$pi_dir" || true

	# The demos a Run makes for a Human gate, in a folder the Factory owns
	# (fac-3mz.7). Every project's .archon/.env names it as FACTORY_DEMOS.
	mkdir -p "$factory/demos"
	set_login_jobs
	# Which version this Mac runs and where it was installed from, so a problem report
	# can name it. Written here, at the end of install_factory; project setup runs after it, and
	# a failure there rolls this record back too (fac-y6zb.1).
	write_version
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

# The Tailscale program install publishes with, left in $tailscale_bin: the one the
# person's shell finds on PATH first, then the Mac app's own binary, because the CLI
# ships inside the app and is often not on PATH. A test names its stand-in by absolute
# path with FACTORY_TAILSCALE, the way it names launchctl with FACTORY_LAUNCHCTL, and
# when that program is not there install looks for no other, so a stand-in Mac with no
# Tailscale truly has none while this Mac has one in its app (fac-as77.180.3).
find_tailscale_bin() {
	if [ -n "${FACTORY_TAILSCALE-}" ]; then
		tailscale_bin=$FACTORY_TAILSCALE
	else
		tailscale_bin=$(command -v tailscale 2>/dev/null) || tailscale_bin=/Applications/Tailscale.app/Contents/MacOS/Tailscale
	fi
	[ -x "$tailscale_bin" ]
}

# Forwards one path of this Mac's Tailscale address to a loopback server, so only the
# tailnet reaches it: $1 is the path ("/demos" or "/hub/"), $2 the server's port, and $3
# what is published, named in the messages below ("the demos", "the hub page").
# Setting the same path again changes nothing, so a second install is safe.
serve_on_tailnet() {
	find_tailscale_bin || {
		echo "skipped publishing $3: no tailscale command found; the last place looked was $tailscale_bin" >&2
		return 0
	}
	"$tailscale_bin" serve --bg --set-path "$1" "http://127.0.0.1:$2" >/dev/null ||
		echo "note: tailscale could not publish $3; run: tailscale serve --bg --set-path $1 http://127.0.0.1:$2" >&2
}

# Publishes the Factory's demo folder on this Mac's own tailnet when the Profile asks, so
# a gate's demo link, <DEMOS_URL>/<run id>.html or .mp4, opens wherever the Human taps it
# (fac-3mz.7). DEMOS_SERVE=tailscale starts a login job that serves the folder on the
# loopback address at the pinned port, and forwards the /demos path of the Mac's Tailscale
# address to it with tailscale serve, which only the tailnet can reach; without that key
# install publishes nothing. The Mac App Store and standalone editions of Tailscale cannot
# serve a folder from disk ("Path serving is not supported on macOS due to sandbox
# restrictions"), but both forward a path to a local server, which is how this Mac already
# serves its other services (fac-3mz.10).
publish_demos() {
	demos_served || return 0
	demos_job
	serve_on_tailnet /demos "$demos_port" "the demos"
}

# Whether this Mac serves the demos. The demo job is a login job too, so it needs the
# login-jobs part as well as the serve key (fac-amz.5).
demos_served() {
	[ "${DEMOS_SERVE-}" = tailscale ] && part_on login-jobs
}

# The local web server for the demo folder, as its own launchd job started at login.
# Tailscale on this Mac forwards /demos to it (publish_demos), so a gate's demo opens from
# any screen without the demo leaving the tailnet. bin/demos-serve binds the loopback
# address and answers Range requests, which Safari on iPhone needs for a video (fac-3mz.10).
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

# Whether this install may change login jobs, and through which launchctl, left in $launchctl.
# macOS keeps login jobs for the account, not for the folder HOME names, so an install into
# any other home writes and loads none: a test's install once replaced this Mac's real jobs
# (fac-as77.176.1). A test names its stand-in by absolute path with
# FACTORY_LAUNCHCTL, and when that program is gone install fails and looks for no other.
may_change_login_jobs() {
	launchctl=${FACTORY_LAUNCHCTL:-launchctl}
	if [ -n "${FACTORY_LAUNCHCTL-}" ]; then
		[ -x "$launchctl" ] || { echo "error: FACTORY_LAUNCHCTL names no program at $launchctl" >&2; exit 1; }
		return 0
	fi
	# ~name asks the account database, where a bare ~ would only repeat HOME.
	account_home=$(eval "printf '%s' ~$(id -un)")
	[ "$HOME" -ef "$account_home" ] && return 0
	# Every login job asks, and the person is told once.
	[ -n "${login_jobs_left_out-}" ] ||
		echo "left out the login jobs: $HOME is not this account's own home folder, and macOS keeps one set of login jobs for the account" >&2
	login_jobs_left_out=1
	return 1
}

# The file launchd loaded the job labelled $1 from, or a failure when it has no such job.
# launchd keeps one list of jobs for the account, whatever home an install writes to, so
# only this path tells this home's job from another's. The job's own lines start with one
# tab, and those of its parts with more.
job_loaded_from() {
	job_state=$("$launchctl" print "gui/$(id -u)/$1" 2>/dev/null) || return 1
	printf '%s\n' "$job_state" | sed -n "s/^$(printf '\t')path = //p"
}

# Whether $2, a file job_loaded_from named, is this home's own file for the job labelled $1.
# The folders are compared too, because a link can give one folder two spellings.
own_job_file() {
	[ "$2" = "$HOME/Library/LaunchAgents/$1.plist" ] && return 0
	[ "${2##*/}" = "$1.plist" ] && [ "${2%/*}" -ef "$HOME/Library/LaunchAgents" ]
}

# Stops one job and waits for it to go: bootout returns before the job is gone, and
# bootstrapping too early fails with 5.
stop_job() {
	"$launchctl" bootout "gui/$(id -u)/$1" 2>/dev/null || true
	for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
		"$launchctl" print "gui/$(id -u)/$1" >/dev/null 2>&1 || break
		sleep 0.1
	done
}

# Takes away the login jobs no setting asks for any more (fac-as77.30.6): those this home
# loaded are stopped, and their files go. A job another home loaded runs on, because an
# install into a second home once stopped this Mac's real ones (fac-as77.176). A loaded
# factory.herdr runs on too, for the reason login_job gives. factory.gm, factory.tmp-sweep,
# factory.run-look, factory.keep-awake and factory.daily-promotion belong to no part, so they are
# never named here.
drop_unasked_jobs() {
	may_change_login_jobs || return 0
	unasked=
	part_on login-jobs || unasked="factory.herdr factory.bdui factory.models factory.watchdog"
	demos_served || unasked="$unasked factory.demos"
	part_on archon-web || unasked="$unasked factory.archon-web"
	part_on hub || unasked="$unasked factory.hub"
	dropped=
	for label in $unasked; do
		plist=$HOME/Library/LaunchAgents/$label.plist
		loaded=
		if from=$(job_loaded_from "$label"); then loaded=1; fi
		if [ -n "$loaded" ] && [ "$label" != factory.herdr ] && own_job_file "$label" "$from"; then
			stop_job "$label"
		elif [ ! -f "$plist" ]; then
			continue
		fi
		rm -f "$plist"
		if [ -n "$loaded" ] && [ "$label" = factory.herdr ]; then
			echo "note: factory.herdr no longer starts at login, but herdr is running, so it was left running; the change counts from the next login" >&2
		else
			dropped="$dropped $label"
		fi
	done
	[ -z "$dropped" ] || echo "removed the login jobs no setting asks for any more:$dropped"
}

# Turns the login jobs of the usage and memory apps on or off in launchd, as PARTS says
# (fac-as77.30.4). The app and its job file belong to a repo of its own and are never written.
# Enabling and disabling act on a job's name for the whole account, whatever home this
# install runs in, so a job is touched only where its file is in this home and launchd has not
# loaded one of that name from elsewhere. A failure is a note: no part of the Factory needs
# either app.
switch_app_jobs() {
	may_change_login_jobs || return 0
	app_switches=$(addons_py apps)
	for app in $app_switches; do
		app_switch=${app%%=*}
		label=${app#*=}
		plist=$HOME/Library/LaunchAgents/$label.plist
		if [ ! -f "$plist" ]; then
			if part_on "$app_switch"; then
				echo "note: PARTS names $app_switch, but this Mac has no login job $label, so the switch did nothing" >&2
			fi
			continue
		fi
		loaded=
		if from=$(job_loaded_from "$label"); then
			own_job_file "$label" "$from" || {
				echo "note: a $label job is already loaded from $from, so $app_switch left it as it is" >&2
				continue
			}
			loaded=1
		fi
		if part_on "$app_switch"; then
			# Enabled first: launchd refuses to load a disabled job.
			if ! "$launchctl" enable "gui/$(id -u)/$label" ||
				{ [ -z "$loaded" ] && ! "$launchctl" bootstrap "gui/$(id -u)" "$plist"; }; then
				echo "note: could not turn $label on" >&2
			fi
		elif ! "$launchctl" disable "gui/$(id -u)/$label"; then
			echo "note: could not turn $label off" >&2
		elif [ -n "$loaded" ]; then
			stop_job "$label"
			echo "stopped $label, which no longer opens at login; to have it back, add $app_switch to PARTS and install again"
		fi
	done
}

# One launchd job at login, $1 the job's label and $2 the plist body. The file is written
# only when its text changes and the job loaded only when this Mac has not loaded it, so a
# second install changes nothing and leaves a running job alone rather than starting it
# again. factory.herdr is the exception, for any change to that job: booting it out would
# close every pane, the one this install runs in included, so where it is loaded install
# writes the new file, leaves the job alone, and says the change counts from the next
# login or herdr restart (fac-as77.139.16). A herdr job that is not loaded is loaded as
# any other job is. A job of the same name that launchd loaded from another home's folder
# is never replaced: this home's file is written, and install says where the other is from.
login_job() {
	may_change_login_jobs || return 0
	domain=gui/${user_id:=$(id -u)}
	plist=$HOME/Library/LaunchAgents/$1.plist
	new=$2
	# A blank Mac has no LaunchAgents folder, so the first write would fail with
	# "No such file or directory" and stop the guided setup's second install (fac-y6zb.10).
	mkdir -p "${plist%/*}"
	changed=
	if [ ! -f "$plist" ] || [ "$(cat "$plist")" != "$new" ]; then
		printf '%s\n' "$new" > "$plist"
		changed=1
	fi
	if from=$(job_loaded_from "$1") && ! own_job_file "$1" "$from"; then
		echo "note: a $1 job is already loaded from $from, so it was left as it is; this install's own counts from the next login" >&2
		return 0
	fi
	if [ -n "$changed" ]; then
		if [ "$1" = "factory.herdr" ] && "$launchctl" print "$domain/$1" >/dev/null 2>&1; then
			echo "note: the factory.herdr job changed, but herdr is running, so it was left running; the change counts from the next login or herdr restart" >&2
			return 0
		fi
		stop_job "$1"
	fi
	"$launchctl" print "$domain/$1" >/dev/null 2>&1 || "$launchctl" bootstrap "$domain" "$plist"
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
# person's own, ahead of the standard ones. The plist also names ProcessType Interactive,
# so herdr and the panes in it run ahead of builds started under the utility clamp
# (fac-as77.139.16). Installing never restarts herdr: login_job writes a changed file but
# leaves a loaded factory.herdr job alone, saying the change counts from the next login or
# herdr restart, so a new PATH or ProcessType arrives only then, while a later install that
# writes the same text changes nothing. A shell that cannot find herdr would otherwise
# write a job with no program, and loading that job stops the running server (fac-i5vd).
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
	<key>ProcessType</key><string>Interactive</string>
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
# only at boot, which a Mac may not reach for weeks, so on 2026-12-18 one Mac's disk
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

# The 09:00 job that runs bin/daily-promotion, which says what it does (fac-as77.92.6). It
# carries no RunAtLoad key, which would run it at every login: launchd runs a calendar job
# a sleeping Mac missed when it wakes.
daily_promotion_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.daily-promotion</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/daily-promotion</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>StartCalendarInterval</key>
	<dict>
		<key>Hour</key><integer>9</integer>
		<key>Minute</key><integer>0</integer>
	</dict>
</dict>
</plist>
PLIST
)
	login_job factory.daily-promotion "$new"
}

# The look at the Runs that wait (bin/run-slots), at load and every run_look_interval seconds, through
# the archon wrapper, which gives the Runs it starts Archon's home. Its PATH has the folders the
# look finds bd in; a Run gets the PATH of the pane that asked for it. ProcessType Interactive keeps
# launchd from slowing the job and every Run started in it: the look sets their priority itself.
# AbandonProcessGroup keeps launchd from ending what the look left running when it ends.
run_look_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.run-look</string>
	<key>ProgramArguments</key>
	<array><string>$archon_wrapper</string><string>factory</string><string>look</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>ProcessType</key><string>Interactive</string>
	<key>RunAtLoad</key><true/>
	<key>StartInterval</key><integer>$run_look_interval</integer>
	<key>AbandonProcessGroup</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.run-look "$new"
}

# bin/keep-awake, which says what it does, at load and every keep_awake_interval seconds.
# AbandonProcessGroup keeps launchd from ending the caffeinate a look leaves holding the Mac.
# ProcessType Interactive is there for a Run a look resumes, as in the run_look_job above.
keep_awake_job() {
	new=$(cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>factory.keep-awake</string>
	<key>ProgramArguments</key>
	<array><string>$factory/bin/keep-awake</string></array>
	<key>EnvironmentVariables</key>
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string></dict>
	<key>ProcessType</key><string>Interactive</string>
	<key>RunAtLoad</key><true/>
	<key>StartInterval</key><integer>$keep_awake_interval</integer>
	<key>AbandonProcessGroup</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.keep-awake "$new"
}

# Archon's web page, the page `archon serve` gives, as its own launchd job started at
# login (fac-mre8.16). A Bead's link to a Run opens that page, so the page has to be
# running after a reboot on a newcomer's Mac: the job runs the Factory's archon wrapper,
# so Archon uses the Profile's Archon home, with `serve` at the pinned web port above.
# HOST pins Archon to this Mac alone beside PATH: with no HOST Archon listens on every
# address and takes visitors from any device on the same network, with no sign-in asked.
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
	<dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:$standard_path</string><key>HOST</key><string>127.0.0.1</string></dict>
	<key>RunAtLoad</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.archon-web "$new"
}

# The hub page on this Mac's own tailnet, where the Profile asks for both the hub part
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
	find_tailscale_bin || return 0
	identity=$(
		"$tailscale_bin" status --json 2>/dev/null |
			py -c 'import json, sys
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
	py - "$profile" "$login" "$name" <<'EOF'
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
	applied_HUB_TAILSCALE_LOGIN="$login"
	applied_HUB_TAILSCALE_NAME="$name"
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
# second install leaves it running, and the server itself starts again when the files it runs on
# have changed (factory_core/page/server.py). One that dies is brought back. The job's PATH carries the Factory's commands
# folder first, ahead of ~/.local/bin: bin/hub-serve runs `factory asks` for the open
# Human gates, and that command calls a bare `archon`, which is the wrapper install keeps
# in that folder. Without the commands part no ~/.local/bin/archon link exists, so with
# only the usual folders the page would lose its open Human gates (fac-ook.2).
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
	<key>KeepAlive</key><true/>
</dict>
</plist>
PLIST
)
	login_job factory.hub "$new"
}

# The assistant door's control module, as the settings module above: one Python bootstrap
# from the tree this install runs in, so install and `factory settings` open and close the
# door through the same code (fac-as77.181.6). Its refusals print the exact step that is
# missing, and install carries on rather than failing the install; a refused opening
# leaves a door that was already open as it was.
door_py() {
	python3 -I -S -c 'import sys; sys.path.insert(0, sys.argv[1]); from factory_core.door.control import main; main(sys.argv[2:])' "$src/bin" "$@"
}

# Opens the assistant door where the Profile says yes: the kit fetched, the login job
# written and loaded, and port 8443 — never 443 — published with Tailscale Funnel, all
# in control.py. Where what only the person can do is missing it opens nothing and
# prints that step; the opening prints how the door stands, install adds no claim of
# its own, and install goes on either way.
publish_door() {
	door_py open || true
}

# Takes the assistant door away where its job file stands and the Profile no longer
# says yes: the job stopped and its file removed, and port 8443 taken off the internet.
drop_door() {
	door_py close || echo "note: the assistant door could not be fully closed; the step above says what is left" >&2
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

# The watchdog's login job: bin/watchdog at load and every watchdog_interval seconds. Its PATH has the
# Factory's commands folder first, so it finds the Archon wrapper install keeps there.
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
	py - "$ARCHON_HOME/config.yaml" <<'EOF'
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
	py - "$ARCHON_HOME/config.yaml" <<'EOF'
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
	py - "$ARCHON_HOME/update-check.json" "$archon_version" <<'EOF'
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
		installed_version=$(py -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version",""))' "$src_pkg" 2>/dev/null || true)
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
	py -c '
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
	py - <<'EOF'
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

# Whether the Archon on this Mac is the version this install brings.
archon_is_pinned() {
	"$ARCHON_HOME/bin/archon" --version 2>/dev/null | grep -q "v$archon_version\$"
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
	if ! archon_is_pinned; then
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
	trap install_exit EXIT
	rm -f "$factory/commands/pi"
	printf '#!/bin/sh\nexec %s %s "$@"\n' "$(quoted_path "$pi_node")" "$(quoted_path "$pi_cmd")" >"$factory/commands/pi"
	chmod +x "$factory/commands/pi"
}

# Merges the keys of JSON file $2 into JSON file $1, creating $1 if missing. The merge
# itself is bin/merge-json's, the one implementation a Manager's start trusts its
# checkout through too (fac-uf8d.3), so install and the launcher cannot drift apart.
merge_json() {
	py "$src/bin/merge-json" "$1" "$2"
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
	py - "$repo" "$(basename "$repo")" <<'EOF'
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
	# Demos are the Factory's, so one FACTORY_DEMOS serves every project (fac-3mz.7).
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
	py - "$repo/.archon/.env" "$pi_dir" "$pane" "$demos" "${2-}" "$git_name" "$git_email" <<'EOF'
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

# What the upkeep turn asks before it installs (bin/factory_core/upkeep.py): why this install has to
# wait until no Run is going or paused, in words that end a sentence, or nothing. The number of the
# version in use is read from its own copy of this file; a version without one gives none, so it counts
# as another.
if [ "${1-}" = --beside-runs ]; then
	read_profile
	if ! archon_is_pinned; then
		echo "it brings Archon $archon_version, which every Run runs on"
	elif [ "$(sed -n 's/^shared_records=//p' "$factory/scripts/install.sh" 2>/dev/null)" != "$shared_records" ]; then
		echo "the version in use cannot share the Factory's records with it"
	fi
	exit 0
fi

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
	# The capture this install kept in its own hands since it read the Profile, noted last
	# (note_applied_capture, above). Only this full install notes it — the --versions step,
	# one project's setup and the --beside-runs asking apply none of the settings, and none
	# of them captures one either.
	if [ -n "${applied_capture-}" ]; then
		note_applied_capture
	fi
	# Last of all: Managers restart themselves, once quiet, when what they run on has changed
	# (factory_core/managers.py). An install that changed none of it moves no stamp.
	"$factory/bin/factory" managers --stamp || true
else
	setup_project "$@"
fi
