"""Plain words: the one caller of the rewriter that words a message for the person.

`factory plain` is this module's face for a shell or TypeScript caller, and the Factory's own
programs call it in-process. It runs the one rewriter program, `plain-voice-reword` (the sister
package pi-plain-voice-uqs.1 builds it; nothing here calls a model any other way or holds a
prompt for it), through `run_bounded` in factory_core/reads.py — 8 seconds in the call, 60
seconds in the background on record, so the study also sees how long the slow ones would have
taken (one over 8 counts there as one he would have got unreworded); each is shortened for
tests through FACTORY_PLAIN_TIMEOUT_SECONDS and FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS —
hands it the message's parts, its
background and the passages that must come back unchanged, keeps the result, and answers lookups.
The rewriter reads one JSON object on standard input (`parts`, names to texts; `background`,
a text that may be empty; `keep`, exact passages) and prints one (`parts` with the same names,
`reason`, empty when reworded, `tokens` with `input` and `output` or null where unknown, and
`model`, the model that read the message, which is kept with the version).
Exit 0 is reworded, 2 an input it cannot read, 3 a rewrite its own check refused and 4 a model
it could not reach or that gave nothing; on 3 and 4 its parts hold the originals.

The switch is the setting PLAIN_WORDS (factory_core/settings.py), read again for every message,
so a change counts at the next one with no restart. `off`, the default, sends nothing and starts
nothing. `on` rewrites in the call and keeps the result. `record` makes and keeps the same
result in the background — this module starts `factory plain --worker <file>` detached and
returns at once — while every lookup answers with the original and no mark, so no screen,
question file or mail has a rule of its own for record. Only this module knows the difference.
Whether the layer has ever been shown is noted here too, so the status page keeps its plain
words switch standing after the setting goes back to `off`: the first turning on — through
`factory settings`, through the page, or by hand in the Profile, and a rewrite kept under
`on` — stands a `shown` marker beside the kept files, which the clearing of old kept files
never takes (`has_been_shown`). Before that marker stands, and while the setting is not
`on`, no screen says the layer was ever shown.

A screen's lookup (`shown_for`) never waits for a model. While a rewrite is running its
marker file stands, from the rewrite's first moment until its kept file is written: a
lookup that finds it shows the original with no mark and starts nothing, so no reader
starts a second rewrite of a question already being reworded, and none presents one still
being reworded as failed. A waiting question with no version kept and none running starts
its rewrite in the background at that lookup, so one put before the setting was turned on
gets its version with no restart anywhere; a marker or a waiting request file older than
its rewrite's limit plus the stopping grace is a dead start's, judged stale at the lookup
and started again.

What is kept stands in one small file for each message and the Bead it was put on, under
`plain/` in the Factory's own folder, named by that Bead and the SHA-256 of the message's
readable text with Markdown marks and runs of spaces taken out (by the hash alone where a
message has no Bead), so the same words however spaced or marked up keep one file for their
Bead, and the same words on two Beads keep a file each and share nothing — which quoted
words are his depends on the Bead. Putting a question again rewords it again and replaces
its file, and the later asking's version is the one that stays, whichever rewrite ends
last: each keeping carries the moment its question was put, and a rewrite that ends
after a later asking's version was kept does not replace it. Beside the two texts it holds
the Bead and kind, the setting it ran under, the moment, the seconds it took, how it
ended, the tokens used where the rewriter gave them, the model where it named one, and
whether the background could be read (`background_read`; a background bd could not answer for
is missing, never read as none). The endings are `reworded`, `absent` (no rewriter could be
found or started), `too slow`, `refused` (exit 3), `empty` (exit 4, a model that could not be
reached or gave nothing, or exit 0 with a part missing or empty) and `unreadable` (anything
else that printed nothing readable, or an answer that could not be decoded or kept); on
every ending but `reworded` the kept plain text is the
original. Where finding the rewriter, the person's PATH or reading the background took
the time, the kept reason says how long finding and gathering took and how long the
rewriter had, instead of blaming the rewriter. Files older
than 60 days go after a rewrite is kept, except one whose own question still waits — a
labelled Ask by its `waiting-on-human` label, a gate question (which carries no label,
Archon's queue holding the gate) while its own recorded answer does not stand after it:
the gate's answer (`approved gate Run ...` / `rejected gate Run ...`, as answers.py writes
it) answers it wherever it stands, behind a later question included, and no other answer does.
A file whose Bead cannot be read stays rather than going by a guess, and a background worker
takes its request file away as soon as it has read it, so a worker
killed halfway leaves no copy of its text behind; one whose worker never ran goes at
the next keeping once it is older than the background limit.

A plain question goes out as one part, `question`. A round goes out part by part under names
that keep each card's place — `heading`, then for each question `q<number>_title`, `q<number>_text`
(only where it has text) and `q<number>_recommended` — and is put back together with
factory_core/asks.py's own `round_text`, so the kept version is the readable text in the same
shape. The background is chosen here alone. For a Bead it is the Bead's description and the
Problem Statement and Solution parts of its Epic's Spec, the two parts sharing 3,500
characters between their texts so a short one leaves its rest to the other; for an Epic
itself, those two parts of its own Spec. For the release question — a landing question on
a project's root Bead — it is those two parts, at most 3,500 characters for each, of
every Epic the question carries onto main, so his version can say what each piece does
for him; a landing question on any other Bead keeps that Bead's background as above.
A quoted passage is handed over as `keep`, exact
as quoted, only where it stands — whatever the spaces and line ends, and with a full stop
or a comma an agent put inside the quotation marks taken off it for the comparison — in one
of the person's recorded answers on that Bead or its Epic; an insider word an agent put in
quotes is in no answer and is reworded like any other word.

A text with no Bead of its own — the news of a release and of a stuck project, a GM's
reply to his assistant, a mailed note — goes through this same caller as one part by
`reword_text`, made where the text is written and kept by its hash alone, and a reader
reads it back with `shown_for_text`, which answers nothing off `on` so no reader has a
rule of its own for record. The news feed itself keeps the original text, as it always
did; his version stands only in the kept file and in what a reader on `on` is shown.

The names of Epics and of the pieces being built on the status page go through it too, by
`name_shown`, from the page's own server (factory_core/page/names.py). Off sends nothing.
Otherwise a name with no reworded version kept for it and its Bead is queued to be reworded
in this process, at most three at a time, and once however often it is asked for meanwhile;
no caller waits. A name whose rewrite ended any other way than reworded stands as written
and is queued again only a day after that kept ending. A changed name is another text, so it
is reworded afresh. Only `on` answers his version, so on record the page shows today's names.

A demo goes through it too. skills/record-demo/slideshow hands its three lines and captions
as one call's parts (`reword_parts`, kept as one message), and `factory plain --gate <bead id>
<question>` prints what a demo's Run waits with: his version on `on`, the question with
" (Not reworded)" behind it where none could be made, and the question as written otherwise.
Archon holds only that printed text, so a lookup also finds a Bead's kept version by his
version of it, or by the marked original, and answers with what was written, under every
setting. `--gate` also notes, whatever the setting, which question the Bead's latest gate
opened with, in `plain/<bead>.gate`; nothing is sent for that. That gate is what he was
shown, whenever and by whom its version was made, so `--of` prints its version and no
earlier demo's, unless a later question was asked; the note and the version stay while no
answer to a gate stands after the gate opened.

A closing reply goes through this same caller. `factory plain --reply [--pane <agent name>]`
takes the whole reply on standard input — the sister package's drawing in a pane hands it
over (pi-plain-voice-uqs.1 draws it; this module only answers) — or, with no pane name, one
of the person's own pi sessions, which gets no background and has every code span, code
block and file path outside code in the rest handed over to keep, because he was told only
the closing reply goes out and that file names and commands stay. The pane name is a Manager's
label, resolved through the Managers' record (`factory_core/managers.py`): an Epic agent's
reply takes the Problem Statement and Solution parts of its Epic's Spec as background, a
Project Manager's its project's root Bead description, and a name no record knows gets none,
like the person's own sessions. A passage of the reply that already has a kept version —
one or more whole blocks of it, a block being what blank lines part, word for word the
same once Markdown marks and runs of spaces are taken out, as a question standing on the
status page often is — comes back in that version and is never sent again; words inside a
block that also holds something else are not searched for a kept version and go with the
block whole:
only a passage on a Bead of that agent's Epic, or of its project where it has no Epic (for a
session of his own, of the project its folder stands in), is reused, so the same words on
two Beads never share a version. His own quoted words in the rest are handed to the
rewriter to keep where they stand in his recorded answers on that Epic or a Bead under
it — read, with the parent chain themselves, in the one export of that project's Beads
the background also comes from, bounded by the same deadline as the rewriter; where
that read does not answer, every quoted passage is handed over instead. The rest goes to
the rewriter part by part, each part a run of whole blocks between two reused passages,
and is kept beside the whole reply and that
version's model in one file named by the reply's hash alone, like a message with no
Bead. The answer is one JSON object — `setting`, `text` and `reason` — printed with
exit 0: on `on`, `text` is the whole reply to draw, his version or, where the rest
could not be reworded, the original with `reason` one plain sentence saying why (the
detailed wording stays in the kept file; a reused passage still stands in its kept
version). The answer is printed at the limit, counted from this command's own start
with a small margin for the start before that count and for the printing, and a rewriter
cut off at the limit is left standing until the answer is printed and its process group
is ended afterwards, so a rewriter slow to stop costs him nothing and the rewriter keeps
its whole time; the clearing of old files runs after the answer is printed. On `record`
it returns at once with `text` null and the rewrite goes on in the background, through
the same `--worker` as a question, so the study sees closing
replies too; on `off` nothing is sent and `text` is null. An empty reply or a wrong
argument ends at 2 with nothing printed, and the drawing then leaves the reply as it
stands. With `--kept` it answers from kept versions only and never calls the rewriter, for
a pane drawing its old replies again: on `on`, a reply wholly in a kept version — whole,
as a kept reply, or made only of kept passages — comes back in that version with an empty
reason, and a reply with nothing in a kept version comes back as the original with an empty
reason, also where a kept reply file says its rewrite failed; where only a part is in a kept
version, the rest stands as written and `reason` says why — the plain sentence for the
ending in this reply's kept file where that file's rewrite failed, and otherwise one
sentence saying the rest was not put into plain words. On `record` and `off`, its `text`
is null.

The rewriter is found first on PATH, then in a package folder a pi folder's `settings.json`
names by a local path (relative to that folder, as pi records it), then in the installed
packages of the Managers', the Runs' and the person's own pi folders (a
`bin/plain-voice-reword` inside a package folder, or the `node_modules/.bin` link npm
makes), because pi puts no package command on PATH. One function,
`rewriter_command`, says where it is or that it is absent; `factory settings` asks it too. It
is started under the environment `_rewriter_env` builds — the person's own PATH adopted ahead
of the caller's, the Factory's commands folder and `~/.local/bin` behind it, and the
Managers' `PI_CODING_AGENT_DIR` — whoever calls, a pane, the page's server or a login job.
Ending it at the limit asks its whole process group to stop first, so it can end its own pi,
and kills the group after two seconds (reads.py's `process_group`).

`factory words` is the person's list of insider words, read and marked through the package's
own `plain-voice-words` beside the rewriter, found by that same one finder. With no argument
the package prints `{"words": [...]}`, most often reworded first and `[]` where none is
recorded: each word, how often it was reworded, how often it was kept, the person's mark
(`known`, `explain`, or null where unmarked, which counts as explained), when it last came
up, and up to three examples. `--know <word>` and `--explain <word>` set the mark in that
record — where the rewriter reads it from the next message on, so nothing here hands a mark
over — and print that one item. `factory words` adds `in_glossary` to each item: whether
the word is a term the Factory glossary defines, a bold term in the `GLOSSARY.md` beside the
installed Factory. A record the package cannot read or write ends it at exit 1 with the
reason on standard error, and this command passes that reason on and ends with an error;
an answer that never arrived (the package missing, silent past its limit, or printing
nothing readable) is the same error, never an empty list.

    factory plain --of <bead id>   what was kept for the question he was last shown on that Bead
    factory plain --plan <epic id> the reworded plan kept for the Epic's plan as it reads now;
                                   ends with an error where none is
    factory plain --mode           {"setting": ...} and nothing else, for the sister package
    factory plain --gate <bead id> <question>
                                   the words a demo's Run waits with, as above
    factory plain --reply [--pane <agent name>] [--kept]
                                   a closing reply on standard input, reworded as above
    factory plain --worker <file>  the background half of record: removes its request file
                                   once read, rewrites and keeps it; not for people to run
    factory words [--json]         the insider words, most often reworded first
    factory words --know <word>    mark a word known, in the package's own record
    factory words --explain <word> mark a word always explained, in that same record

`factory ask` calls `reword_before_writing` before a question is written, whoever asked it,
and `reword_plan` once a question to approve a plan (`spec-review`) is written: on `on` and
`record` alike the plan is read and reworded in the background, with the long limit, as four
parts — what is wrong today, what he gets, what was decided and what
is left out — and kept like a question, under the Bead and the hash of the plan as written, so a
changed plan has no version until it is asked about again. The Bead is never written. Only
`on` gives a screen anything (`plan_for`).
"""
import fcntl
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from factory_core import settings as settings_module
from factory_core.epics import BeadRecordUnreadable, ancestor_records, epics_carried_readable
from factory_core.place import BIN, FACTORY_ROOT, LASTING_FOLDER, adopt_person_path, verb_usage
from factory_core.projects import main_checkout
from factory_core.reads import _PROCESS_STARTED_AT, AskReadLimits, GROUP_TERM_GRACE_SECONDS, _deadline_seconds_from_env, bd_json, end_process_group, run_bounded

COMMAND = "plain-voice-reword"
WORDS_COMMAND = "plain-voice-words"

FOLDER = os.path.join(FACTORY_ROOT, "plain")

# How long one rewrite may run in the call, in the background on record, and how much of an
# Epic's Spec rides along as background. The words record is a local file the package reads
# or writes itself, so its command runs under the foreground seconds too.
FOREGROUND_SECONDS = 8
BACKGROUND_SECONDS = 60
BACKGROUND_PER_EPIC = 3500

# What a closing reply's limit is counted back by, for the command's start before the
# process's own start-count in reads.py and for printing the answer: reads.py keeps the
# same margin between its quiet deadline and the kill that ends its command.
_REPLY_START_MARGIN_SECONDS = 0.35

# Behind a demo's question as written, which Archon shows as one bare text with no mark of its own.
_NOT_REWORDED_SUFFIX = " (Not reworded)"

KEPT_FOR = timedelta(days=60)

# How many names are reworded at the same moment, so a first look at a long list does not
# start dozens of calls, and how long a name that could not be reworded is left alone.
_NAMES_AT_ONCE = 3
_NAME_RETRY_AFTER = timedelta(days=1)
_NAME_POOL = ThreadPoolExecutor(max_workers=_NAMES_AT_ONCE)  # starts no thread until used
_NAMES_QUEUED = set()
_NAMES_LOCK = threading.Lock()

# The Markdown marks taken out before a text is hashed, so bold type and spacing alone
# never make a second kept file for the same Bead's words.
_MARKDOWN_MARKS = re.compile(r"[*`_#>]")

# The four headings of a reworded plan, each with the parts the rewriter is sent for it and the
# line that stands over a part. Those lines are added here, so no rewrite can drop or blur which
# decisions were made without asking him.
_PLAN_HEADINGS = (
    ("What is wrong today", (("problem", ""),)),
    ("What you get", (("solution", ""),)),
    ("What was decided", (("decided", "In the plan, your decisions and the planner's:"), ("unasked", "Decided without asking you:"))),
    ("What is left out", (("left_out", ""),)),
)

# Quoted passages in a message, straight or curly double quotes, over as many lines as
# the passage runs to; whether one is the person's own is judged against his answers.
_QUOTED = (re.compile(r'"([^"]+)"'), re.compile(r"“([^”]+)”"))

# Code in a person's own closing reply, read the way Markdown reads it: a fence is opened
# and closed by runs of the same character, the closing run at least as long as the opening
# one and alone on its line, and a code span is closed by a run of exactly its opening
# length. Outside code, one pattern searched in the text finds the file paths to keep:
# a run starting with /, ~/, ./, ../ or $NAME/, a name with an ending such as .md with
# or without folders before it, or names joined by slashes that stand in the session's
# folder. It ends where its ending ends, so the :main, ::test_x, #L12, :12-14, ’s or |x|
# after a path is not part of it, and characters paths carry in real life — @, brackets,
# accented letters, a leading $HOME, a parenthesised segment such as (group) — are in it.
# A single word without an ending is never a path, whatever stands on the disk, so
# Tests and Docs at a sentence's start are ordinary words however their folders stand.
_FENCE_OPEN = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_FENCE_CLOSE = re.compile(r"^ {0,3}(`{3,}|~{3,})[ \t]*$")
_PATH_SEGMENT = r"(?:\[[\w.\-]+\](?=/)|\([\w.\-]+\)(?=/)|[\w@.+\-]+)"
_PATH_EXTENSION = r"\.(?:[a-z][a-z0-9]{0,9}|[A-Z][A-Z0-9]{1,9})(?![A-Za-z0-9])"
_PATH = re.compile(
    rf"(?<![\w/$~.@+\-])(?:(?:~|\.\.?|\$[A-Za-z_]\w*)?/{_PATH_SEGMENT}(?:/{_PATH_SEGMENT})*/?"
    rf"|(?:{_PATH_SEGMENT}/)*[\w@.+\-]*{_PATH_EXTENSION}|{_PATH_SEGMENT}(?:/{_PATH_SEGMENT})+/?)"
)
_PATH_ANCHOR = re.compile(r"(?:~|\.\.?|\$[A-Za-z_]\w*)?/")
# One letter, a dot, repeated — e.g, i.e, p.m, U.S — is an abbreviation, not a name
# with an ending; the dot is the literal dot, so main.c and foo.h are names.
_ABBREVIATION = re.compile(r"(?:\w\.)+\w")


def mode():
    """The PLAIN_WORDS setting in use, read afresh: a change counts at the next message."""
    return settings_module.get_value("PLAIN_WORDS")


_SHOWN_PATH = os.path.join(FOLDER, "shown")


def note_shown():
    """Notes that the plain words layer has been shown, standing its marker beside the kept files.

    The marker is not a kept file — no `.json` ending, so clearing old kept files never reads
    or removes it — and noting it is best effort: a rewrite or a setting change that cannot
    stand it still counts, and the next reading of the setting catches the standing `on`.
    """
    try:
        if not os.path.exists(_SHOWN_PATH):
            _write(_SHOWN_PATH, {"mode": "on", "at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    except (OSError, ValueError):
        pass


def has_been_shown():
    """Whether the layer has ever been shown: its marker stands, or the setting stands on now.

    The standing `on` is noted as it is read, so an `on` written by hand in the Profile — no
    Factory program changed it — keeps the status page's switch standing when it later goes
    off, all the same as an `on` any program wrote.
    """
    if os.path.exists(_SHOWN_PATH):
        return True
    if mode() == "on":
        note_shown()
        return True
    return False


def _limit_seconds(running_mode):
    """How long one package call may run: one rewrite 60 seconds in the background on record
    and 8 in the call on on, and the words command 8 seconds, each shortened for tests
    through its own environment name."""
    if running_mode == "record":
        return _deadline_seconds_from_env("FACTORY_PLAIN_BACKGROUND_TIMEOUT_SECONDS", BACKGROUND_SECONDS)
    return _deadline_seconds_from_env("FACTORY_PLAIN_TIMEOUT_SECONDS", FOREGROUND_SECONDS)


def _pi_folders():
    """The pi folders this Mac loads packages in: the Managers', the Runs', the person's own."""
    return (
        os.path.join(FACTORY_ROOT, "pm-agent"),
        os.path.join(FACTORY_ROOT, "pi-agent"),
        os.path.join(os.path.expanduser("~"), ".pi", "agent"),
    )


def _local_package_folders():
    """The package folders pi folders' settings.json name by a local path, as pi resolves them.

    A package installed from a local folder (a local checkout the Profile chose, named in
    ADDONS and written into settings.json by install) stands in no git or npm folder to glob;
    pi loads it from the path its settings name, relative paths against the pi folder that
    records them. addons.py's one reading of a source says which entries are local and
    resolves them (imported here, because every factory command would pay for addons).
    """
    from factory_core.addons import resolve_local, read_source

    folders = []
    for pi_folder in _pi_folders():
        try:
            with open(os.path.join(pi_folder, "settings.json"), encoding="utf8") as handle:
                settings = json.load(handle)
        except (OSError, ValueError):
            continue
        packages = settings.get("packages") if isinstance(settings, dict) else None
        if not isinstance(packages, list):
            continue
        for item in packages:
            source = item.get("source") if isinstance(item, dict) else item
            if not isinstance(source, str):
                continue
            reading = read_source(source)
            if reading.kind == "local":
                folders.append(resolve_local(reading.name, pi_folder))
    return folders


def _package_command(name):
    """Where one of the package's programs is, or None where no installed package holds it.

    PATH first, then a package folder a pi folder's settings.json names by a local path,
    then the packages install laid down in the pi folders: a git package's own `bin/`
    folder and an npm package's, and the `.bin` link npm makes for a package command.
    The one finder for both programs, so neither is searched for in a second way.
    """
    found = shutil.which(name)
    if found:
        return found
    for folder in _local_package_folders():
        candidate = os.path.join(folder, "bin", name)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    patterns = (
        os.path.join("git", "*", "*", "*", "bin", name),
        os.path.join("npm", "node_modules", "*", "bin", name),
        os.path.join("npm", "node_modules", "@*", "*", "bin", name),
        os.path.join("npm", "node_modules", ".bin", name),
    )
    for folder in _pi_folders():
        for pattern in patterns:
            for candidate in sorted(glob.glob(os.path.join(folder, pattern))):
                if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
                    return candidate
    return None


def rewriter_command():
    """Where the rewriter is, or None where no installed package holds it."""
    return _package_command(COMMAND)


def words_command():
    """Where the package's word record program is, or None where the package is missing."""
    return _package_command(WORDS_COMMAND)


def _rewriter_env(seconds=None):
    """The environment the rewriter runs under, whoever calls this module.

    The person's own PATH is adopted ahead of the caller's (place.adopt_person_path: their
    login shell's folders first), so a caller started by launchd with only its bare PATH
    still gives the rewriter a pi to run. Behind the caller's folders come the Factory's
    own commands folder, holding the Factory's pi, and the person's `~/.local/bin`.
    `PI_CODING_AGENT_DIR` is the Managers' folder, whose linked login the rewriter's pi
    reads, whatever folder the caller itself runs under. `seconds`, where a caller counting
    its own seconds gives it, bounds asking the login shell: a shell slower than what is
    left of the caller's time is not asked, and the caller's own folders stand instead.
    """
    adopt_person_path(timeout=seconds)  # its PATH already stands once each, login folders first
    folders = [folder for folder in os.environ.get("PATH", "").split(":") if folder]
    for extra in (os.path.join(FACTORY_ROOT, "commands"), os.path.join(os.path.expanduser("~"), ".local", "bin")):
        if extra not in folders:
            folders.append(extra)
    env = dict(os.environ)
    env["PATH"] = ":".join(folders)
    env["PI_CODING_AGENT_DIR"] = os.path.join(FACTORY_ROOT, "pm-agent")
    return env



def _round_text(round_parts):
    """The readable text of a round, through asks.py's one wording of it (imported where it is
    used, because asks.py imports this module to record its questions)."""
    from factory_core.asks import round_text

    return round_text(round_parts)


def parts_for(question, round_parts=None):
    """A message as the named parts the rewriter rewords, each keeping its place."""
    if not round_parts:
        return {"question": question}
    parts = {}
    if round_parts.get("heading"):
        parts["heading"] = round_parts["heading"]
    for one in round_parts["questions"]:
        parts[f"q{one['number']}_title"] = one["title"]
        if one.get("text"):
            parts[f"q{one['number']}_text"] = one["text"]
        parts[f"q{one['number']}_recommended"] = one["recommended"]
    return parts


def _round_from_parts(round_parts, parts):
    """A round rebuilt from reworded parts: its numbers and order are the original's."""
    questions = []
    for one in round_parts["questions"]:
        questions.append({
            "number": one["number"],
            "title": parts.get(f"q{one['number']}_title", one["title"]),
            "text": parts.get(f"q{one['number']}_text", one.get("text", "")),
            "recommended": parts.get(f"q{one['number']}_recommended", one["recommended"]),
        })
    return {"heading": parts.get("heading", round_parts.get("heading", "")), "questions": questions}


def _readable(question, round_parts, parts):
    """A message's readable text from parts shaped as it was sent: the question, or its round made whole."""
    if not round_parts:
        # A demo's many lines are one message, read one after another.
        return parts["question"] if "question" in parts else "\n\n".join(parts.values())
    return _round_text(_round_from_parts(round_parts, parts))


def _normalized(text):
    """A text with Markdown marks and runs of spaces taken out, for naming its kept file."""
    return " ".join(_MARKDOWN_MARKS.sub("", text).split())


def _key(text):
    """The file name a text's kept version stands under."""
    return hashlib.sha256(_normalized(text).encode("utf8")).hexdigest()


def _kept_path(bead, text):
    """Where one Bead's kept version of a readable text stands: named by the Bead and the
    text's hash, by the hash alone where a message has no Bead."""
    key = _key(text)
    return os.path.join(FOLDER, f"{bead}-{key}.json" if bead else f"{key}.json")


def kept_for(bead, text):
    """What is kept for one Bead's readable text, or None where nothing is: the one lookup,
    by the Bead with the original text, so a version kept for another Bead is never handed
    out for this one.

    A Bead's version is also found by his version of it, or by the original with the mark
    behind it, which is what a screen holds where a demo's Run waits with either."""
    record = _load_kept(_kept_path(bead, text))
    if record is not None or not bead:
        return record
    if text.endswith(_NOT_REWORDED_SUFFIX):
        return _load_kept(_kept_path(bead, text[: -len(_NOT_REWORDED_SUFFIX)]))
    wanted = _normalized(text)
    for path in glob.glob(os.path.join(glob.escape(FOLDER), f"{glob.escape(bead)}-*.json")):
        record = _load_kept(path)
        if (
            record is not None
            and record.get("bead") == bead
            and record.get("ending") == "reworded"
            and _normalized(str(record.get("plain_question", ""))) == wanted
        ):
            return record
    return None


def _rewriting_path(bead, text):
    """Where the marker that a rewrite is running stands: named as its kept file is, without
    the `.json` ending, so clearing old kept files never reads it as a version."""
    key = _key(text)
    return os.path.join(FOLDER, f"{bead}-{key}.rewriting" if bead else f"{key}.rewriting")


def _mark_rewrite_started(bead, text, running_mode):
    """Stands the running marker for one rewrite, best effort: a rewrite that cannot stand
    one still runs, and its readers fall back to the kept file and the waiting request."""
    try:
        _write(_rewriting_path(bead, text), {"bead": bead, "mode": running_mode, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
    except (OSError, ValueError):
        pass


def _clear_rewrite_marker(bead, text):
    """Takes away the running marker once the kept file stands in its place."""
    try:
        os.unlink(_rewriting_path(bead, text))
    except (OSError, ValueError):
        pass


def _rewrite_in_progress(bead, text):
    """Whether a rewrite of this text on this Bead is still running, by its marker.

    A marker from a rewrite killed before it could clear its own is stale once its limit
    and the stopping grace have passed, and is taken away here rather than barring a fresh
    start for another minute.
    """
    path = _rewriting_path(bead, text)
    try:
        stamp = os.path.getmtime(path)
    except OSError:
        return False
    running_mode = "on"
    try:
        with open(path, encoding="utf8") as handle:
            marker = json.load(handle)
        if isinstance(marker, dict) and marker.get("mode") in ("on", "record"):
            running_mode = marker["mode"]
    except (OSError, ValueError):
        pass
    if time.time() - stamp <= _limit_seconds(running_mode) + GROUP_TERM_GRACE_SECONDS + 5:
        return True
    try:
        os.unlink(path)
    except OSError:
        pass
    return False


def _spawn_worker(payload, request):
    """Writes a rewrite request and starts its worker detached, returning at once."""
    os.makedirs(FOLDER, exist_ok=True)
    _write(request, payload)
    subprocess.Popen(
        [os.path.join(BIN, "factory"), "plain", "--worker", request],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        cwd=payload.get("repo") if os.path.isdir(payload.get("repo") or "") else None,
        start_new_session=True,
    )


def _waiting_request(bead, question):
    """Where a waiting question's background rewrite request stands, until its worker reads it."""
    return os.path.join(FOLDER, f"{bead or 'plain'}-{_key(question)}.waiting.request.json")


def _waiting_request_pending(bead, question):
    """Whether a waiting question's request file stands fresh: its worker has not read it yet
    or has only just been started, so a rewrite of it is on its way. One older than the
    foreground limit plus the stopping grace is a dead worker's, judged stale here."""
    try:
        age = time.time() - os.path.getmtime(_waiting_request(bead, question))
    except OSError:
        return False
    return age <= _limit_seconds("on") + GROUP_TERM_GRACE_SECONDS + 5


def _start_missing_rewrite(bead, kind, question, round_parts, repo):
    """Starts the background rewrite of a waiting question that has no kept version yet.

    Two files guard it, because the worker takes its request file away as soon as it has
    read it, before the model call: the request file, under a name only this question on
    this Bead can have, covers the start, and the running marker (see `_rewrite_in_progress`)
    covers the call itself, so reads that find either start no second worker for the same
    question. A request file older than the foreground limit plus the stopping grace is a
    dead worker's — killed before it read its request — and is written over with a fresh
    start rather than barring one. A failure to start it stops nothing: the reader shows
    the original, marked, as it would have done for a rewrite that had not finished.
    """
    if _rewrite_in_progress(bead, question):
        return False
    request = _waiting_request(bead, question)
    if _waiting_request_pending(bead, question):
        return False
    # Claimed exclusively, so two readings at the same moment cannot both start a worker:
    # the loser finds the claim standing and starts nothing. A stale request file standing
    # here is a dead worker's and is taken away for the claim to replace.
    try:
        os.makedirs(FOLDER, exist_ok=True)
        os.unlink(request)
    except OSError:
        pass
    try:
        os.close(os.open(request, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
    except OSError:
        return False
    try:
        _spawn_worker(
            {"bead": bead, "kind": kind, "question": question, "round": round_parts, "repo": repo or os.getcwd(), "mode": "on"},
            request,
        )
    except OSError:
        try:
            os.unlink(request)
        except OSError:
            pass
        return False
    return True


def shown_for(bead, question, round_parts=None, repo=None, kind=None, waiting=False):
    """What a screen shows for one written question, as the fields to merge into its Ask.

    Only `on` shows his version: `off` and `record` answer nothing here, so every screen,
    the JSON and the door show the question as written and carry no original fields, exactly
    as they did before. On `on` the returned fields carry the original beside the version to
    show: `question` and `round` hold his version in the shape they have today, `original`
    and `original_round` hold what was written, and `not_reworded` stands where his version
    is the original — a rewrite that ended any other way than reworded, or no version kept
    yet and none running. While a rewrite runs, the original stands with no mark and no
    second rewrite is started. A reader never waits for a model: a waiting question with
    no version kept is started in the background (`waiting`, where the caller knows the
    question still waits), so a question put before the setting was turned on gets its
    version with no restart anywhere.
    """
    if not question:
        return {}
    if mode() != "on":
        # Archon may still hold his version of a demo's question, or the marked original:
        # give back what was written.
        record = kept_for(bead, question)
        written = record.get("question") if record else None
        return {"question": written} if written and _key(written) != _key(question) else {}
    shown = {"original": question}
    if round_parts:
        shown["original_round"] = round_parts
    record = kept_for(bead, question)
    if record is None:
        # Still being reworded — its marker stands, its request file stands fresh, or this
        # very lookup starts it now: the original stands with no mark, never as a failure.
        if _rewrite_in_progress(bead, question) or _waiting_request_pending(bead, question):
            return shown
        if waiting and _start_missing_rewrite(bead, kind, question, round_parts, repo):
            return shown
        shown["not_reworded"] = True
        return shown
    written = record.get("question")
    if written and _key(written) != _key(question):
        # Found by his version or the marked original: show what was written.
        shown["original"] = shown["question"] = written
    if record.get("ending") == "reworded" and isinstance(record.get("plain_question"), str) and record.get("plain_question") and (not round_parts or isinstance(record.get("plain_round"), dict)):
        shown["question"] = record["plain_question"]
        if round_parts:
            shown["round"] = record["plain_round"]
        return shown
    shown["not_reworded"] = True
    return shown


def _sections(description):
    """A Spec's second-level parts: each heading's words to the text under it."""
    sections = {}
    name, lines = None, []
    for line in (description or "").split("\n"):
        heading = re.match(r"##\s+(.+?)\s*$", line)
        if heading:
            if name:
                sections[name] = "\n".join(lines).strip()
            name, lines = heading.group(1), []
        elif name:
            lines.append(line)
    if name:
        sections[name] = "\n".join(lines).strip()
    return sections


def _spec_parts(description):
    """The Problem Statement and Solution parts of a Spec, headed as they stand, or "" without them.

    Their texts together run to at most 3,500 characters: a part that would crowd the other
    out past the cap is cut, so both parts still stand in what is handed over, and a part
    shorter than its half hands the rest of its share to the other.
    """
    sections = _sections(description)
    problem = sections.get("Problem Statement") or sections.get("Problem")
    solution = sections.get("Solution")
    if problem and solution:
        # Each part keeps at least half the shared allowance where it has that much; a short
        # part hands its unused share to the longer one, whole where the two fit together.
        reserve = min(len(solution), BACKGROUND_PER_EPIC // 2)
        problem_budget = min(len(problem), BACKGROUND_PER_EPIC - reserve)
        solution_budget = min(len(solution), BACKGROUND_PER_EPIC - problem_budget)
        return f"## Problem Statement\n\n{problem[:problem_budget]}\n\n## Solution\n\n{solution[:solution_budget]}"
    if problem:
        return f"## Problem Statement\n\n{problem[:BACKGROUND_PER_EPIC]}"
    if solution:
        return f"## Solution\n\n{solution[:BACKGROUND_PER_EPIC]}"
    return ""


def _bead_and_epic(repo, bead, deadline):
    """A Bead's record, its Epic's and whether bd answered throughout the walk: the walk
    up the parent chain is epics.ancestor_records under the one deadline the caller
    gives, as it is everywhere else. A read bd could not answer (or the deadline passing)
    is missing, never none: the walk stops there and says so, and what was read before it
    broke stands beside that False rather than the rest being passed over as if empty."""
    record, epic, readable = None, None, True
    try:
        for found in ancestor_records(repo, bead, hard_deadline=deadline):
            if record is None:
                record = found
            if found.get("issue_type") == "epic":
                epic = found
                break
    except BeadRecordUnreadable:
        readable = False
    return record, epic, readable


def _background_from(record, epic):
    """The background text a Bead record and its Epic's record compose, read or not."""
    epic_parts = _spec_parts(epic.get("description") if epic else "")
    if record and record.get("issue_type") == "epic":
        return epic_parts
    bits = []
    if record and (record.get("description") or "").strip():
        bits.append(record["description"].strip())
    if epic_parts:
        bits.append(epic_parts)
    return "\n\n".join(bits)


def _epics_background(repo, epic_ids, deadline):
    """The Problem Statement and Solution parts of each named Epic's Spec, read under the
    one deadline, and whether bd could answer for every one of them.

    Each Epic's two parts share at most 3,500 characters between their texts, as
    `_spec_parts` gives them. An Epic bd could not answer for marks the whole background
    unread — missing, never read as none — beside the parts that were read.
    """
    bits, readable = [], True
    for epic_id in epic_ids:
        if not epic_id:
            continue
        record, epic, read = _bead_and_epic(repo, epic_id, deadline)
        if not read:
            readable = False
        held = epic or record
        if held:
            spec = _spec_parts(held.get("description") or "")
            if spec:
                bits.append(spec)
    return "\n\n".join(bits), readable


def _release_background(repo, deadline, fallback):
    """The background for a release question: both Spec parts of every Epic it carries.

    The Epics are the ones develop carries onto main (`epics.epics_carried_readable`,
    the one reading of that label), read under the one deadline the caller gives.
    Where that list could not be read the caller's own background stands beside a
    False, so the rewrite still runs and its kept file says the carried Epics were
    not read rather than none being carried.
    """
    try:
        carried = epics_carried_readable(repo, hard_deadline=deadline)
    except BeadRecordUnreadable:
        return fallback, False
    return _epics_background(repo, [epic_id for epic_id, _title in carried if epic_id], deadline)


def _collapsed(text):
    """A text with every run of spaces and line ends taken to one space."""
    return " ".join((text or "").split())


def _answer_words_on(repo, beads, deadline):
    """The person's recorded answer words on the Beads named, under the deadline.

    One reader: asks.py's `read_answer` over each Bead's comments, so no second reading of
    what an answer is stands here. None where bd could not answer for one of them within
    the deadline: an answer that never arrived is missing, never read as no answers, and
    the caller hands every quoted passage over rather than guess at his words.
    """
    if not repo:
        return None
    from factory_core.asks import bead_comments, comment_text, read_answer

    words = []
    for who in beads:
        comments = bead_comments(repo, who, hard_deadline=deadline)
        if comments is None:
            return None
        for comment in comments:
            answer = read_answer(comment_text(comment))
            if answer:
                words.append(answer.words)
    return words


def _own_answer_words(repo, bead, epic_id, deadline):
    """The person's recorded answer words on a Bead and its Epic, under the deadline."""
    return _answer_words_on(repo, list(dict.fromkeys(one for one in (bead, epic_id) if one)), deadline)


def _passages_to_keep(parts, answer_words):
    """The person's own quoted passages across a message's parts, exact as quoted, each exact
    spelling once and in order.

    A passage counts as his when it stands in one of his recorded answers, whatever the
    spaces and line ends: both sides are collapsed to single spaces before that comparison,
    and a full stop or a comma an agent put inside the quotation marks is taken off the
    passage for that comparison, so it does not make his words somebody else's. The passage
    handed over is the one as it stands in the message — full stop or comma and all,
    collapsed only for the comparison — so the same words quoted again with different line
    ends are handed over again in that spelling, because the rewriter is given exact
    passages and keeps only the spellings it is handed. A quoted passage in none of his answers — an insider word an
    agent put in quotes — is not kept. Where his answers could not be read at all
    (`answer_words` is None), every quoted passage is handed over: his own words are never
    reworded on a guess.
    """
    collapsed_answers = None if answer_words is None else [_collapsed(words) for words in answer_words]
    passages, seen = [], set()
    for text in parts.values():
        found = [match for pattern in _QUOTED for match in pattern.finditer(text)]
        for match in sorted(found, key=lambda one: one.start()):
            passage = match.group(1).strip()
            judged = _collapsed(passage).rstrip(".,")
            if judged and passage not in seen and (collapsed_answers is None or any(judged in answer for answer in collapsed_answers)):
                passages.append(passage)
                seen.add(passage)
    return passages


def _encodable(text):
    """Whether a text can be written as UTF-8: a model's reply can carry a lone surrogate
    (half an emoji, passed through as a lone-surrogate escape), which decodes in Python but cannot be kept."""
    try:
        text.encode("utf8")
    except (AttributeError, UnicodeEncodeError):
        return False
    return True


def _safe_reason(answer, fallback):
    """The reason an answer gives, where it is encodable text; the fallback where it is not."""
    reason = answer.get("reason") if isinstance(answer, dict) else None
    return reason if isinstance(reason, str) and reason and _encodable(reason) else fallback

def _found_paths(text, folder):
    """Where one pattern finds file paths in `text`, as (place, passage) in order.

    A find counts as a path where it starts with /, ~/, ./, ../ or $NAME/, where it
    ends with a name's ending, or where names joined by slashes stand in `folder`
    (the caller's own folder where none is given). A find made only of abbreviations
    such as e.g. is ordinary prose. Ordinary words joined by slashes — yes/no,
    and/or, read/write/execute, a date, $5/month — meet none of the three, so they
    are reworded like any other word and cannot refuse the whole reply.
    """
    found, seen = [], set()
    for match in _PATH.finditer(text):
        passage = match.group(0).rstrip(".-")
        if passage in seen:
            continue
        if all(_ABBREVIATION.fullmatch(segment.rstrip(".")) for segment in passage.split("/")):
            continue
        if (
            _PATH_ANCHOR.match(passage)
            or re.search(_PATH_EXTENSION + "$", passage)
            or ("/" in passage and os.path.exists(os.path.join(folder or "", passage)))
        ):
            seen.add(passage)
            found.append((match.start(), passage))
    return found


def _code_and_path_passages(parts, folder=None):
    """Every code span, code block and file path outside code in a message's parts, in order.

    A closing reply from one of the person's own pi sessions keeps these: he was told only
    the closing reply goes out, and that file names and commands stay. Code is read as
    Markdown reads it, at the patterns above: a fenced block matched fence to fence (its
    closing run the opening character, at least as long, alone on its line), an empty
    block handing nothing over, a fence that is never closed read as code to the end of
    the text, as Markdown reads it, and a span closed by a run of exactly its opening
    length — so a one-line triple-backtick span is a span, and a four-backtick block
    holding a three-backtick block is handed over whole. Lines merely indented, such as a
    list item's second paragraph, are prose and are not code. Outside code, one
    pattern searched in the text finds the file paths, against `folder` where
    standing there is what makes a slashed name a path. A code span and a code block are
    handed over as the passage inside them, each exact spelling once. A path inside code
    is in no passage of its own: the span or block holding it is handed over whole.
    """
    passages, seen = [], set()
    for text in parts.values():
        lines = text.split("\n")
        offsets, at = [], 0
        for line in lines:
            offsets.append(at)
            at += len(line) + 1
        found, ranges = [], []
        index = 0
        while index < len(lines):
            line = lines[index]
            opening = _FENCE_OPEN.match(line)
            if opening and not (opening.group(1)[0] == "`" and "`" in opening.group(2)):
                fence = opening.group(1)
                closing = None
                for candidate in range(index + 1, len(lines)):
                    match = _FENCE_CLOSE.match(lines[candidate])
                    run = match.group(1) if match else ""
                    if match and run[0] == fence[0] and len(run) >= len(fence):
                        closing = candidate
                        break
                if closing is None:
                    # Markdown reads a fence that is never closed as code to the end.
                    closing = len(lines)
                content = "\n".join(lines[index + 1:closing]).strip()
                if content:
                    found.append((offsets[index], content))
                end_at = offsets[closing] + len(lines[closing]) if closing < len(lines) else len(text)
                ranges.append((offsets[index], end_at))
                index = closing + 1
                continue
            index += 1
        ranges.sort()
        segments, segment_start = [], 0
        for start, end in ranges:
            if segment_start < start:
                segments.append((segment_start, start))
            segment_start = max(segment_start, end)
        if segment_start < len(text):
            segments.append((segment_start, len(text)))
        inline = []
        for segment_start, segment_end in segments:
            at = segment_start
            while at < segment_end:
                if text[at] != "`":
                    at += 1
                    continue
                run_end = at
                while run_end < segment_end and text[run_end] == "`":
                    run_end += 1
                run, close_at, close_end = run_end - at, None, None
                scan = run_end
                while scan < segment_end:
                    if text[scan] == "`":
                        scan_end = scan
                        while scan_end < segment_end and text[scan_end] == "`":
                            scan_end += 1
                        if scan_end - scan == run:
                            close_at, close_end = scan, scan_end
                            break
                        scan = scan_end
                    else:
                        scan += 1
                if close_at is None:
                    at = run_end
                    continue
                content = text[run_end:close_at].strip()
                if content:
                    found.append((at, content))
                    inline.append((at, close_end))
                at = close_end
        masked = list(text)
        for start, end in ranges + inline:
            for at in range(start, min(end, len(text))):
                if masked[at] != "\n":
                    masked[at] = " "
        found.extend(_found_paths("".join(masked), folder))
        for _at, passage in sorted(found):
            if passage not in seen:
                seen.add(passage)
                passages.append(passage)
    return passages


def _model(answer):
    """The model an answer names as having read the message, or None where it names none."""
    model = answer.get("model") if isinstance(answer, dict) else None
    return model if isinstance(model, str) and model.strip() and _encodable(model) else None


def _tokens(answer):
    """The tokens an answer counts, or None where it gives none a caller could read."""
    tokens = answer.get("tokens") if isinstance(answer, dict) else None
    if not isinstance(tokens, dict):
        return None
    counted = {}
    for name in ("input", "output"):
        value = tokens.get(name)
        if isinstance(value, bool) or not isinstance(value, int):
            return None
        counted[name] = value
    return counted


def _answered_parts(answer, parts):
    """The parts an answer carries for the names sent, every one a text, or None where it does not."""
    if not isinstance(answer, dict) or not isinstance(answer.get("parts"), dict):
        return None
    got = answer["parts"]
    if any(not isinstance(got.get(name), str) for name in parts):
        return None
    return {name: got[name] for name in parts}


def _latest_question(repo, bead, deadline):
    """The fields of a Bead's latest question, a gate's included, and whether bd could be
    read for it within the deadline: asks.py's one reader for the latest question of
    any kind. (Imported where it is used, because asks.py imports this module.)"""
    from factory_core.asks import latest_ask_occurrence

    fields, readable, _place, _count = latest_ask_occurrence(repo, bead, hard_deadline=deadline, include_gates=True)
    return fields, readable


def _moment(text):
    """A written moment as one to compare, one with no zone being this Mac's own time."""
    try:
        return datetime.fromisoformat(str(text).replace("Z", "+00:00")).astimezone()
    except ValueError:
        return None


def _gate_note(bead):
    """Where the question a Bead's latest demo gate opened with is noted (see `gate_question`)."""
    return os.path.join(FOLDER, f"{bead}.gate")


def _shown_question(bead, asked):
    """The question he was last shown on a Bead: its latest demo gate's, unless a question
    other than a gate's was asked since, and otherwise the latest Ask's."""
    gate = _load_kept(_gate_note(bead))
    if gate:
        since = _moment(asked.get("asked")) if asked and asked.get("kind") != "gate" else None
        put = _moment(gate.get("at"))
        # An Ask records its minute alone, so a gate put within that minute counts as later.
        if since is None or (put is not None and put >= since):
            return gate.get("question")
    return asked.get("question") if asked else None


def _still_waiting(record, deadline):
    """Whether a kept file's own question still waits on the Bead it was put on, so the file stays.

    A Bead whose labels or comments cannot be read within the deadline stays too: going
    by a guess would take a kept version the person is still to be shown. A gate question
    waits while it is unanswered: only its own recorded answer (`approved gate Run ...` /
    `rejected gate Run ...`, as answers.py writes it) answers it, wherever that stands —
    behind a later question included. An answer to another question, standing before the
    gate was asked or after it, does not answer the gate: the earlier question may still
    have been waiting when the gate was asked, and its answer then lands right after the
    gate in the comments. asks.py's readers and its answer shape say both.
    """
    bead, repo, kind = record.get("bead"), record.get("repo"), record.get("kind")
    question = record.get("question", "")
    if not bead or not repo or not os.path.isdir(repo):
        return False
    if kind == "gate":
        from factory_core.asks import bead_comments, comment_text, parse_gate_ask, read_answer

        def answers_a_gate(comment):
            answer = read_answer(comment_text(comment))
            return bool(answer and answer.words.startswith(("approved gate Run ", "rejected gate Run ")))

        comments = bead_comments(repo, bead, hard_deadline=deadline)
        if comments is None:
            return True
        opened = _load_kept(_gate_note(bead))
        if opened and _normalized(str(opened.get("question", ""))) == _normalized(question):
            # The Run writes no comment of its question, so the answer is dated against its opening.
            put = _moment(opened.get("at"))
            return not any(
                answers_a_gate(comment) and (answered := _moment(comment.get("created_at"))) and put and answered >= put.replace(microsecond=0)
                for comment in comments
            )
        place = None
        for index, comment in enumerate(comments):
            fields = parse_gate_ask(comment_text(comment))
            if fields and _normalized(fields["question"]) == _normalized(question):
                place = index
        if place is None:
            return False
        return not any(answers_a_gate(later) for later in comments[place + 1 :])
    labels = bd_json("-C", repo, "label", "list", bead, "--json", hard_deadline=deadline)
    if not isinstance(labels, list):
        return True
    from factory_core.asks import LABEL

    return LABEL in labels


def _prune(deadline):
    """Takes away kept files older than 60 days, except one whose question still waits.
    Every bd read taken here runs to the one deadline given; called only after a rewrite
    is kept, so no read here can cost that rewrite its time."""
    try:
        names = os.listdir(FOLDER)
    except OSError:
        return
    cutoff = datetime.now(timezone.utc) - KEPT_FOR
    # A request file is read by its worker at once and the rewrite behind it cannot outlast
    # the background limit, so one older than that limit is a dead worker's copy of a whole
    # question and goes at the next keeping, not after sixty days.
    request_cutoff = datetime.now(timezone.utc) - timedelta(seconds=_limit_seconds("record"))
    for name in names:
        if name.endswith(".request.json") or name.endswith(".rewriting"):
            try:
                if datetime.fromtimestamp(os.path.getmtime(os.path.join(FOLDER, name)), timezone.utc) < request_cutoff:
                    os.unlink(os.path.join(FOLDER, name))
            except OSError:
                pass
            continue
        if not name.endswith((".json", ".gate")):
            continue
        path = os.path.join(FOLDER, name)
        try:
            with open(path, encoding="utf8") as handle:
                record = json.load(handle)
            stamp = datetime.fromisoformat(str(record.get("at", "")).replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=timezone.utc)
        except (OSError, ValueError):
            continue
        if stamp >= cutoff or _still_waiting(record, deadline):
            continue
        try:
            os.unlink(path)
        except OSError:
            pass


def _write(path, data):
    """One JSON file written whole by a rename, so no reader sees half of it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    temporary = f"{path}.tmp-{os.getpid()}"
    with open(temporary, "w", encoding="utf8") as handle:
        handle.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    os.replace(temporary, path)


def _load_kept(path):
    """The kept record at `path`, or None where no readable record stands there."""
    try:
        with open(path, encoding="utf8") as handle:
            kept = json.load(handle)
    except (OSError, ValueError):
        return None
    return kept if isinstance(kept, dict) else None


def _asked_at(payload):
    """The moment a question was put, carried in its payload from the asking.

    A question put again in quick succession gets a later moment than the asking before
    it, in whichever process the asking ran, and a worker request written before this
    field existed is asked now, in the process that picks it up.
    """
    asked = payload.get("asked_at") if isinstance(payload, dict) else None
    if isinstance(asked, str) and asked:
        return asked
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def _keep_latest_question(path, record):
    """Keeps one question's record unless a later asking's version already stands there.

    The later asking's version stays, whichever rewrite ends last: under one lock on the
    keeping, a record whose asking moment is no later than the moment in the file standing
    at `path` is not written over it.
    """
    asked_at = str(record.get("asked_at") or "")
    os.makedirs(FOLDER, exist_ok=True)
    with open(os.path.join(FOLDER, ".keeping.lock"), "a+", encoding="utf8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        existing = _load_kept(path)
        if asked_at and existing and str(existing.get("asked_at") or "") >= asked_at:
            return
        _write(path, record)


def _background_time_reason(limit, took, had=None):
    """Why a rewrite was too slow, in seconds the study can count: how long finding the
    rewriter and the person's PATH and gathering the background took, and how long the
    rewriter had of the limit that was left to it."""
    if had is None:
        return f"reading the background took {took:g} seconds and used up the {limit:g}, so the rewriter was never started"
    return f"no answer within the {had:g} seconds left to it (reading the background took {took:g} of the {limit:g})"


def _call_rewriter(parts, background, keep, command, env, deadline, limit, gathering_started, left_running=None):
    """One call of the rewriter on `parts`, to the one deadline the caller set.

    Hands it the parts, the background and the passages to keep, and answers how the call
    ended — `reworded`, `absent`, `too slow`, `refused`, `empty` or `unreadable`, in the
    words the module's head gives them — with the plain parts (the originals on every
    ending but `reworded`), the reason in words already written for the kept file, the
    tokens and model where the rewriter named them, and the seconds the call itself took.
    Where gathering the background used the time, the reason says how long it took and how
    long the rewriter had, instead of blaming the rewriter. The one place a question and a
    closing reply run the rewriter, so neither grows a second ending of its own. Given a
    list as `left_running`, a rewriter cut off at the deadline is left standing in it for
    the caller to end after answering its reader (a closing reply's foreground caller).
    """
    plain_parts = dict(parts)
    ending, reason, tokens, seconds, model = "absent", "", None, 0.0, None
    preparation_started = gathering_started
    if command is None:
        reason = f"{COMMAND} is not installed on this Mac"
    elif time.monotonic() >= deadline:
        ending = "too slow"
        reason = _background_time_reason(limit, round(time.monotonic() - preparation_started, 3))
    else:
        request = json.dumps({"parts": parts, "background": background, "keep": keep})
        # Gathering the background may itself have used the time up: then the rewriter is
        # never started, and the reason below says whose time it was.
        deadline_passed = time.monotonic() >= deadline
        started = time.monotonic()
        preparation_took = round(started - preparation_started, 3)
        rewriter_had = round(max(0.0, deadline - started), 3)
        failed_to_start = False
        undecodable = False
        try:
            result = run_bounded([command], hard_deadline=deadline, input=request, env=env, process_group=True, left_running=left_running)
        except OSError as error:
            result, reason = None, f"{COMMAND} could not be started ({error.strerror or error})"
            ending, failed_to_start = "absent", True
        except ValueError:
            # Its output was not text the reader could decode (run_bounded reads it as
            # UTF-8): the unreadable ending, with the original as his version.
            result, reason = None, "the rewriter's answer could not be read"
            ending, undecodable = "unreadable", True
        seconds = round(time.monotonic() - started, 3)
        if result is None and not failed_to_start and not undecodable:
            ending = "too slow"
            reason = _background_time_reason(limit, preparation_took, None if deadline_passed else rewriter_had)
        elif result is not None:
            try:
                answer = json.loads(result.stdout)
            except ValueError:
                answer = None
            got = _answered_parts(answer, parts)
            if got is not None and any(not _encodable(text) for text in got.values()):
                # A part that cannot be written as UTF-8 (a lone surrogate from the model,
                # say) cannot be kept beside the original: unreadable, originals shown.
                ending, reason = "unreadable", "the rewriter's answer could not be read"
            elif result.returncode == 0:
                if got is None or any(original and not got[name].strip() for name, original in parts.items()):
                    ending = "empty"
                    reason = _safe_reason(answer, "the rewriter gave nothing for a part")
                else:
                    ending, plain_parts = "reworded", got
                    reason = answer.get("reason") if isinstance(answer, dict) and isinstance(answer.get("reason"), str) and _encodable(answer["reason"]) else ""
                    tokens = _tokens(answer)
                    model = _model(answer)
            elif result.returncode == 3:
                ending = "refused"
                plain_parts = got or plain_parts
                reason = _safe_reason(answer, "the rewriter's own check refused it")
                tokens = _tokens(answer)
                model = _model(answer)
            elif result.returncode == 4:
                # Exit 4 is one ending whatever set it off — a model that could not be
                # reached or one that gave nothing; the reason says which.
                ending = "empty"
                plain_parts = got or plain_parts
                reason = _safe_reason(answer, "the rewriter's model could not be reached or gave nothing")
                tokens = _tokens(answer)
                model = _model(answer)
            elif result.returncode == 2:
                ending, reason = "unreadable", "the rewriter could not read its input"
            else:
                ending, reason = "unreadable", f"the rewriter ended with status {result.returncode} and printed nothing readable"
    return plain_parts, ending, reason, tokens, seconds, model


def _plan_text(parts):
    """A reworded plan as one Markdown text: its four headings, with what was reworded for each."""
    shown = []
    for heading, sources in _PLAN_HEADINGS:
        body = "\n\n".join(f"{lead}\n\n{parts[name]}" if lead else parts[name] for name, lead in sources if parts.get(name))
        shown.append(f"## {heading}\n\n{body or 'Nothing is listed.'}")
    return "\n\n".join(shown)


def _rewrite_plan(payload):
    """Reads the plan an Epic holds now and has its four parts reworded and kept.

    The parts are the Spec's problem, solution and out-of-scope parts, its whole decisions part
    and the Epic's "Decided without asking" comments. The whole decisions part, because a plan
    marks the decisions made without asking in too many ways to pick them out, and one missed
    would be reported as none. Headings count in any case. A plan or comments bd cannot read in
    time make no version, since what was decided would then read as nothing, and a plan with none
    of these is not sent.
    """
    from factory_core.asks import bead_comments, comment_text

    bead, repo = payload["bead"], payload["repo"]
    started = time.monotonic()
    deadline = started + _limit_seconds("record")
    record, _epic, _readable_chain = _bead_and_epic(repo, bead, deadline)
    comments = bead_comments(repo, bead, hard_deadline=deadline) if record else None
    if comments is None:
        sys.stderr.write(f"factory: warning: {bead}'s plan could not be read, so it was not reworded\n")
        return
    plan = record.get("description") or ""
    sections = {name.lower(): text for name, text in _sections(plan).items()}
    unasked = []
    for text in map(comment_text, comments):
        if text.startswith("Decided without asking"):
            # The header goes, up to its colon; what is decided may stand on the same line.
            unasked.append(re.sub(r"^Decided without asking(?:[^:\n]*:)?", "", text).strip())
    parts = {
        "problem": sections.get("problem statement") or sections.get("problem"),
        "solution": sections.get("solution"),
        "decided": sections.get("implementation decisions") or sections.get("decisions"),
        "unasked": "\n\n".join(filter(None, unasked)),
        "left_out": sections.get("out of scope"),
    }
    parts = {name: text for name, text in parts.items() if text}
    if parts:
        rewrite_and_keep({**payload, "question": plan, "parts": parts, "started": started})


def reword_plan(bead, repo):
    """Starts rewording the plan a question asks him to approve, and returns at once.

    On `on` and `record` alike the rewrite runs detached, with the long limit: a plan is long,
    and the question never waits for it.
    """
    current = mode()
    if current == "off":
        return
    payload = {"kind": "plan", "bead": bead, "repo": repo, "mode": current, "asked_at": datetime.now(timezone.utc).isoformat(timespec="microseconds")}
    try:
        _spawn_worker(payload, os.path.join(FOLDER, f"{bead}-plan-{os.getpid()}.request.json"))
    except OSError as error:
        sys.stderr.write(f"factory: warning: {bead}'s plan could not be handed to the plain-words rewriter ({error.strerror or error})\n")


def _kept_plan(bead, plan):
    """The reworded text kept for this Bead's plan as it reads now, or "" where none is."""
    record = kept_for(bead, plan)
    if record and record.get("kind") == "plan" and record.get("ending") == "reworded":
        return record.get("plain_question") or ""
    return ""


def plan_for(bead, plan):
    """The reworded plan a screen shows: "" where he reads it as written, and None where the
    setting is not `on`, so the screen stays as it is without the layer."""
    return _kept_plan(bead, plan) if mode() == "on" else None


def rewrite_and_keep(payload):
    """Rewrites one recorded message through the rewriter and keeps both texts, however it ends.

    The payload is one question as `factory ask` wrote it: bead, kind, question, its round
    parts where it has them, the folder it was asked in and the setting it runs under; for a
    plan (`_rewrite_plan`) the question is the plan as written, with its `parts` and the
    moment reading it `started`, and the long limit whatever the setting. Answers
    the kept record. Every asking is reworded again — a question put again, on its Bead or
    another, is never handed a version kept for an earlier asking, whose record of his words
    may not be this Bead's — and replaces that Bead's own file, unless a later asking's
    version was kept while this rewrite ran, which stays whichever ends last. A kept file
    is left for every ending, failures included, so the study sees what would have been
    shown and why it was not. One deadline bounds the rewrite: every bd read gathering its
    background and the rewriter alike run to it, the limit being the background one on
    record and the foreground one on on, so a busy bd cannot hold the call past it;
    where those reads took the time,
    the kept reason says how long they took and how long the rewriter had. Old files are
    cleared only after this rewrite is kept, under a fresh deadline of the same length.
    """
    bead, kind = payload.get("bead"), payload.get("kind")
    question, round_parts = payload.get("question", ""), payload.get("round")
    parts = payload.get("parts") or parts_for(question, round_parts)
    running_mode = payload.get("mode") or mode()
    # A plan is long and rewritten in the background under either setting.
    limit = _limit_seconds("record" if kind == "plan" else running_mode)
    kept_path = _kept_path(bead, question)
    # The deadline starts before the rewriter is found and the person's PATH adopted, and
    # the login shell is asked only for the seconds left of it: finding either is part of
    # what the caller may wait for, never time on top of the limit. The running marker
    # stands from here, so no reader starts a second rewrite of the same words while
    # this one runs (see `_rewrite_in_progress`).
    gathering_started = payload.get("started") or time.monotonic()
    deadline = gathering_started + limit
    _mark_rewrite_started(bead, question, running_mode)
    command = rewriter_command()
    env = _rewriter_env(max(0.0, deadline - time.monotonic())) if command is not None else None
    # The asking's moment is taken now, at the start of the rewrite: a payload that
    # carries none is asked when its rewrite starts, not when
    # it ends, so a first rewrite ending last still carries the earlier moment.
    asked_at = _asked_at(payload)
    bead_record, epic, background, background_read = None, None, "", False
    if payload.get("repo") and bead:
        bead_record, epic, background_read = _bead_and_epic(payload.get("repo"), bead, deadline)
        background = _background_from(bead_record, epic)
    named_epics = payload.get("background_beads") or []
    if payload.get("repo") and named_epics:
        # A caller that names the Epics a text is about (a release's news naming the
        # Epics it carries) hands their Spec parts over as its background, in place of
        # the Bead's own.
        background, background_read = _epics_background(payload.get("repo"), named_epics, deadline)
    elif kind == "landing" and bead_record is not None:
        # The release question: a landing question on a project's root Bead. Its
        # background is both Spec parts of every Epic it carries, so his version can
        # say what each piece does for him. A landing question on any other Bead
        # keeps that Bead's background above.
        from factory_core.projects import is_root_bead

        if is_root_bead(bead_record):
            background, carried_read = _release_background(payload.get("repo"), deadline, background)
            background_read = background_read and carried_read
    # Where the walk up to the Epic broke, his answers on it never arrived either: they
    # are unread, not none, however the Bead's own comments read. His passages are judged
    # for this Bead alone, and handed over to keep on every asking. A text on no Bead
    # has no answers to judge them by, so every quoted passage in it is handed over.
    epic_id = epic.get("id") if epic else None
    answer_words = None if not background_read or not bead else _own_answer_words(payload.get("repo"), bead, epic_id, deadline)
    plain_parts, ending, reason, tokens, seconds, model = _call_rewriter(
        parts, background, _passages_to_keep(parts, answer_words), command, env, deadline, limit, gathering_started,
    )
    record = {
        "bead": bead,
        "kind": kind,
        "repo": payload.get("repo"),
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "asked_at": asked_at,
        "mode": payload.get("mode") or mode(),
        "seconds": seconds,
        "ending": ending,
        "reason": reason,
        "tokens": tokens,
        "model": model,
        "background_read": background_read,
        "original": parts,
        "plain": plain_parts,
        "question": question,
        "plain_question": _plan_text(plain_parts) if kind == "plan" else _readable(question, round_parts, plain_parts),
        "round": round_parts,
        "plain_round": _round_from_parts(round_parts, plain_parts) if round_parts else None,
    }
    try:
        _keep_latest_question(kept_path, record)
    except (OSError, ValueError):
        # Kept beside the original is the promise: an answer that cannot be saved (a part
        # or a reason no UTF-8 file can hold) is kept again as the unreadable ending, his
        # version the original, rather than lost or thrown at the caller.
        record.update({
            "ending": "unreadable",
            "reason": "the rewriter's answer could not be kept",
            "tokens": None,
            "model": None,
            "plain": dict(parts),
            "plain_question": question,
            "plain_round": round_parts,
        })
        try:
            _keep_latest_question(kept_path, record)
        except (OSError, ValueError):
            pass
    if running_mode == "on":
        # A rewrite under `on` is the layer shown, however it ended: noted here so the
        # status page's switch stands after a later `off` even where no page poll read
        # the setting while it was on (see `has_been_shown`).
        note_shown()
    try:
        # Old files are cleared under the same deadline, after the rewrite is kept: a slow
        # read there costs the kept rewrite neither its version nor its reason, and cannot
        # carry the call past the limit either.
        _prune(deadline)
    except (OSError, ValueError):
        pass
    finally:
        _clear_rewrite_marker(bead, question)
    return record


def reword_before_writing(bead, kind, question, round_parts=None, repo=None):
    """Hands one question to the rewriter before its caller writes it, under the setting now.

    Off starts nothing. On `record` the rewrite is started detached — `factory plain --worker`
    on a request file beside the kept files — and this returns at once, so asking never waits
    for a model. On `on` the rewrite runs in the call. No failure inside the rewrite stops
    the caller: anything it raises is warned on standard error here, and the question is
    written as written either way. A kept file that still cannot be saved after the second
    try raises nothing and warns nothing: `rewrite_and_keep` swallows it, and that question
    gets no version kept for it to show.
    Answers whether anything was started or run.
    """
    current = mode()
    if current == "off":
        return False
    payload = {
        "bead": bead,
        "kind": kind,
        "question": question,
        "round": round_parts,
        "repo": repo or os.getcwd(),
        "mode": current,
        "asked_at": datetime.now(timezone.utc).isoformat(timespec="microseconds"),
    }
    try:
        if current == "record":
            _spawn_worker(payload, os.path.join(FOLDER, f"{_key(question)}-{os.getpid()}.request.json"))
        else:
            rewrite_and_keep(payload)
    except Exception as error:
        sys.stderr.write(f"factory: warning: this question could not be handed to the plain-words rewriter ({getattr(error, 'strerror', None) or error}): {question}\n")
        return False
    return True


def reword_text(text, kind, repo=None, bead=None, background_beads=None):
    """Hands one text with no Bead of its own to the rewriter before its caller sends it.

    A news text, a GM's reply to his assistant and a mailed note are made here, where
    they are written and before anyone can see them, through the same caller and the
    same setting as a question: off starts nothing and answers the text as written;
    on `record` the rewrite is started detached through `--worker` and the text is
    answered at once, byte for byte as on off; on `on` the rewrite runs in the call
    and his version is answered, or the text as written where it ended any other way.
    No failure inside the rewrite stops the caller. `background_beads` names the
    Epics the text is about, whose Spec parts then ride along as its background; a
    text on no Bead gets no answers to judge its quoted passages by, so every quoted
    passage in it is handed over to keep. The version is kept by the text's hash
    alone, like a message with no Bead, and read back with `shown_for_text`.
    """
    if not text:
        return text
    current = mode()
    if current == "off":
        return text
    record = _reword_now_or_later(text, kind, current, repo, bead, background_beads=background_beads)
    plain_text = record.get("plain_question") if record else None
    if record and record.get("ending") == "reworded" and isinstance(plain_text, str) and plain_text:
        return plain_text
    return text


def reword_parts(parts, kind, repo=None, bead=None):
    """Hands the named parts of one message to the rewriter in one call, under the setting now.

    On `on` answers his parts and whether they were reworded; where they were not, the parts
    are the originals. Off and record answer None, so the caller shows what it wrote.
    """
    current = mode()
    if current == "off" or not parts:
        return None
    record = _reword_now_or_later("\n\n".join(parts.values()), kind, current, repo, bead, parts=parts)
    if current == "record":
        return None
    if record and record.get("ending") == "reworded":
        return record["plain"], True
    return dict(parts), False


def gate_question(bead, question, repo=None):
    """The words a demo's Run waits with: his version on `on`, marked where none was made."""
    if bead:
        note = {"bead": bead, "repo": repo, "kind": "gate", "question": question, "at": datetime.now(timezone.utc).isoformat(timespec="microseconds")}
        try:
            # A version an earlier gate left under the same words is not this gate's.
            if os.path.exists(_kept_path(bead, question)):
                os.unlink(_kept_path(bead, question))
            _write(_gate_note(bead), note)
        except OSError as error:
            sys.stderr.write(f"factory: warning: the gate opened on {bead} could not be noted ({error.strerror or error})\n")
    current = mode()
    if current == "off":
        return question
    record = _reword_now_or_later(question, "gate", current, repo, bead)
    if current == "record":
        return question
    if record and record.get("ending") == "reworded" and record.get("plain_question"):
        return record["plain_question"]
    return question + _NOT_REWORDED_SUFFIX


def _reword_now_or_later(text, kind, current, repo, bead, parts=None, background_beads=None):
    """One message's rewrite: run here on `on` and answered with its kept record, or started
    detached on record, which answers None, as a rewrite that could not be made does."""
    payload = {
        "bead": bead,
        "kind": kind,
        "question": text,
        "round": None,
        "repo": repo or os.getcwd(),
        "mode": current,
        "asked_at": datetime.now(timezone.utc).isoformat(timespec="microseconds"),
    }
    if parts:
        payload["parts"] = parts
    if background_beads:
        payload["background_beads"] = list(background_beads)
    try:
        if current == "record":
            _spawn_worker(payload, os.path.join(FOLDER, f"{_key(text)}-{os.getpid()}.request.json"))
            return None
        return rewrite_and_keep(payload)
    except Exception as error:
        sys.stderr.write(f"factory: warning: this text could not be handed to the plain-words rewriter ({getattr(error, 'strerror', None) or error}): {text}\n")
        return None


def shown_for_text(text, bead=None):
    """What a reader shows for one text made with `reword_text`, as fields to merge.

    Only `on` shows his version: off and record answer nothing, so the reader shows
    the text as written and carries no original field. On `on` the answer carries
    `original` always and `text` — his version — where a kept version was reworded;
    where none was, `not_reworded` marks the reader's own text, unless its rewrite is
    still running.
    No reader waits for a model here: the version was made where the text was written.
    """
    if mode() != "on" or not text:
        return {}
    shown = {"original": text}
    record = kept_for(bead, text)
    if (
        record is not None
        and record.get("ending") == "reworded"
        and isinstance(record.get("plain_question"), str)
        and record.get("plain_question")
    ):
        shown["text"] = record["plain_question"]
    elif record is not None or not _rewrite_in_progress(bead, text):
        shown["not_reworded"] = True
    return shown


def name_shown(name, bead=None, repo=None):
    """A name as the status page shows it now: his version on `on` where one is kept, else as written.

    Never waits for a model: a name with no reworded version is queued to be reworded behind
    the caller (see the top of this module).
    """
    current = mode()
    if current == "off" or not name:
        return name
    path = _kept_path(bead, name)
    # Read under the lock: a name leaves the queue only after its version is kept, so a caller
    # either finds it queued or reads what was kept, and never queues it a second time.
    with _NAMES_LOCK:
        record = _load_kept(path)
        plain_name = record.get("plain_question") if record and record.get("ending") == "reworded" else None
        if not isinstance(plain_name, str) or not plain_name.strip():
            tried = _moment(record.get("at")) if record else None
            if path not in _NAMES_QUEUED and (tried is None or datetime.now(timezone.utc) - tried >= _NAME_RETRY_AFTER):
                _NAMES_QUEUED.add(path)
                _NAME_POOL.submit(_reword_name, path, name, bead, repo)
            return name
    return _collapsed(plain_name) if current == "on" else name


def _reword_name(path, name, bead, repo):
    """One queued name reworded and kept, under the setting standing when its turn comes."""
    try:
        current = mode()
        if current != "off":
            rewrite_and_keep({"bead": bead, "kind": "name", "question": name, "round": None, "repo": repo, "mode": current})
    except Exception as error:
        sys.stderr.write(f"factory: warning: this name could not be handed to the plain-words rewriter ({getattr(error, 'strerror', None) or error}): {name}\n")
    finally:
        with _NAMES_LOCK:
            _NAMES_QUEUED.discard(path)


def _show_kept(record):
    """One kept question as `factory plain --of` prints it: both texts with how the rewrite ended.

    The record is the asked-about Bead's own file, so its Bead and kind are the ones named.
    """
    tokens = record.get("tokens")
    tokens_line = f"Tokens: input {tokens['input']}, output {tokens['output']}" if tokens else "Tokens: unknown"
    lines = [
        f"{record.get('bead')} {record.get('kind')} asked {record.get('at')}",
        f"Setting: {record.get('mode')}",
        f"Ending: {record.get('ending')}" + (f" ({record['reason']})" if record.get("reason") else ""),
        f"Seconds: {record.get('seconds', 0):.3f}" if isinstance(record.get("seconds"), (int, float)) else f"Seconds: {record.get('seconds')}",
        tokens_line,
        f"Model: {record.get('model') or 'unknown'}",
        "Background: read" if record.get("background_read") else "Background: could not be read",
        "Original:",
        record.get("question", ""),
        "Plain:",
        record.get("plain_question", record.get("question", "")),
    ]
    return "\n".join(lines)


def _agent_for_pane(pane, folder):
    """Who a closing reply's pane name is: its folder, Epic and role, from the Managers' record.

    The name is a Manager's label, and `factory_core/managers.py`'s `last_known` is the one
    reader for what a label was last known as, running or gone. A label it knows nothing of
    — and no pane name at all, which is one of the person's own pi sessions — stands for the
    folder the caller is in, with no Epic and no role: no background is added for it. A
    record that cannot be read falls back the same way rather than stopping the drawing: a
    reply with no background is still reworded, and one whose record could be read is not
    guessed at from the label's spelling, which `bin/pm-pane` may have shortened.
    """
    agent = {"pane": pane, "folder": folder, "epic": "", "role": ""}
    if not pane:
        return agent
    try:
        from factory_core.managers import last_known

        manager = last_known(pane)
    except Exception:
        manager = None
    if manager is not None:
        agent.update(folder=manager.folder or folder, epic=manager.epic or "", role=manager.role or "")
    return agent


def _reply_background(agent, deadline):
    """A closing reply's background, read bead by bead under the deadline.

    An Epic agent's background is the Problem Statement and Solution parts of its Epic's
    Spec; a Project Manager's is its project's root Bead's description; anyone else's -
    the GM, a name no record knows, and the person's own sessions, who get no background -
    is empty. `readable` is False where bd could not answer: missing, never none. This is
    the background half of the record worker's fallback, where the background limit gives
    the bead-by-bead reads room; on `on` the background comes from the one export instead
    (`_background_from_export`).
    """
    folder, epic = agent.get("folder"), agent.get("epic") or ""
    if epic and folder:
        record, epic_record, readable = _bead_and_epic(folder, epic, deadline)
        return _background_from(record, epic_record), readable
    if agent.get("role") == "pm" and folder:
        from factory_core.projects import root_beads

        roots = root_beads(folder, hard_deadline=deadline)
        if roots:
            return (roots[0].get("description") or "").strip(), True
        return "", roots is not None
    return "", False


def _reply_export(agent, deadline):
    """One export of the agent's project Beads, bounded by the caller's deadline.

    The one Beads read a closing reply gathers from: the background text, the parent
    map a reused passage is judged by, and the comments his answers are read from,
    however many Beads the Epic holds - one `bd export` through
    projects.exported_beads, cut off at `deadline` (the rewriter's own deadline), so
    it can never carry the call past it. None where it does not answer inside that
    bound - missing, never read as no Beads - and the caller then falls back as its
    docstring says.
    """
    repo = agent.get("folder")
    remaining = deadline - time.monotonic()
    if not repo or remaining <= 0:
        return None
    from factory_core.projects import exported_beads

    try:
        return exported_beads(repo, limits=AskReadLimits(remaining, remaining))
    except Exception:
        return None


def _background_from_export(agent, exported):
    """A closing reply's background and its Epic, taken from the one export read.

    An Epic agent's is the Problem Statement and Solution parts of its Epic's Spec, its
    Epic row read from the export; a Project Manager's is its project's root Bead's
    description, the earliest root among the exported Beads; anyone else's is empty.
    """
    epic = agent.get("epic") or ""
    if epic:
        for row in exported:
            if row.get("id") == epic:
                return _spec_parts(row.get("description") or ""), epic
        return "", epic
    if agent.get("role") == "pm":
        from factory_core.projects import roots_among

        roots = roots_among(exported)
        if roots:
            return (roots[0].get("description") or "").strip(), None
    return "", None


def _parents_from(exported):
    """The parent map of one export's Beads: each Bead to the Bead it sits under, or None.

    An export row names its parent in its dependencies, as a `parent-child` entry
    pointing at it; a row that also carries the parent itself, as a list answer does,
    is read the same way. A Bead under nothing maps to None.
    """
    parents = {}
    for row in exported:
        parent = row.get("parent")
        if not parent:
            for dependency in row.get("dependencies") or []:
                if isinstance(dependency, dict) and dependency.get("type") == "parent-child":
                    parent = dependency.get("depends_on_id")
                    break
        parents[row["id"]] = parent or None
    return parents


def _epic_descendants(parents, epic):
    """Every Bead under an Epic in a parent map, at any depth, the Epic itself aside."""
    children = {}
    for bead, parent in parents.items():
        if parent:
            children.setdefault(parent, []).append(bead)
    found, stack = set(), [epic]
    while stack:
        for child in children.get(stack.pop(), []):
            if child not in found:
                found.add(child)
                stack.append(child)
    return found


def _reply_answer_words(epic_id, exported, parents):
    """His recorded answer words judging a closing reply's quoted passages, from one export.

    For an Epic agent, his answers on that Epic and every Bead under it — the same Beads,
    walked on the same parent map, whose kept versions the reply may reuse; for an agent
    with no Epic, his answers on every Bead of the project the export was read from. None
    where the export did not answer: an answer that never arrived is missing, and the
    caller hands every quoted passage over rather than guess at his words.
    """
    if exported is None:
        return None
    from factory_core.asks import comment_text, read_answer

    wanted = ({epic_id} | _epic_descendants(parents, epic_id)) if epic_id else set(parents)
    words = []
    for row in exported:
        if row.get("id") not in wanted:
            continue
        for comment in row.get("comments") or []:
            answer = read_answer(comment_text(comment))
            if answer:
                words.append(answer.words)
    return words


# What the pane reads where a reply was not reworded, ending by ending: one plain sentence
# each, with no times or counts in it, written to stand after the pane's own "Not reworded: "
# or "Partly reworded: " line, so none of them says the text is shown as written — a kept
# passage in a partly reworded reply is not. The detailed reason (how long each part took,
# the rewriter's own words) stays in the kept file, which the study reads.
_REPLY_REASONS = {
    "absent": "The plain-words tool could not be found or started on this Mac.",
    "too slow": "The plain-words tool took too long to answer.",
    "refused": "The plain-words tool would not reword this.",
    "empty": "The plain-words tool gave no version.",
    "unreadable": "The plain-words tool gave an answer that could not be read.",
}


def _plain_reason(ending):
    """The reason a closing reply shows its reader for one ending, in plain words.

    `_call_rewriter` gives only the endings `_REPLY_REASONS` lists (its caller here takes
    `reworded` itself, with an empty reason), so the lookup itself is the whole list of
    ending reasons a test can enumerate.
    """
    return _REPLY_REASONS[ending]


# The one reason no ending gives, for a `--kept` reply holding a kept passage beside words
# no kept file of this reply failed on: the rest was never sent on that drawing, so
# no ending names why it stands as written. It stands after the pane's "Partly reworded: "
# line like the endings' sentences above.
_KEPT_MIX_REASON = "The rest of this reply was not put into plain words."


# What blank lines part a reply at: a run of one or more blank lines standing between
# whole blocks, each block a passage a kept version may stand for.
_BLOCK_SEPARATOR = re.compile(r"(\n[ \t\r]*\n(?:[ \t\r]*\n)*)")


def _reply_segments(reply):
    """A reply parted into its whole blocks and the blank-line runs between them, in order.

    Answers `(kind, text)` segments: `block` for each block, what blank lines part, and
    `text` for each such run between blocks. A block is never parted here: no search for a
    kept version looks inside one, so no Markdown mark inside it is ever parted from its
    partner by taking a passage out of the middle of the block.
    """
    segments = []
    for at, piece in enumerate(_BLOCK_SEPARATOR.split(reply or "")):
        if at % 2:
            segments.append(("text", piece))
        elif piece:
            segments.append(("block", piece))
    return segments


def _kept_records():
    """Every kept record standing in the plain folder, unreadable files passed over as none."""
    try:
        names = os.listdir(FOLDER)
    except OSError:
        return []
    records = []
    for name in names:
        if name.endswith(".request.json") or not name.endswith(".json"):
            continue
        record = _load_kept(os.path.join(FOLDER, name))
        if record:
            records.append(record)
    return records


def _record_for_agent(record, agent, deadline, checked, parents=None):
    """Whether a kept record's Bead is one whose version this agent's reply may reuse.

    The same project first — the record's folder and the agent's standing for one main
    checkout — then, for an Epic agent, that Epic itself or a Bead under it: walked up
    the parent map of the one export where it answered (`parents`), and otherwise up
    the parent chain in the record's own repo under the deadline; for an agent with no
    Epic, any Bead of the project. A walk bd could not finish is not eligible: reuse
    is never guessed.
    """
    key = id(record)
    if key in checked:
        return checked[key]
    eligible = False
    repo, folder, bead = record.get("repo"), agent.get("folder"), record.get("bead")
    if repo and folder and bead:
        from factory_core.projects import main_checkout, same_repo

        if same_repo(main_checkout(repo), main_checkout(folder)):
            epic = agent.get("epic") or ""
            if not epic or bead == epic:
                eligible = True
            elif parents is not None:
                seen, current = set(), bead
                while current and current not in seen and current != epic:
                    seen.add(current)
                    current = parents.get(current)
                eligible = current == epic
            else:
                try:
                    eligible = any(found.get("id") == epic for found in ancestor_records(repo, bead, hard_deadline=deadline))
                except BeadRecordUnreadable:
                    eligible = False
    checked[key] = eligible
    return eligible


def _reused_blocks(segments, agent, deadline, parents, records):
    """The passages of a reply, as whole blocks, that already have a kept version this agent may reuse.

    A passage is one or more whole blocks: it is reused when those blocks together, with
    Markdown marks and runs of spaces taken out, are exactly a kept question or the text
    of one question of a kept round, on an eligible Bead (`_record_for_agent` says which).
    The newest kept version stands where two Beads kept the same words, and the longest
    passage stands where passages overlap. Answers segment spans `(start, end, kept
    plain text)` in order. Words inside a block that also holds something else are no
    passage here and are reworded with the block whole. A reply kept whole is not a
    passage here: `_reply_answer` answers that from its own file before this search runs.
    """
    # The reply's own runs first: eligibility walks a Bead's parent chain, so only a
    # record whose passage stands in the reply as whole blocks is ever judged by it.
    blocks = [at for at, (kind, _text) in enumerate(segments) if kind == "block"]
    runs = []
    for position, start in enumerate(blocks):
        for end_position in range(position, len(blocks)):
            end = blocks[end_position] + 1
            key = _normalized("".join(text for _kind, text in segments[start:end]))
            if key:
                runs.append((start, end, key))
    if not runs:
        return []
    wanted = {key for _start, _end, key in runs}
    passages, checked = {}, {}
    for record in records:
        # A plan's kept version is its four parts, not the text it was made from reworded.
        if record.get("kind") in ("reply", "plan") or record.get("ending") != "reworded":
            continue
        items = [(record.get("question") or "", record.get("plain_question") or "")]
        originals = record.get("original") if isinstance(record.get("original"), dict) else {}
        plains = record.get("plain") if isinstance(record.get("plain"), dict) else {}
        for name, original in originals.items():
            if re.fullmatch(r"q\d+_text", name) and isinstance(original, str) and isinstance(plains.get(name), str):
                items.append((original, plains[name]))
        at = str(record.get("at") or "")
        for original, plain in items:
            if not original.strip() or not plain.strip():
                continue
            key = _normalized(original)
            if key not in wanted:
                continue
            if not _record_for_agent(record, agent, deadline, checked, parents):
                continue
            if key not in passages or at > passages[key][1]:
                passages[key] = (plain, at)
    if not passages:
        return []
    candidates = [(start, end, passages[key][0], passages[key][1], len(key)) for start, end, key in runs if key in passages]
    candidates.sort(key=lambda one: one[3], reverse=True)
    candidates.sort(key=lambda one: (-one[4], one[0]))
    spans, taken = [], []
    for start, end, plain, _at, _length in candidates:
        if any(start < taken_end and taken_start < end for taken_start, taken_end in taken):
            continue
        taken.append((start, end))
        spans.append((start, end, plain))
    spans.sort(key=lambda one: one[0])
    return spans


def _reply_pieces(segments, spans):
    """A reply as literal, reused and to-be-reworded pieces, and the parts to send.

    Each part is a run of whole blocks between two reused passages or the reply's ends,
    the blank-line runs inside the run standing in the part and those beside a reused
    passage standing outside it as literal text, so only the other blocks are handed to
    the rewriter, whole, and the reply's own spacing comes back around whatever it
    answers. A run holding no letter at all — marks or a bare number alone — stays
    literal text and is never sent: a model is not called on bare punctuation.
    """
    pieces, parts, buffer = [], {}, []
    kept_blocks = {at for start, end, _plain in spans for at in range(start, end) if segments[at][0] == "block"}
    starts = {start: (end, plain) for start, end, plain in spans}

    def run():
        if not buffer:
            return
        text = "".join(buffer)
        buffer.clear()
        if any(char.isalpha() for char in text):
            name = f"part{len(parts) + 1}"
            parts[name] = text
            pieces.append(("part", name))
        else:
            pieces.append(("text", text))

    at = 0
    while at < len(segments):
        if at in starts:
            run()
            end, plain = starts[at]
            pieces.append(("kept", plain))
            at = end
            continue
        kind, text = segments[at]
        if kind == "block":
            buffer.append(text)
        elif (
            at > 0
            and segments[at - 1][0] == "block"
            and at - 1 not in kept_blocks
            and at + 1 < len(segments)
            and segments[at + 1][0] == "block"
            and at + 1 not in kept_blocks
        ):
            buffer.append(text)
        else:
            run()
            pieces.append(("text", text))
        at += 1
    run()
    return pieces, parts


def _assembled(pieces, plain_parts):
    """A reply put back together: literal text, kept passages and reworded parts in order."""
    return "".join(plain_parts[piece[1]] if piece[0] == "part" else piece[1] for piece in pieces)


def _reply_answer(reply, pane, running_mode, kept_only, folder, prune_after=True):
    """One closing reply answered: the text to draw, its plain reason, and whether it was kept.

    Answers `(text, reason, kept, reply_deadline, left_running)`: `reason` is one plain
    sentence from `_plain_reason` — or, under `kept_only` where a kept passage stands
    beside a rest no kept file of this reply failed on, `_KEPT_MIX_REASON` (the detailed
    wording stays in the kept file),
    `reply_deadline` bounds the whole call, and `left_running` holds a rewriter cut off
    at that deadline, left standing for the caller to end after it has printed its
    answer (reads.end_process_group), empty where nothing was cut off. A reply already
    kept whole for this pane comes back in that version without a call. Otherwise its reused passages stand in their kept versions
    and, unless `kept_only`, the rest is reworded through the one caller and the whole
    reply, its version and the model that read it are kept in one file named by the
    reply's hash, however the call ended, as a question's file is — a keeping that fails
    is warned on standard error and the finished reply is still answered. With
    `kept_only` nothing is called and nothing kept: the rest stands as written, and the
    reason follows what stands in a kept version — empty where the reply is wholly in
    one or nothing is (also where a kept reply file says its rewrite failed), the plain
    sentence for that file's ending where a part is in one and it failed, and otherwise
    `_KEPT_MIX_REASON`. Old files are cleared after a keeping, as after a question's,
    inside this call unless `prune_after` hands that to a foreground caller, which
    prints its answer first and clears after, inside the same deadline.

    The answer is printed at the limit: it is counted from this command's own start
    (reads' process start, where this process is the command, and from here in a
    longer-lived caller), less a small margin for the start before that count and for
    the printing, and a rewriter cut off there is ended by the caller afterwards, so
    the grace for ending it is neither waited on by the reader nor taken from the
    rewriter's time. Every Beads read gathering makes is the one export (the background,
    the parent map and his answers from it), bounded by the same deadline, except on
    `record`, where a
    failed export falls back to the bead-by-bead reads the long limit allows. The
    limit is the background one when this runs in a `--worker` on `record`.
    """
    limit = _limit_seconds(running_mode)
    started_at = time.monotonic()
    # Counted from this command's own start, less the margin for the start before it
    # and for printing the answer. Where this process started long before the call, it
    # is not the command answering a reply now, so the count runs from here instead.
    counted_from = _PROCESS_STARTED_AT if started_at - _PROCESS_STARTED_AT < limit else started_at
    margin = 0.0 if kept_only else _REPLY_START_MARGIN_SECONDS
    reply_deadline = counted_from + limit - margin
    gathering_started = started_at
    command, env = None, None
    if not kept_only:
        command = rewriter_command()
        env = _rewriter_env() if command is not None else None
    agent = _agent_for_pane(pane, folder)
    whole = kept_for(None, reply)
    if whole and whole.get("kind") == "reply" and whole.get("ending") == "reworded" and whole.get("pane") == pane and whole.get("plain_question"):
        return whole["plain_question"], "", False, reply_deadline, []
    records = _kept_records()
    segments = _reply_segments(reply)
    background, epic_id, background_read, exported, parents = "", agent.get("epic") or None, False, None, None
    if not kept_only:
        # One Beads read gathers all three: the background, the parent map reuse is
        # judged by, and the comments his answers are read from. It is read where any
        # of the three is needed - a background to send, a passage that may reuse
        # under an Epic, or a quote in the reply - and bounded by the same deadline
        # as the rewriter. Reuse under no Epic needs no parent map.
        if epic_id or agent.get("role") == "pm" or '"' in reply or "“" in reply:
            exported = _reply_export(agent, reply_deadline)
            if exported is not None:
                parents = _parents_from(exported)
                background, epic_id = _background_from_export(agent, exported)
                background_read = True
            elif running_mode == "record":
                # The background worker has the long limit to spend: the bead-by-bead
                # reads and parent walks it allows, where the one export failed.
                background, background_read = _reply_background(agent, reply_deadline)
                parents = None
            else:
                # On `on` no parent is walked bead by bead: an empty map reuses
                # nothing for an Epic agent (a Project Manager's scope needs no map),
                # and with no export his answers are unread, so every quote is kept.
                parents = {}
    pieces, parts = _reply_pieces(segments, _reused_blocks(segments, agent, reply_deadline, parents, records))
    if kept_only:
        drawn = _assembled(pieces, parts)
        # The reason follows what stands in his version: empty where the reply is wholly
        # in one (no part is left to send) and where nothing is (a kept reply file saying
        # its rewrite failed gives it no reason there, the text being the original whole).
        # Where a kept passage stands beside the rest as written, it is that file's ending
        # sentence — the one its first drawing gave — or, where no kept file of this reply
        # failed on the rest, the sentence saying so.
        if not parts or not any(piece[0] == "kept" for piece in pieces):
            return drawn, "", False, reply_deadline, []
        ending = whole.get("ending") if whole and whole.get("kind") == "reply" and whole.get("pane") == pane else None
        if isinstance(ending, str) and ending in _REPLY_REASONS:
            return drawn, _plain_reason(ending), False, reply_deadline, []
        return drawn, _KEPT_MIX_REASON, False, reply_deadline, []
    if not parts:
        return _assembled(pieces, parts), "", False, reply_deadline, []
    # His answers come from that same export, and only where a part holds a quoted
    # passage to judge: a reply with no quote in its rest pays nothing for them.
    answer_words = _reply_answer_words(epic_id, exported, parents) if any('"' in part or "“" in part for part in parts.values()) else []
    keep = _passages_to_keep(parts, answer_words)
    if not pane:
        # One of the person's own pi sessions: no background, and every code span, code
        # block and file path in the rest is handed over to keep beside his quoted words.
        for passage in _code_and_path_passages(parts, agent.get("folder")):
            if passage not in keep:
                keep.append(passage)
    left_running = []
    plain_parts, ending, reason, tokens, seconds, model = _call_rewriter(
        parts, background, keep, command, env, reply_deadline, limit, gathering_started, left_running,
    )
    final = _assembled(pieces, plain_parts)
    record = {
        "bead": None,
        "kind": "reply",
        "repo": agent.get("folder"),
        "pane": pane,
        "epic": agent.get("epic") or None,
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mode": running_mode,
        "seconds": seconds,
        "ending": ending,
        "reason": reason,
        "tokens": tokens,
        "model": model,
        "background_read": background_read,
        "original": {"reply": reply},
        "plain": {"reply": final},
        "question": reply,
        "plain_question": final,
        "round": None,
        "plain_round": None,
    }
    kept = False
    try:
        _write(_kept_path(None, reply), record)
        kept = True
    except OSError as error:
        sys.stderr.write(f"factory: warning: this reply's plain version could not be kept ({error.strerror or error})\n")
    if kept and running_mode == "on":
        # As a question's keeping: a reply drawn under `on` is the layer shown.
        note_shown()
    if kept and prune_after:
        _prune(time.monotonic() + limit)
    return final, ("" if ending == "reworded" else _plain_reason(ending)), kept, reply_deadline, left_running


def _reply_command(argv):
    """`factory plain --reply [--pane <agent name>] [--kept]`: one closing reply on standard input.

    Prints one JSON object — `setting`, `text`, `reason` — at exit 0, as the module's head
    gives them. A wrong argument or an empty reply ends at 2 with nothing printed, so the
    drawing that called it leaves the reply as it stands.
    """
    pane, kept, seen, at = None, False, set(), 0
    while at < len(argv):
        argument = argv[at]
        if argument == "--reply" and "reply" not in seen:
            seen.add("reply")
            at += 1
        elif argument == "--kept" and "kept" not in seen:
            seen.add("kept")
            kept = True
            at += 1
        elif argument == "--pane" and "pane" not in seen and at + 1 < len(argv) and argv[at + 1] and not argv[at + 1].startswith("-"):
            seen.add("pane")
            pane = argv[at + 1]
            at += 2
        else:
            sys.exit(2)
    if "reply" not in seen:
        sys.exit(2)
    text = sys.stdin.read()
    if not text.strip():
        sys.exit(2)
    current = mode()
    if kept:
        if current == "on":
            drawn, reason, _kept_file, _reply_deadline, _left = _reply_answer(text, pane, "on", True, os.getcwd())
            print(json.dumps({"setting": "on", "text": drawn, "reason": reason}))
        else:
            print(json.dumps({"setting": current, "text": None, "reason": ""}))
        return
    if current == "off":
        print(json.dumps({"setting": "off", "text": None, "reason": ""}))
        return
    if current == "record":
        try:
            _spawn_worker({"kind": "reply", "reply": text, "pane": pane, "repo": os.getcwd(), "mode": "record"}, os.path.join(FOLDER, f"{_key(text)}-{os.getpid()}.request.json"))
        except OSError as error:
            sys.stderr.write(f"factory: warning: this reply could not be handed to the plain-words rewriter ({error.strerror or error})\n")
        print(json.dumps({"setting": "record", "text": None, "reason": ""}))
        return
    drawn, reason, kept_file, reply_deadline, left_running = _reply_answer(text, pane, "on", False, os.getcwd(), prune_after=False)
    print(json.dumps({"setting": "on", "text": drawn, "reason": reason}), flush=True)
    # The answer stands printed: now end a rewriter cut off at the limit, however long
    # ending its group takes, so it holds neither the drawing nor anything afterwards.
    for process in left_running:
        end_process_group(process)
    if kept_file:
        # The clearing of old files runs after the answer is printed, for at most a
        # second and never past the call's own deadline: it must not hold the drawing.
        _prune(min(reply_deadline, time.monotonic() + 1.0))


def plain(argv):
    """`factory plain --of <bead id>`, `--plan <epic id>`, `--mode`, `--gate`, `--reply`, or `--worker <file>` (see the top of this module)."""
    if len(argv) == 3 and argv[0] == "--gate":
        print(gate_question(argv[1], argv[2], main_checkout(os.getcwd())))
        return
    if "--reply" in argv:
        _reply_command(argv)
        return
    if argv == ["--mode"]:
        print(json.dumps({"setting": mode()}))
        return
    if len(argv) == 2 and argv[0] == "--of":
        bead = argv[1]
        asked, readable = _latest_question(os.getcwd(), bead, time.monotonic() + _limit_seconds("on"))
        if not readable:
            sys.exit(f"factory: could not read the question on {bead}, so nothing was printed")
        question = _shown_question(bead, asked)
        if not question:
            sys.exit(f"factory: {bead} has no question, so nothing was kept for it")
        record = kept_for(bead, question)
        if record is None:
            print(f"factory: nothing kept for {bead}'s question yet")
            return
        print(_show_kept(record))
        return
    if len(argv) == 2 and argv[0] == "--plan":
        bead = argv[1]
        record, _epic, _readable_chain = _bead_and_epic(os.getcwd(), bead, time.monotonic() + _limit_seconds("on"))
        if record is None:
            sys.exit(f"factory: could not read {bead}, so nothing was printed")
        reworded = _kept_plan(bead, record.get("description") or "")
        if not reworded:
            sys.exit(f"factory: no reworded plan of {bead} is kept")
        print(reworded)
        return
    if len(argv) == 2 and argv[0] == "--worker":
        request = argv[1]
        try:
            with open(request, encoding="utf8") as handle:
                payload = json.load(handle)
            # The running marker stands before the request file goes, so no reading in
            # between finds neither and starts a second rewrite of the same question.
            if payload.get("bead") and payload.get("question"):
                _mark_rewrite_started(payload.get("bead"), payload.get("question", ""), payload.get("mode") or mode())
            # The worker has the question in hand now: take its file away at once, so a
            # worker killed halfway through the rewrite leaves no copy of the text behind.
            try:
                os.unlink(request)
            except OSError:
                pass
            if payload.get("kind") == "reply":
                _text, _reason, _kept, _deadline, left_running = _reply_answer(payload.get("reply", ""), payload.get("pane"), payload.get("mode") or "record", False, payload.get("repo") or os.getcwd())
                for process in left_running:
                    end_process_group(process)
            elif payload.get("kind") == "plan":
                _rewrite_plan(payload)
            else:
                rewrite_and_keep(payload)
        except Exception as error:
            sys.stderr.write(f"factory: warning: a background plain-words rewrite could not be kept ({error}): {request}\n")
        finally:
            try:
                os.unlink(request)
            except OSError:
                pass
        return
    sys.exit(f"factory: plain takes --of <bead id>, --plan <epic id>, --mode, --gate, --reply or --worker <file>\n{verb_usage('plain')}")


def _glossary_terms():
    """The terms the Factory glossary defines, normalized for comparing a word against.

    A term there is a bold phrase: the headword of an entry, and the defined terms an
    entry names in bold inside its own sentence. A word that only stands in a sentence
    without being defined is not held by the glossary. Where the glossary cannot be read
    this ends with an error naming it: whether it holds a word is then not known, and
    answering no for every word would say otherwise.
    """
    path = os.path.join(LASTING_FOLDER, "GLOSSARY.md")
    try:
        with open(path, encoding="utf8") as handle:
            text = handle.read()
    except (OSError, UnicodeDecodeError) as error:
        sys.exit(f"factory: the glossary at {path} could not be read ({getattr(error, 'strerror', None) or error}), so whether it holds a word is not known")
    return {" ".join(found.group(1).split()).casefold() for found in re.finditer(r"\*\*(.+?)\*\*", text) if found.group(1).strip()}


def _checked_word(item, terms):
    """One word record as `factory words` shows it, with the glossary state added.

    Every field the settled record names is checked for the kind it carries, and a record
    missing one or holding another kind is refused whole by the caller: no count or mark
    is read as a default where the package gave none.
    """
    if not isinstance(item, dict):
        raise ValueError("a word is not an object")
    word = item.get("word")
    reworded, kept = item.get("reworded"), item.get("kept")
    mark, last, examples = item.get("mark"), item.get("last"), item.get("examples")
    if not isinstance(word, str) or not word:
        raise ValueError("a word record names no word")
    if any(isinstance(count, bool) or not isinstance(count, int) for count in (reworded, kept)):
        raise ValueError("a word record's counts are not numbers")
    if mark not in ("known", "explain", None):
        raise ValueError("a word record's mark is not known, explain or null")
    if last is not None and not isinstance(last, str):
        raise ValueError("a word record's last time is not text or null")
    if not isinstance(examples, list) or any(not isinstance(example, str) for example in examples):
        raise ValueError("a word record's examples are not sentences")
    return {
        "word": word,
        "reworded": reworded,
        "kept": kept,
        "mark": mark,
        "last": last,
        "examples": examples,
        "in_glossary": " ".join(word.split()).casefold() in terms,
    }


def _words_printed(text, marking, terms):
    """What the package printed, read as the list or the one marked item, or an error.

    The order the package answers in stands; this command does not reorder a second way.
    """
    what = "the marked word" if marking else "the words"
    unknown = "whether the mark was set is not known" if marking else "the insider words are not known"
    try:
        printed = json.loads(text)
        if marking:
            return _checked_word(printed, terms)
        if not isinstance(printed, dict) or not isinstance(printed.get("words"), list):
            raise ValueError("no list of words")
        return [_checked_word(one, terms) for one in printed["words"]]
    except (TypeError, ValueError):
        sys.exit(f"factory: {WORDS_COMMAND} printed {what} that could not be read, so {unknown}")


def _package_words(arguments):
    """Runs the package's word record program and hands back what it printed.

    This command writes no mark itself: the package keeps the record, and the rewriter
    reads its marks there.
    """
    command = words_command()
    if command is None:
        sys.exit(f"factory: {WORDS_COMMAND} is not installed on this Mac, so the insider words cannot be read or marked")
    unknown = "whether the mark was set is not known" if arguments else "the insider words are not known"
    limit = _limit_seconds("on")
    try:
        result = run_bounded([command, *arguments], default_timeout=limit)
    except OSError as error:
        sys.exit(f"factory: {WORDS_COMMAND} could not be started ({error.strerror or error})")
    except UnicodeDecodeError:
        sys.exit(f"factory: {WORDS_COMMAND} printed an answer that could not be read, so {unknown}")
    if result is None:
        sys.exit(f"factory: {WORDS_COMMAND} gave no answer within {limit:g} seconds, so {unknown}")
    if result.returncode != 0:
        reason = (result.stderr or "").strip()
        if reason:
            sys.exit(f"factory: {reason}")
        sys.exit(f"factory: {WORDS_COMMAND} ended with status {result.returncode}, so {unknown}")
    return result.stdout


def _shown_word(item):
    """One word as a person reads it in the list: how often it came up, the glossary state, the mark."""
    times = "time" if item["reworded"] == 1 else "times"
    glossary = "in the glossary" if item["in_glossary"] else "not in the glossary"
    mark = item["mark"]
    marked = "mark: known" if mark == "known" else "mark: explain" if mark == "explain" else "not marked (explained)"
    return f"{item['word']}: reworded {item['reworded']} {times} (kept {item['kept']}), {glossary}, {marked}"


def words(argv):
    """`factory words [--json]`, `--know <word>` or `--explain <word>` (see the top of this module)."""
    as_json, mark, word, rest = False, None, None, list(argv)
    while rest:
        argument = rest.pop(0)
        if argument == "--json" and not as_json:
            as_json = True
        elif argument in ("--know", "--explain") and mark is None and rest and rest[0] not in ("--json", "--know", "--explain"):
            mark, word = argument[2:], rest.pop(0)
        else:
            sys.exit(f"factory: words takes --json, --know <word> or --explain <word>\n{verb_usage('words')}")
    if mark is not None and not word:
        sys.exit(f"factory: words takes --json, --know <word> or --explain <word>\n{verb_usage('words')}")
    terms = _glossary_terms()
    printed = _package_words([] if mark is None else [f"--{mark}", word])
    shown = _words_printed(printed, mark is not None, terms)
    if mark is not None:
        print(json.dumps(shown, indent=2) if as_json else _shown_word(shown))
        return
    if as_json:
        print(json.dumps({"words": shown}, indent=2))
    elif shown:
        print("\n".join(_shown_word(one) for one in shown))
    else:
        print("No insider words have been recorded yet.")
