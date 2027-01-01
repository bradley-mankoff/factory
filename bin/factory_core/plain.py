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

What is kept stands in one small file for each message and the Bead it was put on, under
`plain/` in the Factory's own folder, named by that Bead and the SHA-256 of the message's
readable text with Markdown marks and runs of spaces taken out (by the hash alone where a
message has no Bead), so the same words however spaced or marked up keep one file for their
Bead, and the same words on two Beads keep a file each and share nothing — which quoted
words are his depends on the Bead. Putting a question again rewords it again and replaces
its file. Beside the two texts it holds the Bead and kind, the setting it ran under, the moment,
the seconds it took, how
it ended, the tokens used where the rewriter gave them, the model where it named one, and
whether the background could be read (`background_read`; a background bd could not answer for
is missing, never read as none). The endings are `reworded`, `absent` (no rewriter could be
found or started), `too slow`, `refused` (exit 3), `empty` (exit 4, a model that could not be
reached or gave nothing, or exit 0 with a part missing or empty) and `unreadable` (anything
else that printed nothing readable); on every ending but `reworded` the kept plain text is the
original. Where reading the background took the time, the kept reason says how long it
took and how long the rewriter had, instead of blaming the rewriter. Files older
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
itself, those two parts of its own Spec. A quoted passage is handed over as `keep`, exact
as quoted, only where it stands — whatever the spaces and line ends — in one of the person's
recorded answers on that Bead or its Epic; an insider word an agent put in quotes is in no
answer and is reworded like any other word.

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

    factory plain --of <bead id>   what was kept for that Bead's latest question
    factory plain --mode           {"setting": ...} and nothing else, for the sister package
    factory plain --worker <file>  the background half of record: removes its request file
                                   once read, rewrites and keeps it; not for people to run
    factory words [--json]         the insider words, most often reworded first
    factory words --know <word>    mark a word known, in the package's own record
    factory words --explain <word> mark a word always explained, in that same record

`factory ask` calls `question_recorded` once a question is written, whoever asked it.
"""
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone

from factory_core import settings as settings_module
from factory_core.epics import BeadRecordUnreadable, ancestor_records
from factory_core.place import BIN, FACTORY_ROOT, LASTING_FOLDER, adopt_person_path, verb_usage
from factory_core.reads import _deadline_seconds_from_env, bd_json, run_bounded

COMMAND = "plain-voice-reword"
WORDS_COMMAND = "plain-voice-words"

FOLDER = os.path.join(FACTORY_ROOT, "plain")

# How long one rewrite may run in the call, in the background on record, and how much of an
# Epic's Spec rides along as background. The words record is a local file the package reads
# or writes itself, so its command runs under the foreground seconds too.
FOREGROUND_SECONDS = 8
BACKGROUND_SECONDS = 60
BACKGROUND_PER_EPIC = 3500

KEPT_FOR = timedelta(days=60)

# The Markdown marks taken out before a text is hashed, so bold type and spacing alone
# never make a second kept file for the same Bead's words.
_MARKDOWN_MARKS = re.compile(r"[*`_#>]")

# Quoted passages in a message, straight or curly double quotes, over as many lines as
# the passage runs to; whether one is the person's own is judged against his answers.
_QUOTED = (re.compile(r'"([^"]+)"'), re.compile(r"“([^”]+)”"))


def mode():
    """The PLAIN_WORDS setting in use, read afresh: a change counts at the next message."""
    return settings_module.get_value("PLAIN_WORDS")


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


def _rewriter_env():
    """The environment the rewriter runs under, whoever calls this module.

    The person's own PATH is adopted ahead of the caller's (place.adopt_person_path: their
    login shell's folders first), so a caller started by launchd with only its bare PATH
    still gives the rewriter a pi to run. Behind the caller's folders come the Factory's
    own commands folder, holding the Factory's pi, and the person's `~/.local/bin`.
    `PI_CODING_AGENT_DIR` is the Managers' folder, whose linked login the rewriter's pi
    reads, whatever folder the caller itself runs under.
    """
    adopt_person_path()  # its PATH already stands once each, login folders first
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
        return parts.get("question", question)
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
    out for this one."""
    return _load_kept(_kept_path(bead, text))


def _spec_parts(description):
    """The Problem Statement and Solution parts of a Spec, headed as they stand, or "" without them.

    Their texts together run to at most 3,500 characters: a part that would crowd the other
    out past the cap is cut, so both parts still stand in what is handed over, and a part
    shorter than its half hands the rest of its share to the other.
    """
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


def _collapsed(text):
    """A text with every run of spaces and line ends taken to one space."""
    return " ".join((text or "").split())


def _own_answer_words(repo, bead, epic_id, deadline):
    """The person's recorded answer words on a Bead and its Epic, under the deadline.

    One reader: asks.py's `read_answer` over each Bead's comments, so no second reading of
    what an answer is stands here. None where bd could not answer for one of them within
    the deadline: an answer that never arrived is missing, never read as no answers, and
    the caller hands every quoted passage over rather than guess at his words.
    """
    if not repo:
        return None
    from factory_core.asks import bead_comments, comment_text, read_answer

    words = []
    for who in dict.fromkeys(one for one in (bead, epic_id) if one):
        comments = bead_comments(repo, who, hard_deadline=deadline)
        if comments is None:
            return None
        for comment in comments:
            answer = read_answer(comment_text(comment))
            if answer:
                words.append(answer.words)
    return words


def _passages_to_keep(parts, answer_words):
    """The person's own quoted passages across a message's parts, exact as quoted, each exact
    spelling once and in order.

    A passage counts as his when it stands in one of his recorded answers, whatever the
    spaces and line ends: both sides are collapsed to single spaces before that comparison.
    The passage handed over is the one as it stands in the message, collapsed only for the
    comparison — so the same words quoted again with different line ends are handed over
    again in that spelling, because the rewriter is given exact passages and keeps only the
    spellings it is handed. A quoted passage in none of his answers — an insider word an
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
            collapsed = _collapsed(passage)
            if collapsed and passage not in seen and (collapsed_answers is None or any(collapsed in answer for answer in collapsed_answers)):
                passages.append(passage)
                seen.add(passage)
    return passages


def _model(answer):
    """The model an answer names as having read the message, or None where it names none."""
    model = answer.get("model") if isinstance(answer, dict) else None
    return model if isinstance(model, str) and model.strip() else None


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
    """A Bead's latest question as written, a gate's included, and whether bd could be
    read for it within the deadline: asks.py's one reader for the latest question of
    any kind. (Imported where it is used, because asks.py imports this module.)"""
    from factory_core.asks import latest_ask_occurrence

    fields, readable, _place, _count = latest_ask_occurrence(repo, bead, hard_deadline=deadline, include_gates=True)
    return (fields["question"] if fields else None), readable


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

        comments = bead_comments(repo, bead, hard_deadline=deadline)
        if comments is None:
            return True
        place = None
        for index, comment in enumerate(comments):
            fields = parse_gate_ask(comment_text(comment))
            if fields and _normalized(fields["question"]) == _normalized(question):
                place = index
        if place is None:
            return False
        for later in comments[place + 1 :]:
            answer = read_answer(comment_text(later))
            if answer and answer.words.startswith(("approved gate Run ", "rejected gate Run ")):
                return False
        return True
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
        if name.endswith(".request.json"):
            try:
                if datetime.fromtimestamp(os.path.getmtime(os.path.join(FOLDER, name)), timezone.utc) < request_cutoff:
                    os.unlink(os.path.join(FOLDER, name))
            except OSError:
                pass
            continue
        if not name.endswith(".json"):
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


def _background_time_reason(limit, took, had=None):
    """Why a rewrite was too slow, in seconds the study can count: how long gathering the
    background took, and how long the rewriter had of the limit that was left to it."""
    if had is None:
        return f"reading the background took {took:g} seconds and used up the {limit:g}, so the rewriter was never started"
    return f"no answer within the {had:g} seconds left to it (reading the background took {took:g} of the {limit:g})"


def rewrite_and_keep(payload):
    """Rewrites one recorded message through the rewriter and keeps both texts, however it ends.

    The payload is one question as `factory ask` wrote it: bead, kind, question, its round
    parts where it has them, the folder it was asked in and the setting it runs under. Answers
    the kept record. Every asking is reworded again — a question put again, on its Bead or
    another, is never handed a version kept for an earlier asking, whose record of his words
    may not be this Bead's — and replaces that Bead's own file. A kept file is left for every
    ending, failures included, so the study sees what would have been shown and why it was
    not. One deadline bounds the rewrite: every bd read gathering its background and the
    rewriter alike run to it, the limit being the background one on record and the foreground
    one on on, so a busy bd cannot hold the call past it; where those reads took the time,
    the kept reason says how long they took and how long the rewriter had. Old files are
    cleared only after this rewrite is kept, under a fresh deadline of the same length.
    """
    bead, kind = payload.get("bead"), payload.get("kind")
    question, round_parts = payload.get("question", ""), payload.get("round")
    parts = parts_for(question, round_parts)
    plain_parts = dict(parts)
    ending, reason, tokens, seconds, model = "absent", "", None, 0.0, None
    running_mode = payload.get("mode") or mode()
    limit = _limit_seconds(running_mode)
    kept_path = _kept_path(bead, question)
    command = rewriter_command()
    # The rewriter's environment is built before the deadline starts, so adopting the
    # person's PATH is never time taken from the rewrite itself.
    env = _rewriter_env() if command is not None else None
    deadline = time.monotonic() + limit
    gathering_started = time.monotonic()
    if payload.get("repo") and bead:
        bead_record, epic, background_read = _bead_and_epic(payload.get("repo"), bead, deadline)
        background = _background_from(bead_record, epic)
    else:
        bead_record, epic, background, background_read = None, None, "", False
    # Where the walk up to the Epic broke, his answers on it never arrived either: they
    # are unread, not none, however the Bead's own comments read. His passages are judged
    # for this Bead alone, and handed over to keep on every asking.
    epic_id = epic.get("id") if epic else None
    answer_words = None if not background_read else _own_answer_words(payload.get("repo"), bead, epic_id, deadline)
    if command is None:
        reason = f"{COMMAND} is not installed on this Mac"
    elif time.monotonic() >= deadline:
        ending = "too slow"
        reason = _background_time_reason(limit, round(time.monotonic() - gathering_started, 3))
    else:
        request = json.dumps({
            "parts": parts,
            "background": background,
            "keep": _passages_to_keep(parts, answer_words),
        })
        # Gathering the answers may itself have used the time up: then the rewriter is
        # never started, and the reason below says whose time it was.
        deadline_passed = time.monotonic() >= deadline
        started = time.monotonic()
        gathering_took = round(started - gathering_started, 3)
        rewriter_had = round(deadline - started, 3)
        failed_to_start = False
        try:
            result = run_bounded([command], hard_deadline=deadline, input=request, env=env, process_group=True)
        except OSError as error:
            result, reason = None, f"{COMMAND} could not be started ({error.strerror or error})"
            ending, failed_to_start = "absent", True
        seconds = round(time.monotonic() - started, 3)
        if result is None and not failed_to_start:
            ending = "too slow"
            reason = _background_time_reason(limit, gathering_took, None if deadline_passed else rewriter_had)
        elif result is not None:
            try:
                answer = json.loads(result.stdout)
            except ValueError:
                answer = None
            got = _answered_parts(answer, parts)
            if result.returncode == 0:
                if got is None or any(original and not got[name].strip() for name, original in parts.items()):
                    ending = "empty"
                    reason = (answer.get("reason") if isinstance(answer, dict) else "") or "the rewriter gave nothing for a part"
                else:
                    ending, plain_parts = "reworded", got
                    reason = answer.get("reason") or ""
                    tokens = _tokens(answer)
                    model = _model(answer)
            elif result.returncode == 3:
                ending = "refused"
                plain_parts = got or plain_parts
                reason = (answer.get("reason") if isinstance(answer, dict) else "") or "the rewriter's own check refused it"
                tokens = _tokens(answer)
                model = _model(answer)
            elif result.returncode == 4:
                # Exit 4 is one ending whatever set it off — a model that could not be
                # reached or one that gave nothing; the reason says which.
                ending = "empty"
                plain_parts = got or plain_parts
                reason = (answer.get("reason") if isinstance(answer, dict) else "") or "the rewriter's model could not be reached or gave nothing"
                tokens = _tokens(answer)
                model = _model(answer)
            elif result.returncode == 2:
                ending, reason = "unreadable", "the rewriter could not read its input"
            else:
                ending, reason = "unreadable", f"the rewriter ended with status {result.returncode} and printed nothing readable"
    record = {
        "bead": bead,
        "kind": kind,
        "repo": payload.get("repo"),
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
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
        "plain_question": _readable(question, round_parts, plain_parts),
        "round": round_parts,
        "plain_round": _round_from_parts(round_parts, plain_parts) if round_parts else None,
    }
    _write(kept_path, record)
    _prune(time.monotonic() + limit)
    return record


def question_recorded(bead, kind, question, round_parts=None, repo=None):
    """Records one written question for plain words, under the setting as it stands now.

    Off starts nothing. On `record` the rewrite is started detached — `factory plain --worker`
    on a request file beside the kept files — and this returns at once, so asking never waits
    for a model. On `on` the rewrite runs in the call. A failure to start or keep anything is
    warned on standard error and stops nothing: the question itself is already written.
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
    }
    try:
        if current == "record":
            os.makedirs(FOLDER, exist_ok=True)
            request = os.path.join(FOLDER, f"{_key(question)}-{os.getpid()}.request.json")
            _write(request, payload)
            subprocess.Popen(
                [os.path.join(BIN, "factory"), "plain", "--worker", request],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                cwd=payload["repo"] if os.path.isdir(payload["repo"]) else None,
                start_new_session=True,
            )
        else:
            rewrite_and_keep(payload)
    except OSError as error:
        sys.stderr.write(f"factory: warning: this question could not be handed to the plain-words rewriter ({error.strerror or error}): {question}\n")
        return False
    return True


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


def plain(argv):
    """`factory plain --of <bead id>`, `--mode`, or `--worker <file>` (see the top of this module)."""
    if argv == ["--mode"]:
        print(json.dumps({"setting": mode()}))
        return
    if len(argv) == 2 and argv[0] == "--of":
        bead = argv[1]
        question, readable = _latest_question(os.getcwd(), bead, time.monotonic() + _limit_seconds("on"))
        if not readable:
            sys.exit(f"factory: could not read the question on {bead}, so nothing was printed")
        if not question:
            sys.exit(f"factory: {bead} has no question, so nothing was kept for it")
        record = kept_for(bead, question)
        if record is None:
            print(f"factory: nothing kept for {bead}'s question yet")
            return
        print(_show_kept(record))
        return
    if len(argv) == 2 and argv[0] == "--worker":
        request = argv[1]
        try:
            with open(request, encoding="utf8") as handle:
                payload = json.load(handle)
            # The worker has the question in hand now: take its file away at once, so a
            # worker killed halfway through the rewrite leaves no copy of the text behind.
            try:
                os.unlink(request)
            except OSError:
                pass
            rewrite_and_keep(payload)
        except (OSError, ValueError) as error:
            sys.stderr.write(f"factory: warning: a background plain-words rewrite could not be kept ({error}): {request}\n")
        finally:
            try:
                os.unlink(request)
            except OSError:
                pass
        return
    sys.exit(f"factory: plain takes --of <bead id>, --mode or --worker <file>\n{verb_usage('plain')}")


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
