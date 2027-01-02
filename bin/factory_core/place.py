"""Where this Mac keeps the Factory: its folders and the links into them, its settings module, the whole-file state a daily program keeps, and the words each command is used with."""
import json
import os
import pwd
import re
import subprocess
import sys


# The folder the Factory's commands stand in, beside this package.
BIN = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))


# The folder whose paths last from version to version. The programs run from their own version's folder
# (scripts/install-version), so whatever outlives the call, such as a Manager it starts, is named through
# this one, which leads to the version in use. A checkout is its own.
OWN_FOLDER = os.path.dirname(BIN)
LASTING_FOLDER = (
    os.path.dirname(os.path.dirname(OWN_FOLDER))
    if os.path.islink(os.path.join(os.path.dirname(OWN_FOLDER), "in-use")) else OWN_FOLDER
)


def kept_records(path):
    """The records a state file at `path` holds, or an empty map when it cannot be read."""
    try:
        with open(path, encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    return held if isinstance(held, dict) else {}


def write_records(path, held):
    """Writes a state file whole, so a run stopped midway loses no record already kept."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".new", "w", encoding="utf8") as handle:
        json.dump(held, handle, indent=1)
        handle.write("\n")
    os.replace(path + ".new", path)


def skipped(program, project, reason):
    """Names one project a program could not deal with, so its output says which and why."""
    print(f"{program}: skipped {project}: {reason}", file=sys.stderr)


def lead_link(link, target):
    """Has a link lead to its target, by a rename, so no moment has none."""
    new = link + ".new"
    if os.path.lexists(new):
        # A move that was cut short left it.
        os.unlink(new)
    if os.path.islink(link) and os.readlink(link) == target:
        return
    os.symlink(target, new)
    os.replace(new, link)


# Every Profile value comes through factory_core/settings.py, which also names the
# Profile's path (fac-as77.145.2, fac-as77.145.3, fac-as77.145.11).



# The Factory root install puts this Mac's copies under. It holds the copy of scripts/install.sh
# that sets up one project, which `factory new` runs for the project it makes (fac-amz.4).
FACTORY_ROOT = os.path.join(os.path.expanduser("~"), ".local", "share", "factory")


# The demo folder install makes for the demos a Human gate shows, named in every
# project's .archon/.env as FACTORY_DEMOS. It stands in for a project set up before that
# key existed, so a gate's demo is still found (fac-3mz.7).
FACTORY_DEMOS = os.path.join(FACTORY_ROOT, "demos")


# The guided setup's command on a Mac with no clone: the setup step in the installed
# release tree, which install keeps (fac-y6zb.1). Refusals that need the person to
# connect GitHub name this command, never a path in a repo the Mac does not keep.
SETUP_COMMAND = os.path.join(FACTORY_ROOT, "release", "scripts", "setup")


# The guided setup's model step, as the person types it: the command a Manager's warning
# and a finished update name when a Factory role has no model on this Mac, so the next
# step is words for the person, never a file written for Managers (fac-as77.139.5).
SETUP_MODELS_COMMAND = "~/.local/share/factory/release/scripts/setup models --yes"


# Each factory verb: the module of factory_core/ that answers it, the function there, how it is
# used and what it is for. `factory --help` and a verb's own mistakes print their usage from this
# one table (verb_usage), so the two cannot drift apart (fac-as77.179.10).
VERBS = {
    "ask": ("asks", "ask", "<bead id> <kind> [--replace] <question> | <bead id> grilling [--replace] --round | <bead id> landing [--replace] [--change <address or branch>] <question>", "put an Ask on a Bead"),
    "answer": ("answers", "answer", "[--ask <ask id>] <ask> <words> | [--ask <ask id>] --yes|--no <ask> [<words>] | [--ask <ask id>] <bead id> --answers | [--ask <ask id>] <run id> approve|reject <words>", "record the Human's answer"),
    "acted": ("asks", "acted", '[--all] <bead id> [--close "<reason>"]', "mark an answer acted on"),
    "asks": ("asks", "asks", "[--json] [--open] [--gates] [--project <repo>]", "every open Ask on this Mac"),
    "quiet": ("quiet", "quiet", "--project <repo>", "whether a turn's end may stay quiet"),
    "out-of-work": ("waking", "out_of_work", "--project <repo>", "say when a project has nothing left to do"),
    "stuck": ("waking", "stuck", "<words>", "say what outside itself this project waits on"),
    "runs": ("runs", "runs", "[--json]", "the Runs going on this Mac, and the starts that wait"),
    "unqueue": ("runs", "unqueue", "<bead id>", "take a waiting start for a Bead out of the queue"),
    "managers": ("managers", "managers", "[--json]", "the Managers running, how each is, and on which model"),
    "restart": ("managers", "restart", "<label>|--all [<why>]", "ask Managers to restart themselves once quiet"),
    "epic": ("epics", "epic", "--on <branch> | <id> [<field>] | <id> approve|is-approved <head> --on <base> | <id> move-approval <old> <new> --on <base>", "an Epic's branch, approval and state"),
    "place": ("projects", "place", "<epic id> <P0-P4> [--first | --after <epic id>]", "put an Epic at its place in a level, on the Human's word"),
    "wake": ("waking", "wake", "[--dry-run | <project>...]", "set the next projects going, or the ones named"),
    "pause": ("upkeep", "pause", '["<why>"]', "start no new Run and wake no project"),
    "resume": ("upkeep", "resume", "", "let Runs start again and set the next projects going"),
    "upkeep": ("upkeep", "upkeep", "[update|apply|cancel]", "installs, done beside the Runs that are going"),
    "news": ("news", "news", "[--reader <name>] [--peek] [--json]", "what happened since you were last caught up"),
    "follow-up": ("followups", "follow_up", '"<title>" --in <days>d | "<title>" --on <YYYY-MM-DD>', "make a follow-up to bring up on a later day"),
    "motion": ("waking", "motion", "[--json]", "which projects are going, and how many places are free"),
    "roadmap": ("projects", "roadmap", "[--json]", "the projects in the person's order"),
    "floor": ("projects", "floor", "[<priority>|none]", "show or set the lowest priority the Factory wakes"),
    "settings": ("settings_command", "settings", "[--json] [<key> [<value>|--default] [--here]]", "show or change this Mac's settings"),
    "plain": ("plain", "plain", "[--of <bead id> | --plan <epic id> | --mode | --gate <bead id> <question> | --reply [--pane <agent name>] [--kept] | --worker <file>]", "what plain words were kept for a question or a plan, a closing reply reworded, and the plain-words setting"),
    "words": ("plain", "words", "[--json] [--know <word> | --explain <word>]", "the insider words that came up most, and mark one known or to be explained"),
    "land": ("landing", "land", "<epic id> [--onto <branch>] | --promote [--release <version>]", "land an Epic, or move develop onto main"),
    "live": ("live", "live", "[--json] [<bead or epic id>]", "how far landed work has travelled on this Mac and the other Mac"),
    "new": ("making", "new", "<name>", "make a project"),
    "develop": ("making", "develop", "[<name>]", "give a project its develop branch"),
    "publish": ("making", "publish", "[<name>]", "move a project made on this Mac to GitHub"),
    "version": ("release", "version", "", "which version this Mac runs"),
    "update": ("upkeep", "update", "[--extensions]", "bring this Mac to the newest release"),
    "release": ("release", "release", "<version>", "cut a release from main and bring the other Mac to it"),
    "gm-send": ("gm_link", "gm_send", '"<line>" [files...]', "send a line to the other Mac's GM"),
    "gm-reply": ("door.messages", "gm_reply", '<id> "<words>"', "keep the GM's reply to a message the person sent through his assistant"),
    "mail": ("mail", "mail", '"<note>" <file>...', "mail files to the person's own address, and to nobody else"),
    "sessions": ("record", "sessions", "[--all] [--run <run id>]... [--json]", "what every running agent is on"),
    "costs": ("record", "costs", "[--days <n>] [--by epic|role|project|login|model]... [--json]", "what the model calls came to at list price"),
    "guides": ("record", "guides", "[--days <n>] [--json]", "which playbooks and guides each recent build's builder opened"),
}


def verb_usage(verb):
    """One verb's usage line, exactly as `factory <verb> --help` prints it first."""
    return f"usage: factory {verb} {VERBS[verb][2]}".rstrip()


# What stands after KEY= on one line: a quoted value or a bare one, and a comment after either.
_WRITTEN_VALUE = re.compile(r"""(?:(?P<quote>["'])(?P<quoted>.*)(?P=quote)|(?P<bare>.*?))(?:\s+#.*)?""")


def _quoted_before_comment(rest):
    """A quoted value a comment follows, read to its own closing quote mark, or None.

    The pattern above is greedy, so a comment holding the same quote mark (`"ask" # was "self"`)
    ran the value to the comment's last quote mark. This scan ends a quoted value at its first
    closing quote mark where a comment follows it, whatever quote marks the comment holds, as a
    shell reads it: in double quotes an escaped quote mark is not the end, and in single quotes
    a backslash is an ordinary character. Every other line is left to the pattern, so a value
    holding an escaped quote mark, or a # inside its quotes, reads exactly as it did.
    """
    if not rest or rest[0] not in "\"'":
        return None
    quote = rest[0]
    index = 1
    while index < len(rest):
        if quote == '"' and rest[index] == "\\":
            index += 2
            continue
        if rest[index] == quote:
            return rest[1:index] if re.fullmatch(r"\s+#.*", rest[index + 1 :]) else None
        index += 1
    return None


def value_in_text(text, key):
    """The value a KEY=value text names for the key, or None where no line names it, and "" where
    the line is there but empty.

    People write these files by hand too, so a line may be indented or carry an `export`, the
    last line for the key wins as it does in a shell that sources the file, and quotes around
    the value and a comment after it are no part of it: a quoted value a comment follows ends
    at its own closing quote mark, whatever quote marks the comment holds. A bare value of
    several words is kept whole, though a shell would stop at the first.
    """
    found = None
    assignment = re.compile(r"(?:export\s+)?" + re.escape(key) + r"=(.*)")
    for line in text.splitlines():
        assigned = assignment.fullmatch(line.strip())
        if assigned:
            rest = assigned.group(1)
            quoted = _quoted_before_comment(rest)
            if quoted is not None:
                found = quoted
            else:
                written = _WRITTEN_VALUE.fullmatch(rest)
                found = written["quoted"] if written["quote"] else written["bare"].strip()
    return found


def file_value_with_trouble(path, key):
    """One value from a project's KEY=value file as `(value, trouble)`: the value `file_value`
    reads, or None where no line names the key or the file is absent, and why the file could
    not be read — the operating system's reason — where it is there and cannot be, else None.
    A missing file is no trouble. A byte that is not UTF-8, in a comment say, hides none of
    the file's other lines."""
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            return value_in_text(handle.read(), key), None
    except FileNotFoundError:
        return None, None
    except OSError as error:
        return None, error.strerror or str(error)


def file_value(path, key):
    """One value from a project's KEY=value file, such as its .archon/.env, as `value_in_text`
    reads it, or None where the file is absent or cannot be read.

    The Profile is not read here: its values come through the settings module
    (fac-as77.145.2), which reads the file as a shell sourcing it would leave it.
    """
    return file_value_with_trouble(path, key)[0]


def login_shell_path(timeout=None):
    """The PATH the person's login shell prints, or None when it cannot be asked or prints none.

    The shell is the caller's SHELL, or the one the person's account names when the caller
    has none (a screen started by launchd may carry neither a full PATH nor a SHELL). It is
    asked as a login shell, interactive as well, because most people put Homebrew on PATH in
    the file only an interactive shell reads. Its answer is read only from the line the
    question marks, so anything the shell prints while starting cannot be mistaken for the
    PATH; a shell that prints no marked line answers nothing, because an unmarked last line
    is any text the shell printed, not a PATH anyone asked for. Fish joins its PATH list
    itself, so it is asked in its own words. Undecodable bytes in what the shell prints are
    replaced rather than raising, so stray rc output cannot crash the gate answer. `timeout`,
    where a caller gives it, is the seconds the shell may take: a caller counting its own
    seconds bounds the shell by what is left of them, and one already spent asks nothing.
    """
    shell = os.environ.get("SHELL")
    if not shell:
        try:
            shell = pwd.getpwuid(os.getuid()).pw_shell or None
        except (KeyError, OSError):
            shell = None
    if timeout is not None and timeout <= 0:
        return None
    if not shell or not os.path.isabs(shell) or not os.path.exists(shell):
        return None
    marker = "FACTORY-PATH:"
    path_question = (
        f"echo {marker}(string join : $PATH)"
        if os.path.basename(shell) == "fish"
        else f'printf "\\n{marker}%s\\n" "$PATH"'
    )
    try:
        shell_answer = subprocess.run(
            [shell, "-ilc", path_question],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=10 if timeout is None else timeout,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if shell_answer.returncode != 0:
        return None
    for line in shell_answer.stdout.splitlines():
        line = line.strip()
        if line.startswith(marker):
            return line[len(marker) :] or None
    return None


def adopt_person_path(timeout=None):
    """Puts the person's full PATH on this process, so a gate answer starts Archon with it.

    A resumed Run inherits the PATH of the process that answered its gate, and a screen
    started by launchd carries only the bare PATH launchd gives, which holds no Homebrew
    folder: the landing then dies on `npm: command not found` for a check that never ran
    (fac-mre8.40). When the login shell answers, its PATH comes first in its own order, so
    the person's tools win over the system's: a launchd screen's /usr/bin holds Apple's own
    python3, git and make, which would shadow the Homebrew ones the person's shell uses.
    Behind it come any folders the caller had that the login shell lacks. When the login
    shell cannot be asked, the caller's PATH stands as it was. Each folder appears once.
    """
    folders = []
    from_login_shell = login_shell_path(timeout=timeout)
    if from_login_shell:
        folders.extend(from_login_shell.split(":"))
    folders.extend(os.environ.get("PATH", "").split(":"))
    seen = set()
    ordered = []
    for folder in folders:
        if folder and folder not in seen:
            seen.add(folder)
            ordered.append(folder)
    os.environ["PATH"] = ":".join(ordered)
