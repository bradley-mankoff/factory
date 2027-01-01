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

What is kept stands in one small file per message under `plain/` in the Factory's own folder,
named by the SHA-256 of the message's readable text with Markdown marks and runs of spaces
taken out, so the same text keeps one version however it is spaced or marked up. Beside the two
texts it holds the Bead and kind, the setting it ran under, the moment, the seconds it took, how
it ended, the tokens used where the rewriter gave them, the model where it named one, and
whether the background could be read (`background_read`; a background bd could not answer for
is missing, never read as none). The endings are `reworded`, `absent` (no rewriter could be
found or started), `too slow`, `refused` (exit 3), `empty` (exit 4, a model that could not be
reached or gave nothing, or exit 0 with a part missing or empty) and `unreadable` (anything
else that printed nothing readable); on every ending but `reworded` the kept plain text is the
original. Files older than 60 days go when a rewrite is kept, except one whose question still
waits — a labelled Ask by its `waiting-on-human` label, a gate question (which carries no
label, Archon's queue holding the gate) while its comment is still the Bead's latest question
with no answer after it. A file whose Bead cannot be read stays rather than going by a guess,
and a background request file left by a worker that never ran goes the same way by its age.

A plain question goes out as one part, `question`. A round goes out part by part under names
that keep each card's place — `heading`, then for each question `q<number>_title`, `q<number>_text`
(only where it has text) and `q<number>_recommended` — and is put back together with
factory_core/asks.py's own `round_text`, so the kept version is the readable text in the same
shape. The background is chosen here alone. For a Bead it is the Bead's description and the
Problem Statement and Solution parts of its Epic's Spec, the Epic's parts capped at 3,500
characters; for an Epic itself, those two parts of its own Spec. Passages in quotation marks in
the message — the person's own words quoted back to him — are handed over as `keep`, exact.

The rewriter is found first on PATH, then in the installed packages of the Managers', the Runs'
and the person's own pi folders (a `bin/plain-voice-reword` inside a package folder, or the
`node_modules/.bin` link npm makes), because pi puts no package command on PATH. One function,
`rewriter_command`, says where it is or that it is absent; `factory settings` asks it too.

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
    factory plain --worker <file>  the background half of record: rewrites and keeps one
                                   request file, then removes it; not for people to run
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
from factory_core.place import BIN, FACTORY_ROOT, LASTING_FOLDER, verb_usage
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
# never make a second kept file for the same words.
_MARKDOWN_MARKS = re.compile(r"[*`_#>]")

# The person's own quoted words in a message, straight or curly double quotes, over as many
# lines as the passage runs to.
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


def _package_command(name):
    """Where one of the package's programs is, or None where no installed package holds it.

    PATH first, then the packages install laid down in the pi folders: a git package's own
    `bin/` folder and an npm package's, and the `.bin` link npm makes for a package command.
    The one finder for both programs, so neither is searched for in a second way.
    """
    found = shutil.which(name)
    if found:
        return found
    pi_folders = (
        os.path.join(FACTORY_ROOT, "pm-agent"),
        os.path.join(FACTORY_ROOT, "pi-agent"),
        os.path.join(os.path.expanduser("~"), ".pi", "agent"),
    )
    patterns = (
        os.path.join("git", "*", "*", "*", "bin", name),
        os.path.join("npm", "node_modules", "*", "bin", name),
        os.path.join("npm", "node_modules", "@*", "*", "bin", name),
        os.path.join("npm", "node_modules", ".bin", name),
    )
    for folder in pi_folders:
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


def kept_for(text):
    """What is kept for a readable text, or None where nothing is: the one lookup by original text."""
    try:
        with open(os.path.join(FOLDER, _key(text) + ".json"), encoding="utf8") as handle:
            kept = json.load(handle)
    except (OSError, ValueError):
        return None
    return kept if isinstance(kept, dict) else None


def _spec_parts(description):
    """The Problem Statement and Solution parts of a Spec, headed as they stand, or "" without them.

    Together they run to at most 3,500 characters: a part that would crowd the other out
    past the cap is cut, so both parts still stand in what is handed over.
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
    parts = []
    if problem:
        parts.append(f"## Problem Statement\n\n{problem}")
    if solution:
        parts.append(f"## Solution\n\n{solution}")
    joined = "\n\n".join(parts)
    if len(joined) <= BACKGROUND_PER_EPIC or not (problem and solution):
        return joined[:BACKGROUND_PER_EPIC]
    overhead = len("## Problem Statement\n\n") + len("\n\n## Solution\n\n")
    budget = BACKGROUND_PER_EPIC - overhead
    # Each part keeps at least half the allowance where it has that much; a short part
    # hands its unused share to the longer one.
    reserve = min(len(solution), budget // 2)
    problem_budget = min(len(problem), budget - reserve)
    return f"## Problem Statement\n\n{problem[:problem_budget]}\n\n## Solution\n\n{solution[: budget - problem_budget]}"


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


def background_for(repo, bead, deadline):
    """The background a message about a Bead goes out with, and whether it could be read.

    For a Bead: its description and its Epic's Problem Statement and Solution parts. An
    Epic's own message carries only its two parts. Where bd could not answer, the second
    answer is False and the text is whatever was read before the walk stopped — kept
    beside that False in the kept record, never as if there were no background to read.
    """
    if not repo or not bead:
        return "", False
    record, epic, readable = _bead_and_epic(repo, bead, deadline)
    epic_parts = _spec_parts(epic.get("description") if epic else "")
    if record and record.get("issue_type") == "epic":
        return epic_parts, readable
    bits = []
    if record and (record.get("description") or "").strip():
        bits.append(record["description"].strip())
    if epic_parts:
        bits.append(epic_parts)
    return "\n\n".join(bits), readable


def _passages_to_keep(parts):
    """The quoted passages in a message's parts, exact and in order: the person's own words quoted back."""
    keep = []
    for text in parts.values():
        found = [match for pattern in _QUOTED for match in pattern.finditer(text)]
        for match in sorted(found, key=lambda one: one.start()):
            passage = match.group(1).strip()
            if passage and passage not in keep:
                keep.append(passage)
    return keep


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
    """Whether a kept file's Bead still carries its waiting question, so the file stays.

    A Bead whose labels or comments cannot be read within the deadline stays too: going
    by a guess would take a kept version the person is still to be shown. A gate question
    waits while it is still the Bead's latest question, gates included, with no answer
    standing after it — asks.py's reader and its answer shape say both.
    """
    bead, repo = record.get("bead"), record.get("repo")
    if not bead or not repo or not os.path.isdir(repo):
        return False
    if record.get("kind") == "gate":
        from factory_core.asks import bead_comments, comment_text, latest_ask_in, read_answer

        comments = bead_comments(repo, bead, hard_deadline=deadline)
        if comments is None:
            return True
        fields, place = latest_ask_in(comments, include_gates=True)
        if not fields or fields.get("kind") != "gate":
            return False
        if _normalized(record.get("question", "")) != _normalized(fields["question"]):
            return False
        return not any(read_answer(comment_text(later)) for later in comments[place + 1 :])
    labels = bd_json("-C", repo, "label", "list", bead, "--json", hard_deadline=deadline)
    if not isinstance(labels, list):
        return True
    from factory_core.asks import LABEL

    return LABEL in labels


def _prune(deadline):
    """Takes away kept files older than 60 days, except one whose question still waits.
    Every bd read taken here runs to the one deadline given."""
    try:
        names = os.listdir(FOLDER)
    except OSError:
        return
    cutoff = datetime.now(timezone.utc) - KEPT_FOR
    for name in names:
        if name.endswith(".request.json"):
            # A background request its worker never ran (the Mac slept or the worker died)
            # holds a whole question; it goes by age the same way, not for good.
            try:
                if datetime.fromtimestamp(os.path.getmtime(os.path.join(FOLDER, name)), timezone.utc) < cutoff:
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


def rewrite_and_keep(payload):
    """Rewrites one recorded message through the rewriter and keeps both texts, however it ends.

    The payload is one question as `factory ask` wrote it: bead, kind, question, its round
    parts where it has them, the folder it was asked in and the setting it runs under. Answers
    the kept record. A kept file is left for every ending, failures included, so the study
    sees what would have been shown and why it was not. One deadline bounds the whole call:
    every bd read in it and the rewriter alike run to it, the limit being the background one
    on record and the foreground one on on, so a busy bd cannot hold the call past it.
    """
    bead, kind = payload.get("bead"), payload.get("kind")
    question, round_parts = payload.get("question", ""), payload.get("round")
    parts = parts_for(question, round_parts)
    plain_parts = dict(parts)
    ending, reason, tokens, seconds, model = "absent", "", None, 0.0, None
    running_mode = payload.get("mode") or mode()
    limit = _limit_seconds(running_mode)
    deadline = time.monotonic() + limit
    _prune(deadline)
    background, background_read = background_for(payload.get("repo"), bead, deadline)
    command = rewriter_command()
    if command is None:
        reason = f"{COMMAND} is not installed on this Mac"
    else:
        request = json.dumps({
            "parts": parts,
            "background": background,
            "keep": _passages_to_keep(parts),
        })
        started = time.monotonic()
        failed_to_start = False
        try:
            result = run_bounded([command], hard_deadline=deadline, input=request)
        except OSError as error:
            result, reason = None, f"{COMMAND} could not be started ({error.strerror or error})"
            ending, failed_to_start = "absent", True
        seconds = round(time.monotonic() - started, 3)
        if result is None and not failed_to_start:
            ending = "too slow"
            reason = f"no answer within {limit:g} seconds"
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
    _write(os.path.join(FOLDER, _key(question) + ".json"), record)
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
    """One kept question as `factory plain --of` prints it: both texts with how the rewrite ended."""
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
        record = kept_for(question)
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
