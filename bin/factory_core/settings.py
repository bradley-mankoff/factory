"""The Factory's one list of settings: every key of a Mac's Profile, with what it does.

Its terminal face is `factory settings` and `factory floor`; every other Factory program that reads a Profile value reads it
through this module too, the status page server in its one Profile-reading function
included (fac-as77.145.1, fac-as77.145.2), so no program acts on a wrong value another
program ignored. The
Profile (`~/.config/factory/profile`) is a shell file: a value in use is what a shell
sourcing it would leave — the last line for a key wins, and a value may refer to the
home folder or another line — and a missing key gives the entry's default, and an empty
one gives it too, except where the entry has a default and allows none, where an empty
line reads as the word none.
Writing changes only that key's assignment — every physical line of it, with an
`export` prefix and a trailing comment kept — (or adds one, or removes it when the new
value is the default), leaves every other line and comment byte for byte, is atomic,
and holds a lock so two changes at once do not lose each other. The rewritten file is
sourced and checked against the intended values before it replaces the Profile, which
is written through a symlink to the file it points at. A written value is single-quoted
whenever it needs it, so no character in it can run as a command when the file is
sourced; a value with a line break or bytes that are not UTF-8 is refused, except
ADDONS, whose value is one add-on on each line (factory_core/addons.py reads its lines).
Install's one-time move of old lines into ADDONS and PARTS is written here too
(`replace_old_keys`), so factory_core/addons.py never writes the Profile itself.

Two settings a project chooses for itself (SPEC_REVIEW and LANDING, under their project
keys) are also read and written here in the project's one settings file, `.archon/.env`
in its main checkout: a reading takes the project's own allowed value where it names one,
else this Mac's present value, and a writing changes only that key's assignment there,
leaving every other line as it was, or removes every assignment for the key when the project's own value
is taken away. What a project last had — its own allowed value, or none — is noted in the
same record as the Profile's last good values, by main checkout and setting, so a mistyped
project value or a project file that cannot be read keeps the noted choice: its own value,
or this Mac's present value where it had none, or the setting's default where nothing was
ever noted, each with a warning naming the project. A missing file, a missing key and an
empty value are no mistake: the project has no choice of its own and follows this Mac. The
settings list names, under each of those two, every listed project whose
own value differs from this Mac's, as data beside the setting for the status page's Settings
page to show, and each mistyped project's warning stands apart beside the setting with them.
A value typed by hand reads as a saved value would stand: a yes-or-no value in any
case reads in lowercase, and a folder or file value whose leading `~` a quoted
value kept from the shell reads with the home folder filled in. Reading changes
no text in the Profile for either.

A shell program asks `shell_values` for every key it needs in one call, and for a
project choice it names that key as one resolved here: it hands back assignments a
shell can take in safely, each value quoted wherever it needs it so nothing it holds
can run as a command, beside each warning said once. No other program reads the
Profile itself; the installer and the guided setup ask this module too, from the
tree each runs in (fac-as77.145.11). One setting acts beyond its line: changing
ASSISTANT_DOOR through `change_value`/`change_default` opens or closes the
assistant door through factory_core/door/control.py in the same change, so the
terminal command and the status page's Settings screen — the two faces that
change settings — cannot disagree about the door (fac-as77.181.6).

A setting whose change counts only after Apply is marked saved, not applied yet while
the value in use differs from the one the last successful install ran with, both in
the form a saved value is kept in, so a hand edit is marked too and any successful
install clears it. A successful install notes those values under `applied` in the
same record (`record_applied`, asked for by the installer through this module's
shell face at its successful end); until an install has noted them, nothing is marked,
so values an earlier install put in place before this noting existed do not all stand
marked at once. The installer captures the values for those settings in the very
reading it reads the Profile for, keeps that capture in its own hands — never in this
record — and at its successful end hands it back whole to be noted, with the values it
rewrites itself (Whether Claude is used, and the status page's login and name) put in
their place, never the Profile as it stands at its end. Two installs running at once
therefore cannot mix their captures, a change saved while an installer runs keeps its
mark, and a failed install notes nothing.

Reading keeps the last good value of every setting. This module notes each allowed
value as it is read or saved — this Mac's from the Profile, and each project's own value
or the lack of one from its settings file — in its own record at
`~/.local/share/factory/settings-last-good.json`, never edited by hand. A value in
the file that is not allowed leaves the record alone: the noted value is used, or
the entry's default when none was noted, and the reading carries a warning naming
what the file holds, what is allowed and the value in use. One trailing carriage
return is dropped before a value is checked, so a Profile with Windows line endings
reads as it was meant and warns about nothing. A missing key and an empty one
are no mistake and give no warning. A hand-typed none, in any case,
where none is allowed and no choice bears that name, is no value either: it reads
as empty, never as the word none a program could take for an address or a name;
where none means no it reads as no, and where none is itself a choice it stands.
A Profile the shell cannot read at
all — it does not parse under `sh -n`, it is not UTF-8 text, or sourcing it ends
before every value can be taken — counts as wrong for every setting: each reading
gives the setting's last good value, or its default, with a warning naming the
file and the trouble (the shell's own error where it has one). A reading for one
setting warns for that setting, as the list does beside it; `shell_values` and
the status page's main page say the one trouble in one sentence covering every
setting instead, beside any project's own warning, both through
`collapsed_warnings` on the one reading each already made. No reading ever
changes the Profile's text because a value is wrong. Changing a setting is
stricter: the Profile is parsed with the same shell that sources it before a
change, the rewritten text is parsed the same way before it is written, and a
Profile the shell cannot parse is refused in one plain sentence naming the file
and the shell's own error, and is left unchanged. A change goes further and touches only a Profile the command fully
understands: matched whole from the top as blank lines, comment lines and plain
assignments, one pattern per kind. A Profile holding anything else — a backtick or
command-substitution value, a dollar-quoted value, a here-document, a statement of
any kind — is still listed and read, because a shell reads its values, but a change
to it is refused in one plain sentence naming the first line at fault and saying to
change the setting in the file by hand. A change is checked by comparing every byte
outside the changed assignment's span, not by comparing expanded values: another
line may refer to the setting being changed, so its value moving with the change is
what the file says, and the change reports each such setting with its old and new
value instead of refusing. A leading `~/` typed for a folder or file setting, or for
a word of a list of paths, is saved as the full home path it names, and a quoted
`~/` typed by hand for a folder or file setting reads back with that home folder
filled in.
"""

import contextlib
import errno
import fcntl
import json
import os
import re
import subprocess
import sys
import textwrap

from factory_core import addons as addons_module
from factory_core.place import file_value_with_trouble, value_in_text
from factory_core.reads import git_at


class Refused(Exception):
    """A setting read or change this module refused, in plain words for the caller to print."""


class DoorRefused(Refused):
    """A refusal from the assistant door action, already accounting for the door and the setting.

    Callers add no "so nothing was changed" to these: a refused opening says
    the setting was not changed, a refused closing says it is recorded no,
    and a write that failed after the door moved says so beside the door.
    Refusals from before the door moves (a value not allowed, a Profile that
    cannot be rewritten) stay plain Refused, where nothing was changed is true.
    """


def _entry(key, name, description, kind, default, group, effect, **extra):
    entry = {
        "key": key,
        "name": name,
        "description": description,
        "kind": kind,
        "default": default,
        "group": group,
        "effect": effect,
        "choices": None,
        "minimum": None,
        "maximum": None,
        "allows_none": False,
        "none_means": None,
        "confirmation": None,
        "project_key": None,
    }
    entry.update(extra)
    return entry


# One entry for every key the shipped Profile (config/profile) documents, commented
# examples included, in the order that file documents them. A project chooses for
# itself only SPEC_REVIEW (its .archon/.env key of the same name) and LANDING (the
# project's FACTORY_LANDING), which a landing reads from that file when it starts.
SETTINGS = [
    _entry(
        "GIT_NAME", "Name commits carry",
        "The name a Run commits as. install writes it into each project's .archon/.env and git config, so a project's commits carry this name whatever this Mac's own git settings say.",
        "text", "", "Identity", "after Apply",
        allows_none=True,
        none_means="a project's git stays as this Mac has it",
        confirmation="Commits carry this name wherever they land, public repos included.",
    ),
    _entry(
        "GIT_EMAIL", "Email commits carry",
        "The email a Run commits as, written by install into each project's .archon/.env and git config. A public repo must use GitHub's private address, never a work email.",
        "address", "", "Identity", "after Apply",
        allows_none=True,
        none_means="a project's git stays as this Mac has it",
        confirmation="Commits carry this email wherever they land, public repos included.",
    ),
    _entry(
        "PM_MODEL", "Chain a Project Manager starts on",
        "The model a Project Manager starts on. It names the role's Chain in the Chains file, and the Chain entry sets the ordered models and thinking level behind it.",
        "text", "chain/pm", "Models", "when a Manager next starts",
    ),
    _entry(
        "EM_MODEL", "Chain an Epic Manager starts on",
        "The model an Epic Manager starts on, naming the role's Chain in the Chains file the same way PM_MODEL does.",
        "text", "chain/em", "Models", "when a Manager next starts",
    ),
    _entry(
        "EO_MODEL", "Chain an Epic Owner starts on",
        "The model an Epic Owner starts on, naming the role's own Chain in the Chains file the same way PM_MODEL does.",
        "text", "chain/eo", "Models", "when a Manager next starts",
    ),
    _entry(
        "GM_MODEL", "Chain the GM starts on",
        "The model the GM starts on, naming the role's Chain in the Chains file the same way PM_MODEL does.",
        "text", "chain/gm", "Models", "when a Manager next starts",
    ),
    _entry(
        "BOARD_PORT", "Beads board port",
        "The port the Beads board listens on, and the one a Bead id's link in a Project Manager's reply names.",
        "whole number", "3917", "Pages and demos", "when a Manager next starts",
        minimum=1, maximum=65535,
    ),
    _entry(
        "CHAINS", "Chains file",
        "The Chains file: each role's ordered models and thinking levels, the one place a model is changed. install links it into both Factory pi folders, so a new path takes effect at the next install.",
        "folder or file", "~/.config/factory/chains.json", "Models", "after Apply",
    ),
    _entry(
        "CLAUDE", "Whether Claude is used",
        "Whether Claude is used on this Mac, through the Claude bridge. While a Factory pi folder still holds the bridge, install returns CLAUDE to yes at its next run, so hand-removing yes here undoes nothing by itself.",
        "yes or no", "no", "Models", "after Apply",
        allows_none=True,
    ),
    _entry(
        "PROJECTS_DIR", "Folder new projects go in",
        "The folder new projects go in. `factory new` makes a project's folder under it.",
        "folder or file", "~/Projects", "Folders", "at once",
    ),
    _entry(
        "PARTS", "What install does beside packages",
        "What install does on this Mac beside installing packages: commands links the Factory's commands into ~/.local/bin, login-jobs starts the herdr server and the Beads board at login, refreshes the model catalogs hourly and runs the watchdog, archon-web starts Archon's web page at login, and hub starts the status page at login. usage-app and memory-app open the usage and memory menu bar apps at login on a Mac that has them, and usage-page and memory-page show their pages on the status page, where a change counts at once.",
        "list of words", "", "Add-ons and packages", "after Apply",
        choices=["commands", "login-jobs", "archon-web", "hub", "usage-app", "usage-page", "memory-app", "memory-page"],
        allows_none=True,
        none_means="install links no command, starts none of these at login, and the status page shows neither app's page",
    ),
    _entry(
        "ADDONS", "Add-ons each pi loads",
        "pi packages and extension files beyond what the Factory ships, shown here as one list with the shipped add-ons: each add-on with a mark for the Managers, the Runs and the person's own pi, and one line for each add-on his pi loads that this list does not mark for it, and for each one the list marks that his pi does not load. A source is as pi install takes it, or the path of a package folder or an extension file. install installs and links each of this Mac's own lines into the pi folders it names at the next install, and writes nothing into the person's own pi; a line naming a shipped add-on adds its pis to the shipped ones.",
        "add-ons", "", "Add-ons and packages", "after Apply",
        allows_none=True,
        none_means="each pi loads only what the Factory ships",
    ),
    _entry(
        "PHONE", "How the phone reaches the Factory",
        "How the person reaches the Factory from a phone, through Heeler, a screen that shows each Project Manager. The guided setup step (scripts/setup phone) sets Heeler up; this key records the choice for it.",
        "choice", "none", "Phone and peer", "after Apply",
        choices=["heeler", "none"],
    ),
    _entry(
        "PM_SKILLS_DIR", "This Mac's own Manager skills folder",
        "A folder of this Mac's own Factory skills, as directories holding SKILL.md. install links each into the Project Managers' pi folder alone, so a Manager loads it and nothing else does.",
        "folder or file", "", "Add-ons and packages", "after Apply",
        allows_none=True,
        none_means="a Manager loads only the Factory skills",
    ),
    _entry(
        "LANDING", "How finished work lands",
        "How a Run lands its work: pull-request opens a pull request into the base branch and merges it, and squash squashes the Run's commits onto the Project Manager's branch locally, runs the check again, and pushes that branch. A project chooses for itself with FACTORY_LANDING in its .archon/.env, and that value wins over this Mac's; a landing reads it from the project's file when it starts, so a change counts at once.",
        "choice", "pull-request", "Landing and review", "at once",
        choices=["pull-request", "squash"],
        confirmation="This changes how finished work reaches the base branch in every project with no landing of its own.",
        project_key="FACTORY_LANDING",
    ),
    _entry(
        "FULL_CHECKS", "Full checks at once",
        "How many full checks may run at the same moment on this Mac, machine-wide across every project. A check that finds no free slot waits and says for whom it waits.",
        "whole number", "2", "Runs and checks", "at once",
        minimum=1,
    ),
    _entry(
        "MAX_RUNS", "Runs building at once",
        "How many Runs may build at the same moment on this Mac, machine-wide across every project, research Runs and epic reviews included, so the Mac stays responsive. A start that finds every slot held queues in the build order and starts by itself when a slot frees. 0 lets no new start begin while the Runs already building finish, and raising it again lets the waiting starts go at once.",
        "whole number", "4", "Runs and checks", "at once",
        minimum=0,
    ),
    _entry(
        "MAX_PROJECTS", "Projects going at once",
        "How many projects the Factory keeps going at the same time through its own waking. Projects are set going in roadmap order as places come free. Lowering it stops nothing that is going, and a project the person names is set going whatever it says. 0 sets no project going by itself while those already going carry on, and one the person names still starts. An empty line means no limit, and a missing one the default.",
        "whole number", "4", "Runs and checks", "at once",
        minimum=0,
        allows_none=True,
        none_means="every project that has work is set going",
    ),
    _entry(
        "PRIORITY_FLOOR", "Priority floor",
        "The lowest project priority this Mac wakes and sets to work: only projects at or above the floor are woken, and `factory roadmap` draws a line at the floor. Changed with `factory floor` or through this list.",
        "priority", "", "Runs and checks", "at once",
        allows_none=True,
        none_means="every project is woken, at any priority",
    ),
    _entry(
        "WATCHDOG", "Whether the watchdog acts",
        "Whether the watchdog sets right a Manager or a Run that stopped with work left. on repairs, record writes what it would have done to its log and does nothing, and off looks at nothing.",
        "choice", "on", "Runs and checks", "at once",
        choices=["on", "record", "off"],
    ),
    _entry(
        "TIDYING", "Whether the watchdog tidies idle Managers",
        "Whether the watchdog asks Managers nobody needs to close themselves and closes their panes after them, opens Managers who are needed and not running, and once a day removes finished worktrees. on acts, record writes what it would have done to its log and does nothing, and off looks at nothing. It is read apart from WATCHDOG: either works whatever the other says.",
        "choice", "on", "Runs and checks", "at once",
        choices=["on", "record", "off"],
    ),
    _entry(
        "PLAIN_WORDS", "Whether questions, plans, demos and closing replies are reworded in plain words",
        "Whether a second model rewords each question put to you, each plan you are asked to approve, the words of each demo and each closing reply an agent writes to you in plain words, through the plain-voice-reword program: on rewords it and keeps the result to show, record rewords it in the background and keeps the result while every screen shows it as written, and off sends nothing. It is off until you turn it on. While it is on or on record, the question, plan, demo's words or closing reply, a little of its background and any words of yours it quotes go to the model this Mac names for plain words in that package's own setting — each Mac names its own — and what is kept stands on this Mac for 60 days.",
        "choice", "off", "Runs and checks", "at once",
        choices=["on", "record", "off"],
    ),
    _entry(
        "GM_PEER", "The other Mac",
        "The other Mac, for the two-computer GM link: its ssh host, or user@host over the ssh access this Mac already has. Each Mac's GM can then leave a line as a Notice for the other Mac's GM with `factory gm-send`; `factory live` reads the same setting to ask that Mac's version record over ssh. A release cut when the Factory's develop moves onto main is sent to that Mac too, into the folder its install names as its source, and that Mac is told to update.",
        "address", "", "Phone and peer", "at once",
        allows_none=True,
        none_means="this Mac has no peer, so there is no GM link, `factory live` says nothing of another Mac, and a promotion's release stops on this Mac",
    ),
    _entry(
        "MAIL_ADDRESS", "Address files are mailed to",
        "The one address finished files are mailed to by `factory mail`, the verb the GM uses for a file the person asks for. The verb takes no address, so no request can name another recipient; with none set it sends nothing.",
        "mail address", "", "Phone and peer", "at once",
        allows_none=True,
        none_means="no finished file can be mailed, because `factory mail` sends nothing",
    ),
    _entry(
        "ASSISTANT_DOOR", "Whether the assistant door is open",
        "Whether the person's own assistant can reach this Mac through the assistant door's public address. Changing it with factory settings opens or closes the door at once: opening installs the sign-in kit, starts the door server at every login and publishes port 8443 with Tailscale Funnel, and closing stops the server and takes port 8443 off the internet. Port 443, which carries the private status page, is never published. The GitHub sign-in entry the door needs stands in ~/.config/factory/assistant-door.env, readable only by its owner, and never in this Profile.",
        "yes or no", "no", "Phone and peer", "at once",
        confirmation="Anyone on the internet can reach the sign-in page on port 8443; only the person's own GitHub account is let through it.",
    ),
    _entry(
        "SPEC_REVIEW", "Whether a Spec waits for review",
        "Whether a Spec waits for the person's review before the planner splits it into Beads: ask puts every Spec to the person, and self approves a Spec in its own pane, asking only when it wants the person's judgment. A project chooses for itself with SPEC_REVIEW in its .archon/.env, and that value wins over this Mac's. A change counts at once, because who approves is read from the project's file each time it is asked.",
        "choice", "ask", "Landing and review", "at once",
        choices=["ask", "self"],
        project_key="SPEC_REVIEW",
    ),
    _entry(
        "PROTECTED_TARGETS", "Branches no landing may move",
        "The branches no landing may move, per repo: entries of <repo>:<branch>,<branch>, or a bare <repo> for a repo with no protected branch, separated by spaces. Under the squash landing this list is also the only set of repos a landing reaches.",
        "list of words", "", "Landing and review", "at once",
        allows_none=True,
        none_means="no branch is protected, so a pull request merges where the Human merged it",
        confirmation="A landing refuses these branches, and under the squash landing nothing lands on a repo not named here.",
    ),
    _entry(
        "DEMOS_URL", "Where gate demos are reached",
        "Where a Human gate's demo is reached: the base address `tailscale serve` publishes, so a gate's Ask carries <DEMOS_URL>/<run id>.html for a slideshow, or <DEMOS_URL>/<run id>.mp4 for a video, and any screen that shows text can reach it, while the demo stays on this Mac.",
        "address", "", "Pages and demos", "at once",
        allows_none=True,
        none_means="a gate's message carries the demo's file path instead of a link",
    ),
    _entry(
        "DEMOS_SERVE", "Whether install serves demos",
        "Whether install serves the demo folder from a small local web server at login and forwards it on this Mac's Tailscale address, so demo links work from a phone. Without it, install starts no server and publishes nothing to the tailnet.",
        "choice", "", "Pages and demos", "after Apply",
        choices=["tailscale"],
        allows_none=True,
        none_means="no demo server is started and nothing is published",
    ),
    _entry(
        "HUB_TAILSCALE_LOGIN", "Who may answer on the status page",
        "The person's Tailscale login, recorded by install from Tailscale itself whenever it forwards the status page to the tailnet, so install records it again at its next run and a hand change here does not stand. The status page's server accepts an answer sent over Tailscale only carrying this login.",
        "address", "", "Pages and demos", "after Apply",
        allows_none=True,
        none_means="no answer is taken over Tailscale",
        confirmation="Who may open the status page and answer on it over Tailscale is decided by this login.",
    ),
    _entry(
        "HUB_TAILSCALE_NAME", "This Mac's name on the tailnet",
        "This Mac's own Tailscale name, recorded by install from Tailscale itself likewise and recorded again at its next run. The status page's server accepts an answer sent over Tailscale only at this name; on the Mac alone the loopback address counts.",
        "address", "", "Pages and demos", "after Apply",
        allows_none=True,
        none_means="no answer is taken over Tailscale",
        confirmation="Answers sent to the status page over Tailscale are accepted only at this name.",
    ),
    _entry(
        "ARCHON_HOME", "Archon's home folder",
        "Where Archon's home lives on this Mac. install and the archon wrapper read it from the Profile, so a new folder takes effect at the next install.",
        "folder or file", "~/.local/share/factory/archon", "Folders", "after Apply",
        confirmation="This moves the folder Runs and the Workflow library live in; Managers already open keep the old folder until they next start.",
    ),
    _entry(
        "LIBRARY", "Workflow library folder",
        "Where the Workflow library lives: the folder holding the core factory/ group install writes, and the person's own groups beside it. Managers already open keep the old library until they next start.",
        "folder or file", "~/.local/share/factory/archon/workflows", "Folders", "after Apply",
        confirmation="This moves the folder every Run reads its Workflows from.",
    ),
    _entry(
        "LIBRARY_REPO", "Repo to clone as the Workflow library",
        "The repo to clone as the Workflow library when this Mac has none. With none, install makes the library as the person's own new git repo with a first commit and no remote; a library that already exists is never touched either way.",
        "address", "", "Folders", "after Apply",
        allows_none=True,
        none_means="a fresh install makes the library as a new repo with no remote",
    ),
]

BY_KEY = {entry["key"]: entry for entry in SETTINGS}

# The two settings a project chooses for itself, by the key its own settings file names.
_BY_PROJECT_KEY = {one["project_key"]: one for one in SETTINGS if one["project_key"]}

_SAFE_WORD = re.compile(r"[A-Za-z0-9_@%+=:,./-]+")


# One mail address: a local part, one @, and a domain of labels with a dot in it.
# No spaces, no commas and no second @, so one value can never name two people.
_MAIL_ADDRESS = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+"
)


def profile_path():
    """The Profile this module reads and writes: `~/.config/factory/profile`."""
    return os.path.join(os.path.expanduser("~"), ".config", "factory", "profile")


def _home_folders():
    """The home folder as written and with its own links resolved, each once."""
    homes = []
    for home in (os.path.expanduser("~"), os.path.realpath(os.path.expanduser("~"))):
        home = home.rstrip("/")
        if home and home != "/" and home not in homes:
            homes.append(home)
    return homes


def _shown_path(path):
    """A path as a sentence names it: the home folder written as ~, and any other path as it stands.

    The home folder and the path are each tried as written and with links resolved, so a
    home reached through a link (/tmp standing for /private/tmp) writes as ~ either way,
    and the terminal says the same short path the page shows."""
    homes = _home_folders()
    for candidate in (path, os.path.expanduser(path), os.path.realpath(os.path.expanduser(path))):
        for home in homes:
            if candidate == home:
                return "~"
            if candidate.startswith(home + "/"):
                return "~" + candidate[len(home) :]
    return path


def _default(entry):
    """An entry's default as a value in use, with a leading `~` read as the home folder."""
    return os.path.expanduser(entry["default"])


def _none_means_no(setting):
    """Whether a setting's none is its no: a yes-or-no setting may hold none or nothing in the file for no, without none standing as a choice beside no."""
    return setting["kind"] == "yes or no" and setting["allows_none"]


def _empty_line_is_none(setting):
    """Whether an empty line reads as the word none: where a setting has a default
    of its own and allows none, an empty line is none, and a missing line alone
    gives the default. Every other empty line gives the default as before."""
    return setting["allows_none"] and bool(setting["default"])


def allowed_words(entry):
    """What values an entry takes, in plain words, for showing and for a refusal."""
    kind = entry["kind"]
    if kind == "choice":
        words = ", ".join(entry["choices"])
        if entry["allows_none"] and "none" not in entry["choices"]:
            words += " or none"
        return words
    if kind == "yes or no":
        return "yes or no"
    if kind == "priority":
        return "P0 to P4" + (" or none" if entry["allows_none"] else "")
    if kind == "whole number":
        words = f"a whole number of at least {entry['minimum']}"
        if entry["maximum"] is not None:
            words += f" and at most {entry['maximum']}"
        return words + (", or none" if entry["allows_none"] else "")
    if kind == "text":
        return "any text on one line" + (", or none" if entry["allows_none"] else "")
    if kind == "address":
        return "an address with no spaces" + (", or none" if entry["allows_none"] else "")
    if kind == "mail address":
        return "one mail address" + (", or none" if entry["allows_none"] else "")
    if kind == "folder or file":
        return "a folder or file path on one line" + (", or none" if entry["allows_none"] else "")
    if kind == "add-ons":
        return "one add-on on each line: its source, then its pis (managers, runs, person)" + (", or none" if entry["allows_none"] else "")
    if entry["choices"]:
        words = f"a space-separated list of any of {', '.join(entry['choices'])}"
    else:
        words = "a space-separated list of words"
    return words + (", or none" if entry["allows_none"] else "")


def words_in(value):
    """The words a list setting's value names: `none` alone names nothing."""
    words = value.split()
    return [] if [word.lower() for word in words] == ["none"] else words


def unknown_words(setting, value):
    """The words in a list setting's value that are not among its choices, where it has any."""
    return [word for word in words_in(value) if setting["choices"] and word not in setting["choices"]]


def entry(key):
    """One setting's entry by its Profile key, in any case, or a refusal naming it."""
    text = str(key)
    try:
        text.encode("utf-8")
    except UnicodeEncodeError:
        raise Refused("no setting named a value that is not UTF-8 text")
    found = BY_KEY.get(text.upper())
    if found is None:
        raise Refused(f"no setting named '{text}'")
    return found


def _refuse_value(entry, value):
    raise Refused(f"'{value}' is not allowed for {entry['name']}: it takes {allowed_words(entry)}")


def _decimal_compare(text, bound):
    """Two decimal strings without signs or leading zeros, compared as numbers.

    Comparing the digits as text (longer is larger, then lexicographic) keeps a
    value with thousands of digits a refusal or a saved number, never a crash from
    a number parser with a digit limit.
    """
    if len(text) != len(bound):
        return -1 if len(text) < len(bound) else 1
    if text == bound:
        return 0
    return -1 if text < bound else 1


def _canonical(entry, value):
    """A value offered for a setting, as the canonical value in use, or a refusal."""
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        _refuse_value(entry, "a value that is not UTF-8 text")
    if entry["kind"] == "add-ons":
        # ADDONS is the one multiline setting: one add-on on each line, read and
        # checked line by line in factory_core/addons.py, which also reads them at
        # install. A saved line's source is shaped as a source must be, without
        # asking whether its path is on this Mac yet.
        try:
            return addons_module.canonical_value(value)
        except addons_module.BadAddons:
            _refuse_value(entry, value)
    if "\n" in value or "\r" in value:
        _refuse_value(entry, "a value with a line break")
    # Where an entry allows none, the word none stands for no value in every kind,
    # so a name, address, folder or list is never saved holding the literal word. A setting with
    # a default keeps the word in the Profile, because saving none as empty there would
    # take its line away and read as the default, not as none; where none means no, it
    # saves as no instead.
    if entry["allows_none"] and value.lower() == "none":
        return "no" if _none_means_no(entry) else ("none" if entry["default"] else "")
    kind = entry["kind"]
    if kind == "priority":
        match = re.fullmatch(r"[Pp]([0-4])", value)
        if match:
            return f"P{match.group(1)}"
        _refuse_value(entry, value)
    if kind == "whole number":
        digits = value[1:] if value.startswith("+") else value
        if not digits or not digits.isascii() or not digits.isdigit():
            _refuse_value(entry, value)
        number = digits.lstrip("0") or "0"
        if _decimal_compare(number, str(entry["minimum"])) < 0 or (
            entry["maximum"] is not None and _decimal_compare(number, str(entry["maximum"])) > 0
        ):
            _refuse_value(entry, value)
        return number
    if kind == "choice":
        if entry["allows_none"] and value == "":
            return ""
        if value in entry["choices"]:
            return value
        _refuse_value(entry, value)
    if kind == "yes or no":
        lowered = value.lower()
        if lowered == "yes":
            return "yes"
        if lowered == "no" or (entry["allows_none"] and lowered == ""):
            return "no"
        _refuse_value(entry, value)
    if kind == "list of words":
        # A leading ~ on a word names the home folder, as it does for a folder or
        # file setting: a quoted '~/a.ts' in the Profile would never expand.
        words = " ".join(os.path.expanduser(word) if word.startswith("~") else word for word in value.split())
        if unknown_words(entry, words) or not words and not entry["allows_none"]:
            _refuse_value(entry, value)
        return words
    # text, address and folder or file hold the words they are given, exactly,
    # apart from a leading ~ on a folder or file, which names the home folder.
    if value == "":
        if entry["allows_none"]:
            return ""
        _refuse_value(entry, value)
    if kind == "address" and any(character.isspace() for character in value):
        _refuse_value(entry, value)
    if kind == "mail address" and _MAIL_ADDRESS.fullmatch(value) is None:
        _refuse_value(entry, value)
    if kind == "folder or file" and value.startswith("~"):
        value = os.path.expanduser(value)
    return value


def value_in_saved_form(key, value):
    """A value allowed on read, in the one form a saved value is kept in, by key in any case.

    A hand-written allowed value may stand in another case, with a leading `+`, or over several
    lines — forms a one-line control cannot hold and an untouched save must not destroy. A list's
    words stand space-separated however the file spans them, and a line break in any other kind
    stands as a space, as a warning names it; the add-ons keep their lines as written. An empty
    value stands for the word none where none is allowed, as a save sends it. A value this form
    refuses stands as it was read."""
    setting = entry(key)
    if setting["kind"] == "add-ons":
        # One add-on on each line however the file's lines end: a Windows editor's carriage
        # returns are not part of any line, and a browser's text box reads lines back without them.
        return value.replace("\r\n", "\n").replace("\r", "\n")
    shown = " ".join(value.split()) if setting["kind"] == "list of words" else value.replace("\r", " ").replace("\n", " ")
    try:
        return _canonical(setting, shown if shown else "none")
    except Refused:
        return value


def _shell_parse_error(path):
    """The shell's own error for a file it cannot parse, as one line, or None."""
    try:
        checked = subprocess.run(["/bin/sh", "-n", path], capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return "the shell could not be run to check it"
    if checked.returncode == 0:
        return None
    detail = (checked.stderr or checked.stdout).decode("utf-8", errors="replace").strip()
    return " ".join(detail.split()) or "the shell refused it"


def _require_parses(path, shown_as=None):
    """Refuses a file the shell cannot parse, naming it and the shell's own error.

    `shown_as` names a scratch file by the real Profile it stands for, so a check
    of rewritten text never shows a person a temporary file's name.
    """
    shown = _shown_path(shown_as or path)
    error = _shell_parse_error(path)
    if error is not None:
        raise Refused(f"the Profile at {shown} is not a shell file the shell can read ({error.replace(path, shown)})")


# The last reading of each Profile, with the state of the file it was read from. A full check that
# waits for a slot (bin/full-check) asks for its limit four times a second, and each reading starts two shells.
_LAST_READING = {}


def _sourced_values(profile, shown_as=None):
    """What the Profile holds, read again only when the file has changed since."""
    try:
        now = os.stat(profile)
        state = (now.st_ino, now.st_mtime_ns, now.st_size)
    except OSError:
        state = None
    if state is None or shown_as is not None:
        return _source(profile, shown_as)
    if _LAST_READING.get(profile, (None,))[0] != state:
        _LAST_READING[profile] = (state, _source(profile, shown_as))
    return dict(_LAST_READING[profile][1])


def profile_values(profile, keys):
    """What a Profile holds for `keys`, as a shell sourcing it would leave them, or a
    refusal: for a reader of a setting's lines as written, with no last good value in
    their place, and of keys the list no longer holds. A key no line sets is absent,
    as a shell leaves it unset, where a key set empty stands as ""."""
    return _source(profile, None, keys)


def _source(profile, shown_as, keys=None):
    """Every key's value as a shell sourcing the Profile would leave it, or a refusal.

    The Profile is a shell file, so it is read the way bin/full-check and bin/run-slots
    read their one key: sourced in `sh` with every setting unset first, so nothing the
    calling shell carries can stand in for the file. A missing Profile reads as no
    values at all. A Profile the shell cannot parse (`sh -n` with the same shell) is
    refused rather than guessed at: sourcing a broken file under `sh -c` reports the
    error and carries on, which would read a swallowed line as an empty value and
    could lose it on the next rewrite. A key no line sets is left out of the values,
    and a key set empty stands as "": each printed line carries an `x` before the
    value exactly where the shell found the key set (`${KEY+x}`), so the two are
    told apart here, once, and every reading follows.
    """
    if not os.path.isfile(profile):
        return {}
    _require_parses(profile, shown_as)
    keys = keys or [entry["key"] for entry in SETTINGS]
    prints = "; ".join(f'printf "__{key}__=%s%s\\n" "${{{key}+x}}" "${{{key}-}}"' for key in keys)
    script = "unset " + " ".join(keys) + '; . "$1"; ' + prints
    try:
        sourced = subprocess.run(
            ["/bin/sh", "-c", script, "sh", profile],
            capture_output=True, timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        sourced = None
    values = {}
    if sourced is not None and sourced.returncode == 0:
        try:
            output = sourced.stdout.decode("utf-8")
        except UnicodeDecodeError:
            raise Refused(f"the Profile at {_shown_path(shown_as or profile)} is not UTF-8 text")
        # Split on the newline the prints add only: a value holding a Unicode line
        # separator or a form feed is that character, never a line break.
        if output.endswith("\n"):
            output = output[:-1]
        current = None
        seen = set()
        for line in output.split("\n") if output else []:
            match = re.fullmatch(r"__(%s)__=(.*)" % "|".join(keys), line)
            if match:
                current = match.group(1)
                seen.add(current)
                if match.group(2).startswith("x"):
                    values[current] = match.group(2)[1:]
            elif current is not None and current in values:
                values[current] += "\n" + line
        if seen == set(keys):
            return values
    raise Refused(f"the Profile at {_shown_path(shown_as or profile)} could not be read as a shell file")


def _in_use_value(entry, values):
    """One entry's raw value out of sourced values: its line's, or its default.

    The change machinery reads and checks rewritten Profile text through this:
    a rewritten text is held to the exact value it was written with, so it
    takes no last-good fallback. Readings for anyone else go through
    `_resolve_setting`, below. A hand-typed leading `~` on a folder or file, or
    capitals in a yes-or-no value, read here as the saved form they would be
    handed over in on any reading (`_as_a_saved_value`); the values a change
    writes already stand in that form, so the check against them is unchanged.
    A key no line set is absent from `values` and gives the default, where a key
    set empty gives the default too — or the word none, read as no where none
    means no, where `_empty_line_is_none` says so, as `_resolve_setting` reads it.
    """
    value = values.get(entry["key"])
    if value is None:
        raw = _default(entry)
    elif value == "":
        raw = _with_none_as_no(entry, "none") if _empty_line_is_none(entry) else _default(entry)
    else:
        raw = value
    return _as_a_saved_value(entry, raw)


def _last_good_path():
    """The record of last good values: this module's own file in the Factory's folder."""
    return os.path.join(os.path.expanduser("~"), ".local", "share", "factory", "settings-last-good.json")


# Nothing noted yet for a project's setting, against a noted None (a project that had no
# choice of its own) and a noted value.
_NEVER_NOTED = object()


def _read_last_good_record():
    """The whole record as it stands. A missing or unreadable record notes none."""
    try:
        with open(_last_good_path(), encoding="utf-8") as handle:
            recorded = json.load(handle)
    except (OSError, ValueError):
        return {}
    return recorded if isinstance(recorded, dict) else {}


def _read_last_good():
    """The noted last good values by key. A missing or unreadable record notes none."""
    return {
        key: value
        for key, value in _read_last_good_record().items()
        if key in BY_KEY and isinstance(value, str)
    }


def _counts_after_apply(setting):
    """Whether a change to this setting counts only once the installer has run again."""
    return setting["effect"] == "after Apply"


def _read_applied():
    """The values the last successful install ran with, by key, as it noted them. A record
    with no such note — every record an install wrote before this noting existed — notes
    none, and a note naming no setting in the list or holding no text is ignored."""
    applied = _read_last_good_record().get("applied")
    if not isinstance(applied, dict):
        return {}
    return {key: value for key, value in applied.items() if key in BY_KEY and isinstance(value, str)}


def _read_project_last_good():
    """What each project last had, by its main checkout then its settings file's keys: its
    own allowed value, or None where it had none. A project or setting the record does not
    note is absent, and a noted entry that is neither an allowed value nor none is ignored,
    so a record written before a project was noted reads as noting nothing."""
    projects = _read_last_good_record().get("projects")
    if not isinstance(projects, dict):
        return {}
    noted = {}
    for main, by_key in projects.items():
        if not isinstance(main, str) or not isinstance(by_key, dict):
            continue
        own = {}
        for project_key, value in by_key.items():
            setting = _BY_PROJECT_KEY.get(project_key)
            if setting is None:
                continue
            if value is None:
                own[project_key] = None
            elif isinstance(value, str) and _allowed_on_read(setting, value):
                own[project_key] = value
        if own:
            noted[main] = own
    return noted


def _note_last_good(updates, project_updates=None, applied_updates=None):
    """Notes allowed values in the record, under a lock, by an atomic rename.

    `updates` are this Mac's values by Profile key; `project_updates` are a project's by
    its main checkout, then by its settings file's keys, its own allowed value or None
    where it has none; `applied_updates` are the values the last successful install ran
    with, by Profile key, merged into the note of that name. Everything else in the
    record stands as it was, so a note this version does not know is not lost by writing
    this one. Best effort: a record that cannot be written loses the note and nothing
    else, so a reading never breaks because its note could not be kept. Two readings at
    once hold the same lock and neither loses the other's note.
    """
    import tempfile  # loaded where it is used, because every factory command would pay for it

    updates = {key: value for key, value in updates.items() if key in BY_KEY and isinstance(value, str)}
    projects = project_updates or {}
    applied_updates = {key: value for key, value in (applied_updates or {}).items() if key in BY_KEY and isinstance(value, str)}
    if not updates and not projects and not applied_updates:
        return
    path = _last_good_path()
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        lock = open(path + ".lock", "a+")
    except OSError:
        return
    try:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        recorded = _read_last_good_record()
        merged = dict(recorded)
        merged.update(updates)
        if projects:
            noted = dict(merged["projects"]) if isinstance(merged.get("projects"), dict) else {}
            for main, by_key in projects.items():
                current = noted.get(main)
                merged_by_key = dict(current) if isinstance(current, dict) else {}
                merged_by_key.update(by_key)
                noted[main] = merged_by_key
            merged["projects"] = noted
        if applied_updates:
            noted_applied = dict(merged["applied"]) if isinstance(merged.get("applied"), dict) else {}
            noted_applied.update(applied_updates)
            merged["applied"] = noted_applied
        if merged != recorded:
            directory = os.path.dirname(path)
            descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=".settings-last-good.", suffix=".tmp")
            try:
                with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as handle:
                    json.dump(merged, handle, sort_keys=True)
                    handle.write("\n")
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temporary, path)
            except BaseException:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
    except OSError:
        pass
    finally:
        lock.close()


def _allowed_on_read(setting, value):
    """Whether a value the file holds is allowed for a setting, as it stands.

    This is the check a reading makes, beside `_canonical`'s check of a value
    offered to be saved. The two differ where saving is stricter than holding:
    a saved value never carries a line break and is stored in one canonical
    form, but a value the person wrote by hand is allowed as the shell left
    it — a list spanning lines, a priority in either case, a number with a
    leading `+` — because the file is theirs and a reading changes nothing
    in it. One trailing carriage return has already been dropped by the
    caller, so a Windows line ending never makes a value wrong.
    """
    if setting["allows_none"] and value.lower() == "none":
        return True
    kind = setting["kind"]
    if kind == "priority":
        return re.fullmatch(r"[Pp][0-4]", value) is not None
    if kind == "whole number":
        digits = value[1:] if value.startswith("+") else value
        if not digits or not digits.isascii() or not digits.isdigit():
            return False
        number = digits.lstrip("0") or "0"
        if _decimal_compare(number, str(setting["minimum"])) < 0:
            return False
        return not (
            setting["maximum"] is not None
            and _decimal_compare(number, str(setting["maximum"])) > 0
        )
    if kind == "choice":
        return value in setting["choices"]
    if kind == "yes or no":
        return value.lower() in ("yes", "no")
    if kind == "address":
        return not any(character.isspace() for character in value)
    if kind == "mail address":
        return _MAIL_ADDRESS.fullmatch(value) is not None
    if kind == "add-ons":
        return addons_module.syntax_ok(value)
    if kind == "list of words":
        return not unknown_words(setting, value)
    return True


def _shorten_home(text):
    """Text with each word naming the home folder or a path under it written under ~.

    A word is shortened only where it is the home folder or starts with it and a slash, as
    written or with the home folder's own links resolved; the word itself is never resolved,
    so a word beginning ~ that is no path stands as it is, and a link outside home pointing
    in stands as the link, never as its target under home."""
    homes = _home_folders()

    def shortened(word):
        for home in homes:
            if word == home:
                return "~"
            if word.startswith(home + "/"):
                return "~" + word[len(home) :]
        return word

    return "".join(shortened(word) for word in re.split(r"(\s+)", text))


def shown_value(setting, value):
    """A value as a warning names it: its words, with the home folder written
    as ~; no for an empty yes-or-no setting whose none means no, none where
    none is allowed, and (empty) otherwise."""
    if value:
        return _shorten_home(value.replace("\r", " ").replace("\n", " "))
    if _none_means_no(setting):
        return "no"
    return "none" if setting["allows_none"] else "(empty)"


def _with_none_as_no(setting, value):
    """A value in use with none read as no, where a setting's none means no: an empty or hand-typed none is no, and no other value moves."""
    return "no" if _none_means_no(setting) and value.lower() in ("", "none") else value


def _with_none_as_empty(setting, value):
    """A value in use with a hand-typed none read as empty, where none is allowed and
    no choice bears that name.

    The settings command saves none as empty for such a setting with no default of
    its own; where such a setting has a default and none does not mean no, it keeps
    the word none in the Profile, because saving it as empty would take its line
    away and read as the default, not as none (see `_canonical`). For those settings
    a hand-typed none is read here as empty, never as the word a program could take
    for a library's address or a part's name; an empty line where
    `_empty_line_is_none` says so reaches here as the word none first, and is read
    the same way. Applied after `_with_none_as_no`, so a setting whose none means no reads
    as no and never reaches here as the word. Where none is itself a choice, as for
    the phone, it stands."""
    if setting["allows_none"] and value.lower() == "none" and "none" not in (setting["choices"] or []):
        return ""
    return value


def _as_a_saved_value(setting, value):
    """A hand-typed value as a saved value would stand, for the two kinds a shell
    or another program reads literally: a yes-or-no value in lowercase, and a
    folder or file value with its leading `~` filled in with the home folder,
    which a quoted value in the Profile keeps from the shell. Every other kind
    stands as it was typed, as its readers already take it."""
    if setting["kind"] == "yes or no":
        return value.lower()
    if setting["kind"] == "folder or file" and value.startswith("~"):
        return os.path.expanduser(value)
    return value


def _value_in_use(setting, value):
    """A value in use from a value as read or noted: none read as no where none means
    no, else a hand-typed none read as empty where none is allowed and no choice bears
    that name, and either of the two hand-typed forms above read as a saved value
    would stand."""
    return _as_a_saved_value(setting, _with_none_as_empty(setting, _with_none_as_no(setting, value)))


def _resolve_setting(setting, raw, recorded, profile, unreadable=None):
    """One setting's reading: the value in use, its warning or None, and the
    value to note in the record or None to leave the record alone.

    `raw` is the value a shell sourcing the Profile left, or None where no
    line names the key, with one trailing carriage return dropped before it
    is checked. `unreadable` is why the
    Profile could not be read at all, in the refusal's own words after the
    file's name, and counts as wrong for this setting as for every other.
    """
    default = _default(setting)
    shown_profile = _shown_path(profile)
    if unreadable is not None:
        if setting["key"] in recorded:
            value = _value_in_use(setting, recorded[setting["key"]])
            warning = f"the Profile at {shown_profile} {unreadable}, so the last good value '{shown_value(setting, value)}' is in use meanwhile; it takes {allowed_words(setting)}"
        else:
            value = default
            warning = f"the Profile at {shown_profile} {unreadable}, so no good value was ever noted and the default '{shown_value(setting, value)}' is in use meanwhile; it takes {allowed_words(setting)}"
        return value, warning, None
    if raw is None:
        return default, None, default
    value = raw[:-1] if raw.endswith("\r") else raw
    if value == "" and _empty_line_is_none(setting):
        value = "none"
    if value == "":
        return default, None, default
    if _allowed_on_read(setting, value):
        shown = _with_none_as_no(setting, value)
        in_use = _value_in_use(setting, value)
        # The record keeps the word none where the value in use reads it as empty: the
        # record is shared with the version before, which reads the word as no limit and
        # would misread the empty form as its zero. This version reads the noted word
        # back through the same empty reading, above. Every other noted value stands
        # in the saved form it is handed over in, capitals and a quoted `~` included.
        noted = "none" if in_use == "" and shown != "" else in_use
        return in_use, None, noted
    held = shown_value(setting, value)
    if setting["key"] in recorded:
        fallback = _value_in_use(setting, recorded[setting["key"]])
        warning = f"the Profile at {shown_profile} names {setting['key']}='{held}', which is not allowed (it takes {allowed_words(setting)}); the last good value '{shown_value(setting, fallback)}' is in use meanwhile"
        return fallback, warning, None
    warning = f"the Profile at {shown_profile} names {setting['key']}='{held}', which is not allowed (it takes {allowed_words(setting)}); no good value was ever noted, so the default '{shown_value(setting, default)}' is in use meanwhile"
    return default, warning, None


def _every_setting_sentence(profile, unreadable):
    """The one sentence for a Profile that cannot be read at all: the file and the
    trouble, and that every setting stands on its last good value, or its default
    where none was noted, until the file is right. `unreadable` is why, in the
    refusal's own words after the file's name, as `_resolved_settings` keeps it."""
    return f"the Profile at {_shown_path(profile)} {unreadable}, so every setting stands on its last good value, or its default where none was noted, until the file is right"


def collapsed_warnings(resolved, unreadable):
    """The warnings from one reading of the Profile, handed over by key, with
    the one sentence in place of every setting's own when the file cannot be
    read at all.

    `resolved` and `unreadable` are the one reading `_resolved_settings` made.
    Where the Profile could be read, each key's warning stands as the reading
    gave it and the sentence is None. Where it could not, every key's warning
    is None here and the sentence is `_every_setting_sentence`'s, standing in
    this module alone for no screen or program to rewrite: a caller puts it
    where the first of those warnings would have stood among the keys it asked
    for, which shell programs and the status page's main page both do through
    this function instead of each working the replacement out for itself. A
    project's own warning is no part of this reading's warnings and stands
    beside the sentence as it stood.
    """
    if unreadable is None:
        return {setting["key"]: warning for setting, _value, warning in resolved}, None
    return {setting["key"]: None for setting, _value, _warning in resolved}, _every_setting_sentence(profile_path(), unreadable)


def _resolved_settings():
    """Every setting resolved against the file and the record, noting each
    allowed value read, and why the Profile could not be read at all where it
    could not (`None` where it could). A Profile that cannot be read resolves
    every setting the same way, from the record or its default, instead of
    refusing."""
    profile = profile_path()
    recorded = _read_last_good()
    try:
        sourced = _sourced_values(profile)
        unreadable = None
    except Refused as error:
        sourced = {}
        text = str(error)
        prefix = f"the Profile at {_shown_path(profile)} "
        unreadable = text[len(prefix) :] if text.startswith(prefix) else text
    resolved = []
    notes = {}
    for setting in SETTINGS:
        value, warning, note = _resolve_setting(setting, sourced.get(setting["key"]), recorded, profile, unreadable)
        if note is not None:
            notes[setting["key"]] = note
        resolved.append((setting, value, warning))
    _note_last_good(notes)
    return resolved, unreadable


def _read_settings():
    """Every setting resolved against the file and the record, as `_resolved_settings`
    resolves them."""
    return _resolved_settings()[0]


def _options_for(setting):
    """The choices a drop-down offers for a setting, as [value, words] pairs, or None where
    its kind takes no choice. None stands among them where none is allowed and is not already
    a choice, as the empty value it saves as, except where none means no: a yes-or-no setting
    offers yes and no only there."""
    kind = setting["kind"]
    if kind == "choice":
        options = [[choice, choice] for choice in setting["choices"]]
        if setting["allows_none"] and "none" not in setting["choices"]:
            options.insert(0, ["", "none"])
        return options
    if kind == "yes or no":
        return [["yes", "yes"], ["no", "no"]]
    if kind == "priority":
        return ([["", "none"]] if setting["allows_none"] else []) + [[f"P{number}", f"P{number}"] for number in range(5)]
    return None


def record_applied(captured, values=None):
    """Notes, as the ones the last successful install ran with, the values an install
    captured when it read the Profile (`captured`, by key), with `values` put in their
    place for the settings that count only after Apply among them, in the form a saved
    value is kept in.

    Only the installer asks for this, at its successful end; why it hands its own capture
    back is at the top of this module. The capture holds every setting that counts only
    after Apply, so a new one is noted with no other code knowing its name. A captured or
    given key that is no such setting's, or holding no text, is not noted."""
    captured = captured or {}
    values = values or {}
    applied = {}
    for setting in SETTINGS:
        if not _counts_after_apply(setting):
            continue
        key = setting["key"]
        if isinstance(captured.get(key), str):
            applied[key] = value_in_saved_form(key, captured[key])
        if isinstance(values.get(key), str):
            applied[key] = value_in_saved_form(key, values[key])
    _note_last_good({}, applied_updates=applied)


def _listed_from(resolved):
    """`list_settings`' list, built from one reading already made, so a caller
    that also takes that reading's collapsed warnings reads the Profile once."""
    listed = []
    applied = _read_applied()
    person_dir = os.path.join(os.path.expanduser("~"), ".pi", "agent")
    for setting, value, warning in resolved:
        projects, project_warnings = _project_states(setting, value)
        shown = {
            "key": setting["key"],
            "name": setting["name"],
            "description": setting["description"],
            "kind": setting["kind"],
            "value": value,
            "warning": warning,
            "allowed": allowed_words(setting),
            "choices": setting["choices"],
            "options": _options_for(setting),
            "minimum": setting["minimum"],
            "maximum": setting["maximum"],
            "allows_none": setting["allows_none"],
            "none_means": setting["none_means"],
            "default": _default(setting),
            "group": setting["group"],
            "effect": setting["effect"],
            "confirmation": setting["confirmation"],
            "project_key": setting["project_key"],
            "projects": projects,
            "project_warnings": project_warnings,
            "not_applied": (
                _counts_after_apply(setting)
                and setting["key"] in applied
                and value_in_saved_form(setting["key"], value) != value_in_saved_form(setting["key"], applied[setting["key"]])
            ),
        }
        if setting["key"] == "PLAIN_WORDS" and value in ("on", "record"):
            # The one place that says the rewriter's package is missing while the setting
            # asks for it, beside the setting wherever the list is shown. Loaded where it
            # is used, because plain.py reads this module for the setting's value.
            from factory_core import plain as plain_module

            if plain_module.rewriter_command() is None:
                missing = "the plain-words rewriter plain-voice-reword is not installed on this Mac, so PLAIN_WORDS sends nothing until its package is installed"
                shown["warning"] = f"{warning}; {missing}" if warning else missing
        if setting["key"] == "ADDONS":
            shown.update(addons_module.shown_addons(value, person_dir))
        listed.append(shown)
    return listed


def list_settings():
    """Every setting with its state: its entry's words, the value now in use,
    and its warning — what the file holds, what is allowed and the value in
    use — or no warning where the file's value is allowed or absent. `warning` is
    this Mac's own; under the two settings a project chooses, each listed project's
    warning stands apart in `project_warnings`, the project and its warning, in
    listed order. `not_applied` stands where a setting that counts only after Apply
    holds a value the last successful install did not run with, and nowhere else.
    The ADDONS entry also carries what `shown_addons` in
    factory_core/addons.py returns. The PLAIN_WORDS entry warns beside its value, while
    the setting is on or on record, where the rewriter's package is not installed."""
    return _listed_from(_read_settings())


def listed_with_collapsed_warnings():
    """`list_settings`' list and `collapsed_warnings`' warnings from one reading:
    the list as `list_settings` gives it, beside a warning by key and the one
    sentence where the Profile cannot be read at all, all resolved against the
    same reading, so the two never disagree about a Profile changed between
    readings."""
    resolved, unreadable = _resolved_settings()
    warnings_by_key, sentence = collapsed_warnings(resolved, unreadable)
    return _listed_from(resolved), warnings_by_key, sentence


def get_with_warning(key):
    """One setting's value in use and its warning or None, as `list_settings` resolves it.

    The value is what the Profile names while it is allowed, its last good
    value while the file holds a value that is not allowed or cannot be read,
    and its default when no good value was ever noted or the key is missing —
    or empty, where an empty line gives the default rather than none.
    A key the list does not hold is refused by name.
    """
    setting = entry(key)
    for one, value, warning in _read_settings():
        if one["key"] == setting["key"]:
            return value, warning
    raise AssertionError("every setting resolves")


def get_value(key):
    """One setting's value in use: what the Profile names, its last good value
    while the file's value is not allowed or the Profile cannot be read, or
    its default. See `get_with_warning` for the warning that goes with it."""
    return get_with_warning(key)[0]


def _factory_projects():
    """The module that answers which projects there are and where each one's main checkout is,
    loaded where it is used because it reads settings itself, so importing it at the top of
    this module would circle."""
    from factory_core import projects

    return projects


_PROJECT_FILE = "project's settings file"


def _project_settings_file(main):
    """A project's one settings file: `.archon/.env` in its main checkout."""
    return os.path.join(main, ".archon", ".env")


def _project_main_checkout(folder):
    """The main checkout of the project `folder` stands in, from any of its folders: a linked
    worktree and a subfolder of either checkout name the same project. A folder in no git
    repo, or in a repo with no Beads project, is refused in one sentence naming it.
    """
    projects = _factory_projects()
    main = projects.main_checkout(folder)
    # Beads alone make no project here: bd keeps a `.beads` folder of its own in the home
    # folder, and a value written there would land in Archon's own ~/.archon.
    if not (os.path.exists(os.path.join(main, ".git")) and projects.has_beads_project(main)):
        raise Refused(f"{_shown_path(folder)} is not in a project, so --here names no project's own value")
    return main


def _project_record_key(main):
    """A project's main checkout as the record names it, links resolved, so every
    checkout of the project notes and reads the one entry."""
    return os.path.realpath(os.path.expanduser(main))


def _resolve_project(setting, main, mac_value):
    """One project's reading of one setting it may choose: the value in force there, its own
    value or None, and its warning or None (what the rule is: the top of this module).

    `main` is the project's main checkout, already resolved by the caller. The reading notes
    what the project has where its file reads well, and changes nothing in the file."""
    projects = _factory_projects()
    record_key = _project_record_key(main)
    target = setting["project_key"]
    noted = _read_project_last_good().get(record_key, {}).get(target, _NEVER_NOTED)
    path = _project_settings_file(main)
    raw, unreadable = file_value_with_trouble(path, target)

    def kept():
        if noted is _NEVER_NOTED:
            return _default(setting), None
        if noted is None:
            return mac_value, None
        return noted, noted

    def in_use():
        effective = kept()[0]
        if noted is _NEVER_NOTED:
            return f"no good value was ever noted, so the default '{shown_value(setting, effective)}' is in use meanwhile"
        if noted is None:
            return f"this Mac's value '{shown_value(setting, effective)}' is in use meanwhile"
        return f"the last good value '{shown_value(setting, effective)}' is in use meanwhile"

    if unreadable is not None:
        effective, own = kept()
        warning = f"{projects.project_name(main)} ({_shown_path(path)}) could not be read ({unreadable}); {in_use()}; it takes {allowed_words(setting)}"
        return effective, own, warning
    if not raw:
        _note_last_good({}, {record_key: {target: None}})
        return mac_value, None, None
    if _allowed_on_read(setting, raw):
        _note_last_good({}, {record_key: {target: raw}})
        return raw, raw, None
    effective, own = kept()
    warning = (
        f"{projects.project_name(main)} ({_shown_path(path)}) names {target}='{shown_value(setting, raw)}', "
        f"which is not allowed (it takes {allowed_words(setting)}); {in_use()}"
    )
    return effective, own, warning


def own_project_value(key, main):
    """A project's own value for one setting as `_resolve_project` resolves it: its allowed
    value, or None where it has none of its own. `main` is its main checkout."""
    setting = entry(key)
    if not setting["project_key"]:
        return None
    return _resolve_project(setting, main, get_value(key))[1]


def _project_states(setting, mac_value):
    """Every listed project's state for `setting`, in the order the projects file names
    them: those whose own value differs from this Mac's, as data for the status page's
    Settings page, and each mistyped project's warning. A setting no project chooses
    names none, and a project named twice through its checkouts is read once, through its
    main checkout's file. Reading each project notes what it has, as `_resolve_project`
    says."""
    if not setting["project_key"]:
        return [], []
    projects = _factory_projects()
    differing = []
    warnings = []
    seen = set()
    for repo in projects.listed_repos():
        main = projects.main_checkout(repo)
        record_key = _project_record_key(main)
        if record_key in seen:
            continue
        seen.add(record_key)
        _effective, own, warning = _resolve_project(setting, main, mac_value)
        if warning:
            warnings.append({"project": projects.project_name(main), "warning": warning})
        if own is not None and own != mac_value:
            differing.append({"project": projects.project_name(main), "value": own})
    return differing, warnings


def _in_force(key, main):
    """The value in force in the project whose main checkout is `main`, as `_resolve_project`
    resolves it."""
    return _resolve_project(entry(key), main, get_value(key))[0]


def value_here_with_warning(key, folder):
    """The value in force in the project `folder` stands in, and its warning or None: the
    project's warning where its file is mistyped or cannot be read, never rewritten here.

    This Mac's own warning stands beside it only where the project follows this Mac (it has
    no own value and the value in force is this Mac's), so the two never contradict the value
    printed. A setting no project chooses has this Mac's value and warning everywhere."""
    setting = entry(key)
    if not setting["project_key"]:
        return get_with_warning(key)
    mac_value, profile_warning = get_with_warning(key)
    effective, own, warning = _here_resolution(setting, folder, mac_value, require_beads_project=True)
    return effective, _here_warnings(warning, own, effective, mac_value, profile_warning)


def value_here(key, folder):
    """The value in force in the project `folder` stands in, as `value_here_with_warning`
    resolves it, without its warning. A setting no project chooses has this Mac's value
    everywhere."""
    return value_here_with_warning(key, folder)[0]


def _here_warnings(warning, own, effective, mac_value, mac_warning):
    """A project's warning beside this Mac's, where the project follows this Mac: the
    project's warning where its file is mistyped or cannot be read, and this Mac's own
    beside it only where the project has no own value and the value in force is this
    Mac's, so the two never contradict the value printed."""
    warnings = [warning] if warning else []
    if own is None and effective == mac_value and mac_warning:
        warnings.append(mac_warning)
    return "\n".join(warnings) or None


def _here_resolution(setting, folder, mac_value, require_beads_project=False):
    """One `--here` key resolved against this Mac's value: the value in force in
    the project `folder` stands in, that project's own value or None, and its
    warning or None. The one resolution both here paths share, so they cannot
    disagree about a project's choice.

    A Beads project's main checkout answers where the folder stands in one.
    Where it stands in none, `require_beads_project` (the `value_here_with_warning`
    path, answering a folder named for a project) refuses it as before, while
    the shell path falls back to the git main checkout's own file where there
    is one: a landing stands in a git repo it has already resolved to a main
    checkout, and a Manager's start supports a folder in no project at all, so
    neither may refuse for that alone, and this Mac's value stands where there
    is no git checkout either. A setting no project chooses follows this Mac
    everywhere, with no project warning of its own."""
    if not setting["project_key"]:
        return mac_value, None, None
    try:
        main = _project_main_checkout(folder)
    except Refused:
        if require_beads_project:
            raise
        main = _factory_projects().main_checkout(folder)
        if not os.path.exists(os.path.join(main, ".git")):
            return mac_value, None, None
    return _resolve_project(setting, main, mac_value)


def shell_values(keys, here_keys=(), folder=None, capture_applied=False):
    """Every key named, as assignments a shell can take in safely, with their warnings.

    `keys` are Profile keys, in any case, handed over in the order named (a key named
    twice stands once). Each key among `here_keys` is resolved in the project `folder`
    stands in (see `_here_resolution`); every other key has this Mac's value. The
    assignments hold one `KEY=value` line per key, each value passed through
    `_shell_word`, so a value holding any character can never run as a command when a
    shell takes the text in. The warnings are each distinct warning once, in the order
    of the keys that carry them, or none where every value is allowed or absent; a
    Profile that cannot be read at all is one trouble, said in one sentence covering
    every setting however many keys were asked for (`collapsed_warnings` on this same
    reading hands that sentence over in place of this Mac's own warnings, which
    `_here_warnings` then joins beside any project's own warning and distinct
    warnings say once). Reading is `_resolved_settings`' reading, noting
    every setting's allowed value as it does. Where `capture_applied` stands, the
    assignments also hold one `applied_capture=` line holding, as JSON text, this Mac's
    value for every setting that counts only after Apply from this same reading. It
    is handed back through `--record-applied` (`main`), as the top of this module says."""
    wanted = []
    seen = set()
    for key in list(keys) + list(here_keys):
        setting = entry(key)
        if setting["key"] not in seen:
            seen.add(setting["key"])
            wanted.append(setting)
    here = {entry(key)["key"] for key in here_keys}
    resolved_all, unreadable = _resolved_settings()
    mac_warnings, unreadable_sentence = collapsed_warnings(resolved_all, unreadable)
    mac_values = {setting["key"]: value for setting, value, _warning in resolved_all}
    # Each wanted key resolved as `_here_resolution` resolves it: its value in
    # force, its project's own value or None, and its project's warning. A key
    # this Mac resolves alone stands with no project warning and no own value.
    resolved = {}
    for setting in wanted:
        key = setting["key"]
        if key not in here or folder is None:
            resolved[key] = (mac_values[key], None, None)
            continue
        resolved[key] = _here_resolution(setting, folder, mac_values[key])
    assignments = "".join(f"{setting['key']}={_shell_word(resolved[setting['key']][0])}\n" for setting in wanted)
    if capture_applied:
        captured = {
            setting["key"]: value_in_saved_form(setting["key"], value)
            for setting, value, _warning in resolved_all
            if _counts_after_apply(setting)
        }
        assignments += f"applied_capture={_shell_word(json.dumps(captured, sort_keys=True))}\n"
    # Each warning once, in the order of the keys that carry it, joined per key
    # by `_here_warnings` — the one rule, shared with `value_here_with_warning`,
    # for when this Mac's warning stands beside a project's so the two never
    # contradict the value handed over. An unreadable Profile's one sentence
    # stands in place of this Mac's warning for every key asked for: the join
    # keeps it only where this Mac's warning would stand, and saying each
    # distinct warning once says the sentence once, at the first such key.
    # Where the settings list shows each beside its setting, this tells a shell
    # program the one trouble once.
    warnings = []
    for setting in wanted:
        key = setting["key"]
        effective, own, project_warning = resolved[key]
        mac_warning = unreadable_sentence if unreadable_sentence is not None else mac_warnings[key]
        joined = _here_warnings(project_warning, own, effective, mac_values[key], mac_warning)

        for line in joined.split("\n") if joined else []:
            if line and line not in warnings:
                warnings.append(line)
    return assignments, warnings


def main(argv):
    """The shell programs' face of `shell_values`: the keys named on a command line, each
    `--here KEY` resolved in `--folder PATH`'s project and `--quiet` saying no warning,
    handed over as assignments on stdout for the shell to take in, with each warning on
    stderr. `--capture-applied` beside the keys also hands over one assignment named
    `applied_capture` holding, as JSON text from that same reading, the values in use
    for every setting that counts only after Apply, which is how the installer captures
    what it read a Profile for into a variable of its own; and `--record-applied`
    followed first by that JSON text, handed back whole, and then by any
    `<KEY>=<value>` words instead notes the captured values as the ones a successful
    install ran with, with the given values put in their place for the settings the
    installer rewrote itself (`record_applied`), and hands over nothing, which is how
    the installer ends a successful install. A reading that cannot be asked prints its
    reason on stderr and ends 3, so the calling program refuses or falls back in its own words; a malformed
    call ends 2. A shell program runs this through a one-line Python bootstrap that puts
    the bin folder on its path, so the calling code stands in this module alone."""
    folder = None
    here_keys = []
    quiet = False
    capture = False
    record = False
    record_capture = None
    record_words = []
    keys = []
    args = list(argv)
    index = 0
    while index < len(args):
        arg = args[index]
        if arg == "--quiet":
            quiet = True
        elif arg == "--capture-applied":
            capture = True
        elif arg == "--record-applied":
            record = True
        elif record and record_capture is None:
            record_capture = arg
        elif record and "=" in arg:
            record_words.append(arg)
        elif record:
            print("settings: --record-applied takes KEY=value words after the captured values", file=sys.stderr)
            raise SystemExit(2)
        elif arg in ("--here", "--folder"):
            index += 1
            if index >= len(args):
                print(f"settings: {arg} needs a value", file=sys.stderr)
                raise SystemExit(2)
            if arg == "--here":
                here_keys.append(args[index])
            else:
                folder = args[index]
        elif arg.startswith("--"):
            print(f"settings: no option named {arg}", file=sys.stderr)
            raise SystemExit(2)
        else:
            keys.append(arg)
        index += 1
    if capture and (record or here_keys or folder is not None):
        print("settings: --capture-applied takes no --here, --folder or --record-applied beside it", file=sys.stderr)
        raise SystemExit(2)
    if record and (keys or here_keys or folder is not None):
        print("settings: --record-applied takes only the captured values and KEY=value words beside it", file=sys.stderr)
        raise SystemExit(2)
    if record:
        if record_capture is None:
            print("settings: --record-applied needs the captured values beside it", file=sys.stderr)
            raise SystemExit(2)
        try:
            captured = json.loads(record_capture)
        except ValueError:
            captured = None
        if not isinstance(captured, dict):
            print("settings: --record-applied could not read the captured values", file=sys.stderr)
            raise SystemExit(2)
        values = {}
        for word in record_words:
            named, _equals, offered = word.partition("=")
            try:
                values[entry(named)["key"]] = offered
            except Refused as error:
                print(f"settings: {error}", file=sys.stderr)
                raise SystemExit(2) from None
        record_applied(captured, values)
        return
    if not keys and not capture:
        print("settings: no setting named", file=sys.stderr)
        raise SystemExit(2)
    try:
        assignments, warnings = shell_values(keys, here_keys=here_keys, folder=folder, capture_applied=capture)
    except Exception as error:
        print(f"settings: {error}", file=sys.stderr)
        raise SystemExit(3) from None
    if not quiet:
        for warning in warnings:
            print(warning, file=sys.stderr)
    print(assignments, end="")


def _require_project_choice(setting):
    """Refuses a `--here` change to a setting no project chooses for itself, naming the two
    a project may choose."""
    if setting["project_key"]:
        return
    choices = [one["key"] for one in SETTINGS if one["project_key"]]
    raise Refused(f"a project chooses only {' and '.join(choices)} for itself, so {setting['key']} cannot be changed --here")


def set_value_here(key, value, folder):
    """Writes a project's own value for one setting, in the project `folder` stands in.

    Returns the value in force before and after: this Mac's where the project named none
    before, and the value written after. A value that is not allowed, a setting no project
    chooses, and a folder in no project change nothing and are refused with the reason.
    """
    setting = entry(key)
    _require_project_choice(setting)
    canonical = _canonical(setting, value)
    main = _project_main_checkout(folder)
    old = _in_force(key, main)
    _write_project_value(main, setting, canonical)
    _note_last_good({}, {_project_record_key(main): {setting["project_key"]: canonical}})
    return old, canonical


def check_value_here(key, value, folder):
    """Whether a project's own value can be written in the project `folder` stands in,
    changing nothing: the same reading, resolution and read-back check the writing makes
    (see `_write_project_value`), without the write. A caller that must know before it
    acts elsewhere — `factory publish`, before anything on GitHub is made — asks here
    first, so a refusal lands before anything is changed anywhere."""
    setting = entry(key)
    _require_project_choice(setting)
    canonical = _canonical(setting, value)
    _check_project_rewrite(_project_main_checkout(folder), setting, canonical)


def reset_value_here(key, folder):
    """Takes a project's own value for one setting away, in the project `folder` stands in.

    Returns the value in force before and after, this Mac's after. A setting no project
    chooses and a folder in no project change nothing and are refused with the reason.
    """
    setting = entry(key)
    _require_project_choice(setting)
    main = _project_main_checkout(folder)
    old = _in_force(key, main)
    _write_project_value(main, setting, None)
    _note_last_good({}, {_project_record_key(main): {setting["project_key"]: None}})
    return old, get_value(key)


def _shell_word(value):
    """A value as written after `KEY=`: plain when no shell word could turn it into
    anything else, and single-quoted otherwise, so it reads back exactly and can
    never run as a command when the Profile is sourced."""
    if value and _SAFE_WORD.fullmatch(value):
        return value
    return "'" + value.replace("'", "'\\''") + "'"


def _read_profile(profile, named="Profile"):
    """A shell file's text, whether it existed, and its mode, or a refusal to read it.

    `named` says what the file is in a refusal, the Profile by default and a project's
    settings file where that is the file being changed.
    """
    try:
        with open(profile, "rb") as handle:
            raw = handle.read()
            mode = os.fstat(handle.fileno()).st_mode & 0o7777
    except FileNotFoundError:
        return "", False, 0o644
    except OSError as error:
        raise Refused(f"could not read the {named} at {_shown_path(profile)} ({error.strerror or error})")
    try:
        return raw.decode("utf-8"), True, mode
    except UnicodeDecodeError:
        raise Refused(f"the {named} at {_shown_path(profile)} is not UTF-8 text")


# The only Profile text a change may touch, matched whole from the top: a run of
# blank lines, comment lines and plain assignments, one pattern per kind. A plain
# assignment is an optional `export`, `NAME=`, then one shell word made only of
# unquoted ordinary characters, backslash escapes, single-quoted and
# double-quoted text and `$NAME` or `${NAME}` references, then optionally blanks
# and a comment, then the line's end. Quoted text may run over lines. Backticks,
# `$(...)`, `$'...'` and every other `${...}` form are outside it, as is every
# other statement, so a Profile holding one is still listed, because a shell reads
# its values, but is never changed by this module: where such a value ends is not
# something this command guesses at, since a guess that runs on could swallow the
# lines below it. The match runs from the top of the file, so no line is ever
# skipped and taken for an assignment of its own. Each kind of word piece
# takes one character or one whole quoted piece, and the kinds start with
# different characters, so a faulty line cannot be split between pieces in
# exponentially many ways while the match tries and backs off: an unquoted
# `$NAME` is followed by a character that cannot continue the name, and a
# backslash outside quotes is followed by a character on the same line, so a
# line ending in a backslash is not taken for an assignment. A `#` starts a
# trailing comment only after a blank; without one it is an ordinary
# character of the value, as a shell reads it, so `x#c` stays a value and a
# second statement after it on the same line is refused.
_NAME = r"[A-Za-z_][A-Za-z0-9_]*"
_EXPANSION = r"\$(?:%s(?![A-Za-z0-9_])|{%s})" % (_NAME, _NAME)
_SINGLE_QUOTED = r"'[^']*'"
_DOUBLE_QUOTED = r'"(?:[^"$`\\]|%s|\\.)*"' % _EXPANSION
_ORDINARY = r"[^ \t\r\n'\"\\$`;|&<>()]"
_ESCAPE = r"\\[^\r\n]"
_WORD = r"(?:%s|%s|%s|%s|%s)*" % (_ORDINARY, _ESCAPE, _EXPANSION, _SINGLE_QUOTED, _DOUBLE_QUOTED)
_LINE_END = r"(?:\r\n|\n|\Z)"
_BLANK_LINE = re.compile(r"[ \t]*" + _LINE_END)
_COMMENT_LINE = re.compile(r"[ \t]*#[^\r\n]*" + _LINE_END)
_PLAIN_ASSIGNMENT = re.compile(
    r"(?P<prefix>[ \t]*(?:export[ \t]+)?)(?P<key>%s)=(?P<word>%s)(?P<suffix>[ \t]+#[^\r\n]*|[ \t]*)(?P<ending>%s)"
    % (_NAME, _WORD, _LINE_END),
    re.DOTALL,
)


def _plain_assignments(content, name, profile):
    """Every plain assignment in the Profile text, in the order they stand.

    Each record holds the assignment's key, its prefix (leading blanks and any
    `export`), what follows its value (kept, without trailing blanks, when the
    value changes), its line ending, and the span it covers from its first
    byte to the end of that ending: the span a change replaces or removes.
    The whole text must match as blank lines, comment lines and plain
    assignments, or the first line that does not is refused in one plain
    sentence naming that line and saying to change the setting in the file by
    hand, with nothing changed.
    """
    found = []
    position = 0
    while position < len(content):
        matched = _BLANK_LINE.match(content, position) or _COMMENT_LINE.match(content, position)
        if matched is None:
            matched = _PLAIN_ASSIGNMENT.match(content, position)
            if matched is None:
                line = content.count("\n", 0, position) + 1
                raise Refused(
                    f"the Profile at {_shown_path(profile)} has a line {line} that is not a blank line, a comment or a plain assignment, so change {name} in the file by hand"
                )
            found.append({
                "key": matched.group("key"),
                "prefix": matched.group("prefix"),
                "suffix": matched.group("suffix").rstrip(" \t"),
                "ending": matched.group("ending"),
                "start": position,
                "end": matched.end(),
            })
        position = matched.end()
    return found


def _splice(content, splices):
    """`content` with each (start, end, replacement) span replaced, in order.

    Every byte outside the spans is the content's own, taken directly, so a
    change can neither reformat another line nor lose one.
    """
    pieces = []
    at = 0
    for start, end, replacement in splices:
        pieces.append(content[at:start])
        pieces.append(replacement)
        at = end
    pieces.append(content[at:])
    return "".join(pieces)


def _changed_assignment(key, canonical, prefix, suffix, ending):
    """One assignment holding a new value, with its prefix and trailing comment kept.

    A CRLF ending with no comment after the value becomes a plain newline, because a
    shell sourcing the file would otherwise read the carriage return as part of the new
    value; a line with a comment keeps its ending, since the comment runs to the end of
    the line either way.
    """
    if ending == "\r\n" and "#" not in suffix:
        ending = "\n"
    return f"{prefix}{key}={_shell_word(canonical)}{suffix}{ending}"


def _added_assignment(content, key, canonical):
    """What a file with no assignment for the key gains at its end, on its own line."""
    return ("" if not content or content.endswith("\n") else "\n") + f"{key}={_shell_word(canonical)}\n"


def _rewritten(content, entry, canonical, profile):
    """The Profile's text with one setting's assignment changed, and its spans.

    Returns the rewritten text and the spans it replaced in the old text, for
    `_checked` to compare bytes against. A change to a new value replaces the
    last assignment for the key (the one a shell sourcing the file keeps),
    whole, on one line that keeps its prefix and a trailing comment; a change
    to the default removes every assignment for the key; a key with no
    assignment gains one at the end, on its own line. The line ending is part
    of the changed assignment (see `_changed_assignment`).
    """
    key = entry["key"]
    assignments = [one for one in _plain_assignments(content, entry["name"], profile) if one["key"] == key]
    if canonical == _default(entry):
        splices = [(one["start"], one["end"], "") for one in assignments]
    elif assignments:
        last = assignments[-1]
        replacement = _changed_assignment(key, canonical, last["prefix"], last["suffix"], last["ending"])
        splices = [(last["start"], last["end"], replacement)]
    else:
        splices = [(len(content), len(content), _added_assignment(content, key, canonical))]
    return _splice(content, splices), splices


def _write_atomic(profile, content, mode, existed, named="Profile"):
    """Replaces a shell file by rename. `profile` is the resolved path the caller passes,
    so a symlinked file is written through to the file it points at. `named` says what the
    file is in a refusal."""
    import tempfile

    directory = os.path.dirname(profile)
    # Replacing the file by rename would not notice a file nobody may write, so a
    # read-only file is refused here instead of silently rewritten past its mode.
    if existed and not os.access(profile, os.W_OK):
        raise Refused(f"could not write the {named} at {_shown_path(profile)} ({os.strerror(errno.EACCES)})")
    try:
        descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=".profile.", suffix=".tmp")
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as handle:
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(temporary, mode)
            os.replace(temporary, profile)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
    except OSError as error:
        raise Refused(f"could not write the {named} at {_shown_path(profile)} ({error.strerror or error})")


def _project_value_rewrite(content, target, canonical):
    """A project's settings file text with one key's own value written, or taken away.

    Only this key's own plain assignment lines are touched, one physical line at a time:
    the project's file holds other keys in whatever form setup and hand edits left them,
    and every such line stands as it was whether or not it is a plain assignment — the
    file is never sourced or executed to change one line in it. A target line in any
    stranger form is left standing and the new line goes at the end, where a shell
    sourcing the file keeps it last. A canonical value of None removes every plain
    assignment for the key.
    """
    lines = content.splitlines(keepends=True)
    assignments = []
    for index, line in enumerate(lines):
        matched = _PLAIN_ASSIGNMENT.match(line)
        if matched and matched.group("key") == target:
            assignments.append((index, matched))
    if canonical is None:
        removed = {index for index, _matched in assignments}
        return "".join(line for index, line in enumerate(lines) if index not in removed)
    if assignments:
        index, last = assignments[-1]
        lines[index] = _changed_assignment(
            target, canonical, last.group("prefix"), last.group("suffix").rstrip(" \t"), last.group("ending")
        )
        return "".join(lines)
    return content + _added_assignment(content, target, canonical)


def _check_project_rewrite(main, setting, canonical):
    """The rewritten settings-file text for one project's own value, checked by reading
    it back: the reader the settings list and a landing's own value use must leave the
    intended value, or the change is refused with nothing written. Reading the text back
    — never sourcing the file — keeps a hand-written line elsewhere in it, however
    unparsable as shell, from refusing or running under a change to this one key.
    Returns (resolved path, old text, new text, existed, mode)."""
    target = setting["project_key"]
    path = _project_settings_file(main)
    resolved = os.path.realpath(path)
    if os.path.exists(resolved) and not os.access(resolved, os.W_OK):
        raise Refused(f"could not write the {_PROJECT_FILE} at {_shown_path(resolved)} ({os.strerror(errno.EACCES)})")
    content, existed, mode = _read_profile(resolved, _PROJECT_FILE)
    updated = _project_value_rewrite(content, target, canonical)
    expected = canonical or ""
    if (value_in_text(updated, target) or "") != expected:
        raise Refused(f"changing {target} in the {_PROJECT_FILE} at {_shown_path(resolved)} would not leave it at the new value")
    return resolved, content, updated, existed, mode


def _keep_out_of_git(main):
    """Keeps a project's settings file out of git, as `setup_project` in scripts/install.sh does:
    one line, added once, in the exclude file of the git folder every worktree shares, so that
    no `.gitignore` changes and the checkout stays clean."""
    status, common = git_at(main, "rev-parse", "--path-format=absolute", "--git-common-dir", timeout=10)
    if status != 0 or not common:
        raise Refused(f"could not find the git folder of {_shown_path(main)}, so its settings file cannot be kept out of git")
    exclude = os.path.join(common, "info", "exclude")
    try:
        os.makedirs(os.path.dirname(exclude), exist_ok=True)
        with open(exclude, "a+", encoding="utf-8", errors="surrogateescape") as handle:
            handle.seek(0)
            held = handle.read()
            if ".archon/.env" not in held.splitlines():
                handle.write(("\n" if held and not held.endswith("\n") else "") + ".archon/.env\n")
    except OSError as error:
        raise Refused(f"could not write {_shown_path(exclude)} ({error.strerror or error})")


def _write_project_value(main, setting, canonical):
    """Writes a project's own value, or takes it away, in its main checkout's settings file.

    A canonical value of None removes every assignment for the project's key. Only that
    key's assignment changes: every other line and comment stays as it was, the rewritten
    text is read back and checked against the intended value before it replaces the file,
    and the write is a rename through any link the file stands behind. The folder itself is
    locked meanwhile, so two changes at once do not lose each other and no lock file is left
    in the project. Taking a value away
    from a project with no settings file changes nothing and makes none; writing one makes
    the `.archon` folder when it is missing, so a project never set up for the Factory gains
    its first settings file here, kept out of git. The one writer of a project's own values: `factory
    settings ... --here` and the landing `factory publish` writes both come through it.
    """
    path = _project_settings_file(main)
    folder = os.path.dirname(path)
    if canonical is None and not (os.path.exists(path) or os.path.islink(path)):
        return
    try:
        os.makedirs(folder, exist_ok=True)
        lock = os.open(folder, os.O_RDONLY)
    except OSError as error:
        raise Refused(f"could not write the {_PROJECT_FILE} at {_shown_path(path)} ({error.strerror or error})")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        resolved, content, updated, existed, mode = _check_project_rewrite(main, setting, canonical)
        if canonical is not None:
            _keep_out_of_git(main)
        if updated != content:
            _write_atomic(resolved, updated, mode, existed, _PROJECT_FILE)
    finally:
        os.close(lock)


def _sourced_from_text(text, profile):
    """Every key's value a Profile text would leave, sourced from a scratch file beside
    the Profile it would replace."""
    import tempfile

    descriptor, temporary = tempfile.mkstemp(dir=os.path.dirname(profile), prefix=".profile-check.", suffix=".tmp")
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="") as handle:
            handle.write(text)
        return _sourced_values(temporary, profile)
    finally:
        try:
            os.unlink(temporary)
        except OSError:
            pass


def _moved_settings(setting, old_values, new_values):
    """Settings other than the changed one whose value in use moved with the change.

    Another line may refer to the changed setting (`LIBRARY=$ARCHON_HOME/workflows`),
    so its expanded value moves when the setting it names changes. That is what
    the file says, not a reason to refuse: the caller names each such setting
    with its old and new value.
    """
    moved = []
    for other in SETTINGS:
        if other["key"] == setting["key"]:
            continue
        old_value = _in_use_value(other, old_values)
        new_value = _in_use_value(other, new_values)
        if old_value != new_value:
            moved.append((other, old_value, new_value))
    return moved


def _checked(setting, canonical, content, updated, splices, profile):
    """The rewritten Profile is refused unless everything outside the changed
    spans is byte for byte as it was, it parses, and sourcing it leaves the
    intended value for the changed key. Returns the values the rewritten
    Profile would leave.

    The byte comparison is direct, on the spans in the old text and the
    rewritten text, never through the pattern that matched them, so a rewrite
    that reformed or lost a line outside its spans is caught here, before the
    rename. Other settings are protected by their text standing unchanged,
    not by their expanded values, because a value that moves only by referring
    to the changed setting is the file working as written; `_moved_settings`
    reports those moves instead.
    """
    at_old = 0
    at_new = 0
    for start, end, replacement in splices:
        before = content[at_old:start]
        if updated[at_new : at_new + len(before)] != before or updated[at_new + len(before) : at_new + len(before) + len(replacement)] != replacement:
            raise Refused(f"changing {setting['name']} would also change another line in the Profile")
        at_new += len(before) + len(replacement)
        at_old = end
    if updated[at_new:] != content[at_old:]:
        raise Refused(f"changing {setting['name']} would also change another line in the Profile")
    try:
        new_values = _sourced_from_text(updated, profile)
    except OSError:
        raise Refused(f"the changed Profile for {setting['name']} could not be checked before writing it")
    expected = _default(setting) if canonical == "" else canonical
    if _in_use_value(setting, new_values) != expected:
        raise Refused(f"changing {setting['name']} would not leave it at the new value in the Profile")
    return new_values


@contextlib.contextmanager
def _locked(profile):
    """Holds the lock beside the Profile, so two changes serialize."""
    try:
        os.makedirs(os.path.dirname(profile), exist_ok=True)
        lock = open(profile + ".lock", "a+")
    except OSError as error:
        raise Refused(f"could not write the Profile at {_shown_path(profile)} ({error.strerror or error})")
    try:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        lock.close()


def _change(key, canonical):
    """Writes one setting's canonical value.

    Returns the old and new value in use for the changed setting, and each
    other setting whose value moved with it (see `_moved_settings`) as
    (entry, old value, new value) tuples. A change that lands notes its new
    value as the setting's last good value; a refused change notes nothing.

    The read, the rewrite, the check and the write hold an exclusive lock on a lock
    file beside the Profile, so two changes at once serialize instead of losing
    each other, and the write itself is a rename over the Profile, so no reader
    sees half a file. The Profile path is resolved first, so a symlinked Profile
    is read, locked and written through to the file it points at.
    """
    setting = entry(key)
    profile = os.path.realpath(profile_path())
    with _locked(profile):
        content, existed, mode = _read_profile(profile)
        old_values = _sourced_values(profile)
        # The old value reported is the value in use, so a mistyped line
        # reports its last good value (or its default), as a reading would.
        # `_sourced_values` above still refuses a Profile the shell cannot
        # parse, so no change is ever made to one.
        old, _, _ = _resolve_setting(setting, old_values.get(setting["key"]), _read_last_good(), profile)
        updated, splices = _rewritten(content, setting, canonical, profile)
        moved = []
        # The check also runs when the rewrite left the text as it was but the
        # value in use is not the canonical one, so a change the writer could
        # not make is refused instead of reported as made.
        if updated != content or canonical != old:
            new_values = _checked(setting, canonical, content, updated, splices, profile)
            moved = _moved_settings(setting, old_values, new_values)
            if updated != content:
                _write_atomic(profile, updated, mode, existed)
        _note_last_good({setting["key"]: canonical})
    return old, canonical, moved


def set_value(key, value):
    """Sets one setting to an allowed value.

    Returns the old and new value in use, and each other setting whose value
    moved with it; see `_change`.

    A set that lands on the entry's default removes the key's line, exactly as
    returning the setting to its default does.
    """
    return _change(key, _canonical(entry(key), value))


def reset_value(key):
    """Returns one setting to its default, removing its line.

    Returns the old and new value in use, and each other setting whose value
    moved with it; see `_change`.
    """
    return _change(key, _default(entry(key)))


def _check_change(key, canonical):
    """Refuses where writing `canonical` would be refused, writing nothing.

    The read, rewrite and check `_change` runs under its lock, without the
    write or the noting of the last good value: the same Profile refusals, in
    the same words, before anything else has moved for the change.
    """
    setting = entry(key)
    profile = os.path.realpath(profile_path())
    with _locked(profile):
        content, _existed, _mode = _read_profile(profile)
        old_values = _sourced_values(profile)
        old, _, _ = _resolve_setting(setting, old_values.get(setting["key"]), _read_last_good(), profile)
        updated, splices = _rewritten(content, setting, canonical, profile)
        if updated != content or canonical != old:
            _checked(setting, canonical, content, updated, splices, profile)


def _change_with_door(key, canonical):
    """Writes one setting, opening or closing the assistant door where it is that setting.

    The one change path `factory settings` and the status page's Settings screen
    both go through, so the door cannot be opened or closed by changing its
    setting in one place and silently not in the other. Returns `_change`'s
    (old, new, moved) beside the door lines to print, none for any other
    setting. Turning PLAIN_WORDS on likewise notes in plain.py, after the write, that the
    layer has been shown, so the status page's switch stands after a later off. The write
    is checked before the door moves, so a Profile that cannot be written refuses with the
    door unmoved. A refused opening likewise writes nothing. A refused closing does record
    `no` before
    refusing: the person's wish to shut the door is the setting, and leaving
    it `yes` would make the next install open the door he asked to close.
    The closing's own refusal names what it left standing and, only where
    its job file still stands, says the next install retries it. Where the
    write still refuses after the door moved, an opening is closed again
    (and a closing that fails there is named beside the writing refusal),
    but a closing is left closed — a door the person asked shut is never
    reopened to undo a writing failure, and the refusal says the setting
    was not written.
    """
    if key != "ASSISTANT_DOOR":
        old, new, moved = _change(key, canonical)
        if key == "PLAIN_WORDS" and new == "on":
            # Loaded where it is used, because plain.py reads this module for the setting's
            # value. Noting is best effort there: a marker that cannot stand never refuses
            # the change the person asked for.
            from factory_core import plain as plain_module

            plain_module.note_shown()
        return old, new, moved, []
    _check_change(key, canonical)
    from factory_core.door import control as door_control

    opening = canonical == "yes"
    try:
        lines = door_control.open_door() if opening else door_control.close_door()
    except door_control.Refused as error:
        # A door refusal may end in a command with no full stop; the setting
        # sentence stands as its own, never run onto that command.
        ended = str(error).endswith(".")
        setting_words = " The setting was not changed." if opening else " The setting is recorded no."
        if opening:
            raise DoorRefused(f"{error}{'' if ended else '.'}{setting_words}")
        try:
            _change(key, canonical)
        except Refused as write_error:
            raise DoorRefused(f"{error}{'' if ended else '.'} The setting also could not be recorded ({write_error}), so it stands as it was.")
        raise DoorRefused(f"{error}{'' if ended else '.'}{setting_words}")
    try:
        old, new, moved = _change(key, canonical)
    except Refused as write_error:
        if not opening:
            raise DoorRefused(f"{write_error}; but the door was closed all the same and the setting was not written, so it still reads as it did")
        try:
            door_control.close_door()
        except door_control.Refused as close_error:
            raise DoorRefused(f"{write_error}; but the door it opened could not be closed again ({close_error})")
        raise
    return old, new, moved, lines


def change_value(key, value):
    """Sets one setting as `set_value` does, acting on the assistant door where it is that setting.

    Returns (old, new, moved, door_lines); see `_change_with_door`.
    """
    return _change_with_door(key, _canonical(entry(key), value))


def change_default(key):
    """Returns one setting to its default as `reset_value` does, door included as above."""
    return _change_with_door(key, _default(entry(key)))


def _scan_line(line, in_single, in_double):
    """(in_single, in_double, continues) after one physical line of a shell value: a
    comment after a blank ends the scan, a backslash outside single quotes escapes the
    next character, and a line ending in such a backslash continues the value."""
    text = line.rstrip("\r\n")
    index = 0
    continues = False
    while index < len(text):
        char = text[index]
        if in_single:
            if char == "'":
                in_single = False
        elif in_double:
            if char == "\\":
                continues = index == len(text) - 1
                index += 1
            elif char == '"':
                in_double = False
        elif char == "'":
            in_single = True
        elif char == '"':
            in_double = True
        elif char == "\\":
            continues = index == len(text) - 1
            index += 1
        elif char == "#" and (index == 0 or text[index - 1] in " \t"):
            break
        index += 1
    return in_single, in_double, continues and not in_single


def _assignment_spans(content, keys):
    """Every assignment to one of `keys` that starts a line, as (start, end, prefix): the
    span runs from its line's start through every line its quoted value runs over, and the
    prefix is what stands before the key (leading blanks and any export). A commented line
    is no assignment. Unlike `_plain_assignments`, it passes over any other statement."""
    lines = content.splitlines(keepends=True)
    spans = []
    start = index = 0
    while index < len(lines):
        match = re.match(r"([ \t]*(?:export[ \t]+)?)(%s)=" % _NAME, lines[index])
        if match is None or match.group(2) not in keys:
            start += len(lines[index])
            index += 1
            continue
        end = start
        in_single = in_double = False
        continues = True
        while index < len(lines) and (in_single or in_double or continues):
            in_single, in_double, continues = _scan_line(lines[index], in_single, in_double)
            end += len(lines[index])
            index += 1
        spans.append((start, end, match.group(1)))
        start = end
    return spans


def _commented(span):
    """An assignment span as comment lines: a # at the start of every physical line of
    it, so a value quoted over several lines leaves no live line behind."""
    body = span.removesuffix("\n")
    return "\n".join("#" + line for line in body.split("\n")) + span[len(body):]


def replace_old_keys(profile, old_keys, key, value_from):
    """Puts `key` in the place of the keys it replaces: every assignment of `old_keys` is
    left as comment lines, and `key` is written as `value_from(values)`, where values are
    what the Profile holds for `key` and the old keys. A Profile assigning no old key is
    not touched. Unlike a change of one setting, this takes a Profile holding any shell
    statement, because install must move such a Profile over too: only assignments that
    start a line are touched, and every other byte stays. The Profile is locked, and
    written through a symlink to the file it points at, as a change is."""
    profile = os.path.realpath(profile)
    if not os.path.isfile(profile):
        return
    with _locked(profile):
        content, existed, mode = _read_profile(profile)
        old = _assignment_spans(content, old_keys)
        if not old:
            return
        word = _shell_word(value_from(profile_values(profile, [key, *old_keys])))
        splices = [(start, end, _commented(content[start:end])) for start, end, _prefix in old]
        assigned = _assignment_spans(content, [key])
        if assigned:
            start, end, prefix = assigned[-1]
            ending = "\n" if content[start:end].endswith("\n") else ""
            splices.append((start, end, f"{prefix}{key}={word}{ending}"))
        else:
            added = ("" if content.endswith("\n") else "\n") + f"{key}={word}\n"
            splices.append((len(content), len(content), added))
        _write_atomic(profile, _splice(content, sorted(splices)), mode, existed)


# The keys a new Profile sets rather than only shows, because a person changes them first.
_SET_IN_A_NEW_PROFILE = {
    "PM_MODEL", "EM_MODEL", "EO_MODEL", "GM_MODEL", "BOARD_PORT", "CHAINS", "CLAUDE", "PROJECTS_DIR", "PARTS",
    "ADDONS", "PHONE", "LANDING", "FULL_CHECKS", "MAX_RUNS", "MAX_PROJECTS", "PRIORITY_FLOOR",
    "WATCHDOG", "TIDYING", "PLAIN_WORDS", "GM_PEER", "SPEC_REVIEW", "PROTECTED_TARGETS", "ARCHON_HOME", "LIBRARY",
}


def shipped_profile():
    """The Profile a new Mac starts with, written from the settings list, so each setting is
    described in one place. config/profile in the repo is this text, and a test holds it so."""
    lines = [
        "# This Mac's Factory settings, read as a shell file. Written from the list in",
        "# factory_core/settings.py. `factory settings` shows every one with its value and what it takes,",
        "# and `factory settings <KEY> <value>` changes one; editing this file by hand works as well. A line",
        "# with a value that is not allowed is ignored for the last good one, with a warning. An update never",
        "# touches this file.",
    ]
    group = ""
    for setting in SETTINGS:
        if setting["group"] != group:
            group = setting["group"]
            lines += ["", f"# --- {group} ---"]
        default = setting["default"].replace("~/", "$HOME/", 1) if setting["default"].startswith("~/") else setting["default"]
        shown = "" if setting["key"] in _SET_IN_A_NEW_PROFILE else "#"
        lines += ["", *textwrap.wrap(f"{setting['name']}. {setting['description']} It takes {allowed_words(setting)}.", 100, initial_indent="# ", subsequent_indent="# ", break_long_words=False, break_on_hyphens=False), f"{shown}{setting['key']}={default}"]
    return "\n".join(lines) + "\n"
