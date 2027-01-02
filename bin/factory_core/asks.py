"""Asks: the one place what waits on the Human is written, listed and marked done.

`factory asks` reads the projects in ~/.config/factory/projects and lists each Ask with its
project, kind, Bead, status, question, how to answer, when it was asked and the pane that
asked it, and in its JSON form with an id, which `factory answer --ask` takes: the open Asks,
and the answered ones beside them until their Manager marks the answer acted on with
`factory acted`, so an answer whose Notice was lost still shows. An Ask is
listed whatever its Bead's status, closed Beads included, so an open question never vanishes
when its Bead closes. --open leaves the answered ones out. --project limits the list to one project. A Project Manager runs in the checkout
pm was typed in and the projects file can list linked checkouts beside main checkouts, so
--project matches either spelling and resolves a linked worktree to its main checkout before
matching, in the way an EM leading its Epic's worktree reads the same Asks as its project's
Project Managers; checkouts sharing one Beads database are read once, grouped by
bin/beads-groups (fac-uf8d.1, fac-uf8d.3). A gate is listed while its
project's Archon queue lists the Run paused at it, with the Run's id and the Bead the Run's
message names, and with the private link to its demo when the Mac's Profile names
DEMOS_URL and the demo is there, as `slideshow` or as `video` by its kind, which
bin/demos-link owns; the link is named in the text
list too, so the Human can tap it wherever the list is shown. Its JSON form is what
screens such as archon-bar read, so they never reimplement the list. An Ask's id there is plain
text to its callers: the id bd gives the Ask's comment, and for a gate one made from its Run and
the moment Archon paused it, because a question's words and the minute it was asked can both come
again on the same Bead or Run. Every read is
bounded: one read gets at most 120 seconds and the whole command at most 120 seconds
naming one project or 300 seconds over every project, and a project whose read is cut
off starts no remaining reads. Its list is then incomplete: the Asks read are still
printed, the project is named on standard error, and the command exits nonzero, so no
caller reads it as nothing waiting. `factory asks --gates --json` over every project
(the status page's one gates read for a build) likewise exits nonzero when a project's
gates read could not finish — Archon refused its queue or a Run behind a gate, the
read was cut off at a limit, or the paused Runs could not be read — printing the gates
it did read and naming each unfinished reader repo on standard error in one
`factory: unfinished gates:` line, so the page keeps that project's gates last shown
while an answered gate whose own read finished still leaves. With --gates, one read of
the paused Runs on this Mac comes first, and only the projects one of them belongs to are
asked for their queue: nearly always there is none, and starting Archon once for each
project kept two processor cores busy behind an open status page (fac-as77.24.20).
`factory asks --project <folder>` naming a project whose Beads bd cannot read at all
likewise exits nonzero, while such a project in a Mac-wide list is only reported and
skipped, as before. With `--project`, a failed read
an open question depends on likewise exits nonzero after printing the Asks that were
read, with each failed read named on standard error: a project's Beads, Archon's queue
of gates, or the Run behind a gate when Archon could not answer for it. A paused Run
whose message was read and names no Bead is not a failed read: it keeps its skipped line
on standard error and changes no exit code, because failing every lookup while that Run
waits would hide every other question behind it. One read of a project's Bead Asks is
one `bd export` to standard output, with or without `--open`: it carries every Bead
with its labels, status and comments, however many questions there are, in place of
labelled lists and a comments read per Bead, and `--open` lists only the open ones from
it. An export cut off at a limit, refused, or printing a line that is not JSON is a
project whose Beads could not be read, never a project with no questions, under the
same exit rules. The
seconds can be shortened for tests through FACTORY_ASKS_READ_TIMEOUT_SECONDS,
FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS and FACTORY_ASKS_TIMEOUT_SECONDS (fac-as77.141).
A listed folder that is gone, or a project with no Asks, contributes nothing and does
not fail the command; a project whose Beads or Archon cannot be read is reported and
skipped in a Mac-wide list, so one broken project never hides the rest. A listed folder
with no Beads is named in one plain sentence,
`<folder> is not a Factory project yet (it has no Beads)`, instead of bd's error, and `factory asks --project <folder>` pointed at such a folder prints nothing
and ends well, because a folder outside any project has no Asks (fac-as77.78). A `--project` naming a folder that does not exist, or a repo with Beads that is
not on this Mac's list of projects, ends nonzero naming the value given, with and without `--json`, so a mistyped folder never reads as "no question waits"
(fac-as77.179.10).

`factory ask` writes the comment first and the label second. When bd refuses the Bead (a
mistyped id, a folder with no Beads) the command ends with a factory: line naming the Bead
and writes nothing else, so a Bead that is labelled always carries an Ask to read. `factory
ask <bead id> gate <question>` records a gate's question on its Bead, with no how to answer
and no label: the gate waits in Archon's queue already and is answered there with its Run's
id, and a label would make `factory asks` read a second, stale copy of it. So the record is no
question waiting there: it is written beside one that waits, and never covers it.

A Bead holds one waiting question. While one waits, `factory ask` writes nothing and names it with
the pane that asked, because every screen shows only the latest one and the first would never be
answered. `--replace` after the kind puts the new question in its place, for a Manager that
corrects its own. `factory ask` and `factory answer` take turns at each Bead (one_at_a_time), from
the first check until all is written.

A grilling Ask is asked with its parts: `factory ask <bead id> grilling --round` reads one
JSON object on standard input (a heading and each question's text may be left out; each
question's number, title and recommended answer may not), writes the readable question
from those parts, and refuses a round given any other way in one sentence showing the
shape it wants, with nothing written. A landing Ask may name its change before its
question, `factory ask <bead id> landing --change "<address or branch>" "<the question>"`;
left out, the page shows the branch it already reads for that Bead. In the comment, a
round's parts or a landing's change stands one line ahead of the `Question:` line, as
`Parts: <the JSON on one line>` or `Change: <address or branch>`, and everything from
`Question:` on is the question and is never read as a field, so a question holding lines
that start `Asked: ` or `Parts: ` is read back whole. `factory asks --json` gives the
parts as `round` and the change as `change`, beside the readable `question`. Under
PLAIN_WORDS=on its JSON is what screens read, so there `question` and `round` hold his
version and `original` and `original_round` hold what was written, with `not_reworded`
where his version is the original; the text form, which agents read, stays as written,
byte for byte. On record and off the JSON carries no original fields and shows the
question as written, exactly as before (factory_core/plain.py).

Once the Ask is written, `factory ask` prints one line saying the question is to be shown
in full in the pane, once: not again where it already stands there. The status page keeps
the question from then on, so no later message need print it again. Before it is written,
the question also goes to the plain-words rewriter (factory_core/plain.py) under the
PLAIN_WORDS setting: on on it is reworded in this call before the comment, the label or
the news exists, so he never sees it unreworded while that runs; on record its rewrite is
started in the background here; on off nothing is started. Once a `spec-review` question is
written, the plan it asks about is reworded in the background on on and record alike, and
`factory ask` does not wait for it. The question also goes into
the news (factory_core/news.py), which wakes nobody, carrying it as written as it always
did. The Ask's
comment also records the pane that asked it, from the caller's
`FACTORY_PM_AGENT` when the caller names one, so the answer can go back to that pane
(fac-as77.1.1). A caller naming no pane records none, as every caller did before this was
recorded, and such an Ask is read as the project's Project Manager's.

`factory acted [--all] <bead id> [--close "<reason>"]` is the Manager's one explicit
"I have acted on this answer", run in the project's folder like `factory answer`. An Ask is
open while its Bead carries `waiting-on-human`, answered once `factory answer` swaps that
label for `answered`, and done once its Manager runs `factory acted`. It refuses,
writing nothing, a Bead carrying no `answered` label: a mistyped id never closes or changes
the wrong Bead, not even with --close. The answers it marks are the answer comments on the
Bead ("The Human's answer, <date>: ..." and the GM's form) that no genuine acted-on comment
has taken off the waiting list. Reading the Bead's comments in order, an acted-on comment
counts only in the exact whole-comment shape `factory acted` itself writes — `Acted on
<each answer's date>'s answer, <the acting date>`, with `, by <pane>` when the caller named
one — and it takes one answer off the waiting list for each answer it names, the earliest
waiting answer with that date first, so a second answer in the same minute stays waiting.
Any other comment, follow-through prose beginning "Acted on" included, takes nothing off,
so prose between two answers never hides the newer one. When two or more answers have not
been marked acted on and --all was not given, it refuses, writes nothing, and names each
answer with its date and words, so acting on an older answer never hides a newer one;
--all marks them all when the Manager has acted on each. Otherwise it writes one dated
comment first, `Acted on <the answer's date>'s answer, <now>` with the acting pane from
`FACTORY_PM_AGENT` when the caller names one (with --all, naming each answer's date), then
removes the `answered` label, then, with --close, closes the Bead with the given reason.
Comment first and label second follows `factory answer`'s order, so a Bead without the label
always carries the record of why. Where genuine acted-on comments have already taken every
answer present off the waiting list while the `answered` label remains — a run interrupted
after its comment and before the label came off — rerunning writes no second comment: it
removes the label and, with --close, closes the Bead. A waiting list emptied by no genuine
comment naming an answer present is refused with nothing written. It never touches
`waiting-on-human`: a newer open Ask on the same Bead stays open, and its answer puts
`answered` back when it comes. It works on a Bead that is already closed, and --close on
one leaves it closed. Nothing else ever marks an
answer acted on: not the Bead closing, not a comment saying the work was done, not a Notice
delivered, not time passing, so an answer nobody acted on stays listed even on a closed Bead.
A Manager that instead closes the Bead with `bd close`, or with `bd update` and `--status
closed`, while an answered Ask still stands gets one line in that command's output in its own
conversation, naming the Bead, the Ask's kind and `factory acted <bead id>`; nothing is
refused or cleared there, and `factory asks` keeps listing the Ask until the Manager runs
`factory acted` (fac-as77.126.2).

An answer the person typed in his own words carries no mark, and no program guesses at it.
The Manager that reads it can say how it read it, once, with `factory answer --yes` or
`--no` on the Bead where no question waits (factory_core.answers): that writes one dated
reading comment here — `Read <the answer's date>'s answer as yes|no, <now>[, by <pane>]` —
beside his words as typed, never a second question or answer. `ask_and_its_answer` reads
that reading back as the answer's mark where the answer has none, so the answer counts as
that yes or no wherever the Factory asks, moving develop onto main included. A reading is
neither an Ask nor an answer: `unacted_answers` does not count it, so `factory acted` still
marks the one answer, and a reading is refused where the answer already carries a mark or
a reading, has been marked acted on, or belongs to a grilling round.
"""
from collections import namedtuple
from contextlib import contextmanager
from datetime import datetime
import fcntl
import json
import os
import re
import sys
import zlib

from factory_core.reads import (
    ASK_PROJECT_TIMEOUT_SECONDS, ASK_READ_TIMEOUT_SECONDS, ASK_TIMEOUT_SECONDS, AskReadLimits,
    _deadline_seconds_from_env, archon_list, bd_json, bd_write, local_date, run_bd, run_bounded,
    stop_reads_when_signalled,
)
from factory_core.place import BIN, FACTORY_DEMOS, FACTORY_ROOT, file_value, verb_usage
from factory_core.projects import (
    NO_BEADS_NOTE, exported_beads, listed_repos, main_checkout, not_a_project, project_name,
    repo_groups, same_repo,
)
from factory_core.epics import LANDING_USED, bead_record
from factory_core.runs import going, run_details
from factory_core import news, plain
from factory_core.managers import checkout_for_label, project_of_folder


# A gate is the one kind Archon holds, and is answered with one of two words: approve
# alone, or reject and the Human's words after it, which the rework reads as its reason.
GATE = "gate"


LANDING = "landing"


GRILLING = "grilling"


APPROVE = "approve"


REJECT = "reject"


KINDS = ("decision", GRILLING, "spec-review", LANDING, GATE)


LABEL = "waiting-on-human"


ANSWERED = "answered"


# How an acted-on comment opens on the Bead, written by `factory acted`. The opening alone
# never counts: only the exact whole-comment shape below marks an answer acted on.
ACTED_ON_PREFIX = "Acted on "


# How a reading comment opens on the Bead, written by reading an answer already recorded
# (factory_core.answers). The opening alone never counts: only the exact whole-comment
# shape below is a reading, as for an acted-on comment.
READING_PREFIX = "Read "


# The date every dated comment carries, named once so the comments `factory acted`
# writes and the patterns that read them back cannot drift apart.
_DATE_STAMP = r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}"


# One answer comment as `factory answer` writes it: its date and its words, which
# `factory acted` names when it marks the answer acted on.
ANSWER_PATTERN = re.compile(
    r"^The Human's answer, "
    r"(?P<date>" + _DATE_STAMP + r")"
    r"(?: \((?P<mark>yes|no)\))?: (?P<words>.*)$",
    re.DOTALL,
)


# One acted-on comment in the exact whole-comment shape `factory acted` writes: `Acted on`
# and each answer it acted on named by its date, joined by " and ", then the acting date,
# then ", by <pane>" when the caller named a pane, and nothing else. Follow-through prose
# beginning "Acted on" is not this shape and takes no answer off the waiting list.
ACTED_ON_PATTERN = re.compile(
    r"^" + re.escape(ACTED_ON_PREFIX)
    + r"(?P<named>(?:" + _DATE_STAMP + r"'s answer)"
    + r"(?: and (?:" + _DATE_STAMP + r"'s answer))*)"
    + r", (?:" + _DATE_STAMP + r")"
    + r"(?:, by \S+)?$"
)


# The dates one acted-on comment names, in the order it names them.
ACTED_ON_NAMED_DATE = re.compile(r"(" + _DATE_STAMP + r")'s answer")


# One reading comment in the exact whole-comment shape reading an answer writes: the answer
# it reads named by its date, whether it means yes or no, then the reading date, then
# ", by <pane>" when the caller named one, and nothing else. Prose beginning "Read" is
# not this shape and reads no answer.
READING_PATTERN = re.compile(
    r"^" + re.escape(READING_PREFIX)
    + r"(?P<answer_date>" + _DATE_STAMP + r")'s answer as (?P<mark>yes|no)"
    + r", (?P<date>" + _DATE_STAMP + r")"
    + r"(?:, by \S+)?$"
)


# The prefix each field of an Ask's comment starts with, apart from the first line, which
# names the kind. One map writes the comment and reads it back, so the two cannot drift.
PREFIXES = {
    "asked": "Asked: ",
    "asking_pane": "Asked by: ",
    "how_to_answer": "How to answer: ",
    "parts": "Parts: ",
    "change": "Change: ",
    "question": "Question: ",
}


# The fields every Ask's comment carries. The asking pane, a round's parts and a
# landing's change are the fields a comment may lack — the pane recorded only when
# the caller named one, the parts and change only on the Asks that carry them — so
# they are left out here rather than listed a second time where parse_ask checks.
REQUIRED_FIELDS = ("asked", "how_to_answer", "question")


# The one sentence a round given without its parts is refused with, showing the
# shape `factory ask <bead id> grilling --round` wants on standard input.
ROUND_REFUSAL = (
    'factory: a round asked with --round is JSON on standard input like '
    '{"heading": "Round 2", "questions": [{"number": 4, "title": "title", "text": "text", "recommended": "recommended"}]}.'
)


def normalize_round(data):
    """A round as its parts, or None when `data` is not one a grilling Ask can carry.

    The parts are its heading (empty when left out) and its questions in order, each
    with its number, title, text (empty when left out) and recommended answer. A
    round with no questions, a repeated number, or a question lacking its title or
    its recommended answer is no round here, so a Manager still wording a round as
    plain text is refused rather than losing its cards without knowing.
    """
    if not isinstance(data, dict):
        return None
    heading = data.get("heading", "")
    questions = data.get("questions")
    if not isinstance(heading, str) or not isinstance(questions, list) or not questions:
        return None
    numbers = set()
    carried = []
    for question in questions:
        if not isinstance(question, dict):
            return None
        number, title = question.get("number"), question.get("title")
        text, recommended = question.get("text", ""), question.get("recommended")
        if type(number) is not int or number in numbers:
            return None
        if not isinstance(title, str) or not title.strip():
            return None
        if not isinstance(text, str) or not isinstance(recommended, str) or not recommended.strip():
            return None
        numbers.add(number)
        carried.append({"number": number, "title": title, "text": text, "recommended": recommended})
    return {"heading": heading, "questions": carried}


def round_from_json(text):
    """The round a JSON text carries, on a `Parts:` line or standard input, or None."""
    try:
        return normalize_round(json.loads(text))
    except (TypeError, ValueError):
        return None


def round_text(round_parts):
    """The readable question a round's parts are written as, so the round is written once."""
    blocks = []
    for question in round_parts["questions"]:
        lines = [f"❓ **Q{question['number']}** - **{question['title']}**"]
        if question["text"]:
            lines += ["", question["text"]]
        lines += ["", f"➡️ {question['recommended']}"]
        blocks.append("\n".join(lines))
    body = "\n\n---\n\n".join(blocks)
    return f"{round_parts['heading']}\n\n{body}" if round_parts["heading"] else body


def beside_question(fields):
    """A round's parts and a landing's change, as `round` and `change` ride beside the
    readable question in every list of Asks: only those this Ask has."""
    return {name: fields[name] for name in ("round", "change") if fields.get(name)}


def ask_record(bead, kind, question, round_parts=None, change=None, asked=None, pane=None):
    """An Ask as it is written: its fields, its project and folder.

    A gate records no how to answer: a gate is answered with its Run's id, which only
    Archon's queue names, so its comment is a record rather than a listable Ask. A
    grilling round's parts and a landing's change ride beside the readable question.
    `asked` and `pane` are for bin/daily-promotion, which runs in no Manager's pane: the
    morning it runs under, and the Project Manager the answer's Notice goes to.
    """
    repo = os.getcwd()
    return {
        "project": project_of_folder(repo),
        "repo": repo,
        "asking_pane": pane or os.environ.get("FACTORY_PM_AGENT") or None,
        "bead": bead,
        "kind": kind,
        "question": question,
        "round": round_parts,
        "change": change,
        "how_to_answer": None if kind == GATE else f'factory answer {bead} "<your answer>"',
        "asked": asked or datetime.now().strftime("%Y-%m-%d %H:%M"),
    }


def ask_comment(record):
    """An Ask's comment: its kind, when it was asked, the pane that asked it when the caller
    named one, how to answer and its question.

    It reads what `ask_record` built, so the comment and the record cannot disagree.
    """
    lines = [f"Ask: {record['kind']}", PREFIXES["asked"] + record["asked"]]
    if record.get("asking_pane"):
        lines.append(PREFIXES["asking_pane"] + record["asking_pane"])
    if record["how_to_answer"]:
        lines.append(PREFIXES["how_to_answer"] + record["how_to_answer"])
    if record.get("round"):
        lines.append(PREFIXES["parts"] + json.dumps(record["round"], ensure_ascii=False, separators=(",", ":")))
    if record.get("change"):
        lines.append(PREFIXES["change"] + record["change"])
    lines.append(PREFIXES["question"] + record["question"])
    return "\n".join(lines)


@contextmanager
def one_at_a_time(name):
    """Holds a Bead, or the Run of a gate, so that no other question or answer is written there meanwhile.

    Each name locks one byte of a single file, so no file is left behind for every Bead there ever
    was, and two names that fall on the same byte only wait for each other. The system frees the
    byte when the command ends, however it ends. bd also takes an id without its project's prefix,
    so only what follows the last dash counts.
    """
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(os.path.join(FACTORY_ROOT, "asks.lock"), "a") as handle:
        fcntl.lockf(handle, fcntl.LOCK_EX, 1, zlib.crc32(name.rsplit("-", 1)[-1].encode()))
        yield


def named_manager_pane(repo):
    """The pane a project names for its Project Manager, who asked whatever records no asker; None without one."""
    return file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_PM_AGENT") or None


def open_question(bead):
    """The fields of the question waiting on a Bead: None where none waits, and {} where the label
    stands with no question behind it. Ends the command when bd cannot read either."""
    labels = bd_json("label", "list", bead, "--json")
    if not isinstance(labels, list):
        sys.exit(f"factory: could not read the labels on {bead}, so nothing was recorded")
    if LABEL not in labels:
        return None
    fields, readable, _place, _count = latest_ask_occurrence(os.getcwd(), bead)
    if not readable:
        sys.exit(f"factory: could not read the question on {bead}, so nothing was recorded")
    return fields or {}


def _refuse_a_second_question(bead, kind):
    """Ends the command with nothing written while a question waits on the Bead, naming it."""
    waiting = open_question(bead)
    if not waiting:
        # Also where the label stands alone, which no screen shows as a question.
        return
    asker = (
        waiting.get("asking_pane")
        or named_manager_pane(main_checkout(os.getcwd()))
        or "the project's Project Manager"
    )
    question = "\n".join(f"  {line}" for line in waiting["question"].split("\n"))
    sys.exit(
        f"factory: a {waiting['kind']} question asked by {asker} already waits on {bead}, so nothing was written:\n"
        f"{question}\n"
        "It must be answered first. Only to correct a question of your own, put the new one in its place: "
        f"factory ask {bead} {kind} --replace ..."
    )


def question_news_text(project, bead, kind, question):
    """The news sentence a new question is kept under, as `factory ask` writes it.

    The one wording of it: the door reads an open question's news event back by this
    sentence under its wrapper, so the writer and the reader cannot drift apart.
    """
    return f"New question waiting in {project} ({bead}, {kind}): {question}"


def ask(argv, asked=None, pane=None):
    if len(argv) < 2:
        sys.exit(f"factory: ask needs a Bead id, a kind and a question\n{verb_usage('ask')}")
    bead, kind, *words = argv
    if kind not in KINDS:
        sys.exit(f"factory: unknown kind '{kind}'; the kinds are {', '.join(KINDS)}")
    round_parts, change, replace, as_parts = None, None, False, False
    own_flag = {GRILLING: "--round", LANDING: "--change"}.get(kind)
    while words and words[0] in ("--replace", own_flag):
        flag, *words = words
        if flag == "--replace":
            replace = True
        elif flag == "--round":
            as_parts = True
        else:
            change, words = "".join(words[:1]).strip(), words[1:]
            if not change or "\n" in change or "\r" in change:
                sys.exit(f"factory: --change needs the address or branch after it\n{verb_usage('ask')}")
    if kind == GRILLING:
        # A round is asked with its parts, never as plain words: a Manager still
        # wording it the old way would lose its cards without knowing.
        if not as_parts or words:
            sys.exit(ROUND_REFUSAL)
        round_parts = round_from_json(sys.stdin.read())
        if round_parts is None:
            sys.exit(ROUND_REFUSAL)
        question = round_text(round_parts)
    else:
        # The rest is one question: a shell that does not quote it still asks the whole thing.
        question = " ".join(words)
        if not question:
            sys.exit(f"factory: ask needs a Bead id, a kind and a question\n{verb_usage('ask')}")
    record = ask_record(bead, kind, question, round_parts, change, asked, pane)
    with one_at_a_time(bead):
        if kind != GATE and not replace:
            _refuse_a_second_question(bead, kind)
        # Reworded before it can be seen: on on this runs in the call and no screen can
        # list the Ask until its version is kept or its ending is; on record the
        # background worker is started here and this command does not wait for it; on off
        # nothing is started (factory_core/plain.py).
        plain.reword_before_writing(bead, kind, question, round_parts, record["repo"])
        # The comment first, so the label never advertises an Ask with no fields to read.
        bd_write(bead, "comments", "add", bead, ask_comment(record))
        if kind != GATE:
            bd_write(bead, "label", "add", bead, LABEL)
        if kind == LANDING:
            # A fresh landing Ask starts unused: whatever an earlier approval landed is
            # history, and this Ask's answer must be asked for again (fac-as77.1.5).
            bd_write(bead, "label", "remove", bead, LANDING_USED)
    if kind == "spec-review":
        plain.reword_plan(bead, record["repo"])
    news.happened(news.QUESTION, record["project"], question_news_text(record["project"], bead, kind, question))
    delivery = "show the question in full in the pane, once: not again where it already stands there."
    if kind == GATE:
        # A gate waits in Archon's queue, so its record carries no label: a label would make
        # `factory asks` read a second, stale copy of the same gate.
        print(f"factory: {bead} records a Human gate's question; Archon's queue holds the gate; {delivery}")
    else:
        print(f"factory: {bead} is now an Ask waiting on the Human: {kind}; {delivery}")


def _ask_fields(text):
    """An Ask comment's fields as written, kind included, or None when it opens with no kind.

    Everything from the `Question:` line on is the question and is never read as a
    field, so a question holding lines that start with a field's prefix is read
    back whole and the Ask's own fields stand as they were written. Which fields a
    comment must carry is each reader's own check below.
    """
    lines = text.split("\n")
    if not lines[0].startswith("Ask: "):
        return None
    fields = {}
    for line in lines[1:]:
        if "question" in fields:
            fields["question"] += "\n" + line
            continue
        for field, prefix in PREFIXES.items():
            if line.startswith(prefix):
                fields[field] = line[len(prefix) :]
                break
    fields["kind"] = lines[0][len("Ask: ") :].strip()
    return fields


def parse_ask(text):
    """An Ask's fields from its comment, or None when the comment is not an Ask's.

    A round's `Parts:` line is read here into `round`, so no caller parses it again.
    """
    fields = _ask_fields(text)
    # The asking pane, a round's parts and a landing's change may each be missing: the
    # pane is recorded only when the caller named one — an Ask made before panes were
    # recorded has none, and reads as the project's Project Manager's instead — and the
    # parts and the change ride only on the Asks that carry them.
    if fields is None or not all(field in fields for field in REQUIRED_FIELDS):
        return None
    round_parts = round_from_json(fields.pop("parts", ""))
    if round_parts is not None:
        fields["round"] = round_parts
    return fields


def parse_gate_ask(text):
    """A gate's recorded question from its comment, or None when the comment is no gate's.

    A gate record (`factory ask <bead> gate ...`) carries no how-to-answer and no label —
    Archon's queue holds the gate — so `parse_ask` finds no Ask there. Its fields are the
    asked minute, the asking pane where one was named and the question, read back whole
    from the `Question:` line as every Ask is.
    """
    fields = _ask_fields(text)
    if fields is None or fields["kind"] != GATE:
        return None
    if "how_to_answer" in fields or not all(field in fields for field in ("asked", "question")):
        return None
    fields.pop("parts", None)
    fields.pop("change", None)
    return fields


# No Beads handed in: the caller makes the project's one export read itself, as every caller
# did before a long-lived server could hand in the read it already made for another part.
# A handed-in None is that read's failure, never this mark: the two must not be read alike.
NOT_READ = object()


def project_asks(repo, open_only=False, limits=None, beads=NOT_READ):
    """One project's Asks, open ones first and then answered ones, from one bd export.

    One `bd export` read supplies the labels and comments of every Bead, however
    many questions there are, in place of two labelled lists and a comments read per Bead,
    with or without `open_only`: `--open` lists only the open ones from that one read. Each
    Bead's latest Ask-shaped comment holds its fields, with its comments after it scanned for
    a GM-marked answer, exactly as the per-Bead comments reads read them before. A Bead
    carrying both labels is listed once, as open, and a Bead is listed whatever its status,
    closed Beads included, because the export carries every Bead and the list reads no status.
    Answers the Asks and whether a read an open question depends on could not be read: the
    export, on which every question depends, refused, cut off at `limits`, or printing a line
    that is not JSON, after which the project is reported skipped and contributes no Asks,
    never a list read as nothing waiting. A project already cut off at a limit starts no read.
    Beads handed in are that one export read already made — or None where it could not be
    read, which answers the same failure without reading again; the rows are read, never changed.
    """
    if not os.path.isdir(repo):
        return [], False
    if beads is NOT_READ and limits is not None and limits.cut_off:
        return [], False
    project = project_name(repo)
    # An Ask with no recorded asker is the project's Project Manager's, the way every Ask was
    # before asking panes were recorded, so the list names that pane for it (fac-as77.1.1).
    manager_pane = named_manager_pane(repo)
    if beads is NOT_READ:
        beads = exported_beads(repo, limits=limits)
        if beads is None:
            # The one export is the whole read: report it once, and every open
            # question depends on it, so the failure answers True.
            print(f"factory: skipped {project}: bd could not read its Beads", file=sys.stderr)
            return [], True
    elif beads is None:
        return [], True
    found = []
    seen = set()
    passes = [("open", LABEL)]
    if not open_only:
        passes.append(("answered", ANSWERED))
    for status, label in passes:
        for bead in beads:
            if label not in (bead.get("labels") or []):
                continue
            if bead["id"] in seen:
                continue
            seen.add(bead["id"])
            comments = bead.get("comments") or []
            fields, index = latest_ask_in(comments)
            if fields:
                entry = {
                    "project": project,
                    "id": fields["id"],
                    "kind": fields["kind"],
                    "bead": bead["id"],
                    "status": status,
                    "question": fields["question"],
                    "how_to_answer": fields["how_to_answer"],
                    "asked": fields["asked"],
                    "asking_pane": fields.get("asking_pane") or manager_pane,
                }
                entry.update(beside_question(fields))
                found.append(entry)
    return found, False


def is_human_gate(item):
    """True when one Archon attention item is a Human gate: a wait on an approval.

    A usage limit, a select wait and a wait for a plain answer pause a Run too, but only an
    approval wait asks the Human to judge taste and fit, so only it is a gate.
    """
    return item.get("kind") == "attention" and item.get("form") == "approval"


def attention_run(item):
    """The Run an attention item waits on, under either Archon shape.

    Since Archon 0.15.0 a Run's fields sit under `run` (`run.id`, `run.workflow`); older
    releases named them beside the item (`runId`). The pinned Archon answers the new
    shape, and the old one is read only so a Mac mid-upgrade still lists its gates.
    """
    run = item.get("run")
    if isinstance(run, dict) and run.get("id"):
        return run.get("id")
    return item.get("runId")


def gate_ask_id(run, paused_at):
    """A gate's id: its Run and the moment Archon paused it. With no moment, what every gate's id
    on that Run starts with."""
    return f"{run}@{paused_at or ''}"


def demo_link(repo, run, kind, limits=None):
    """The private link to a gate's demo of one kind, or None when the Mac names none or it is gone.

    A link that could not be read is said on standard error, so it never passes for a demo that is gone.

    bin/demos-link owns which demo a Run left and its address. Where the Profile names no
    DEMOS_URL it answers with the file's path, which no other screen can open, so only an
    address with a scheme is carried. A project's .archon/.env names the demo
    folder install made; the Factory's own folder stands in for a project set up before
    that key existed.
    """
    demos = file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_DEMOS") or FACTORY_DEMOS
    try:
        result = run_bounded([os.path.join(BIN, "demos-link"), run, demos, kind], limits=limits)
    except OSError:
        result = None
    if result is None or result.returncode != 0:
        print(f"factory: the {kind} of gate {run} could not be read", file=sys.stderr)
        return None
    link = result.stdout.strip()
    return link if "://" in link else None


def project_gates(repo, limits=None):
    """One project's Human gates: the Runs its Archon queue lists paused at an approval wait.

    A gate lives in Archon, not on a Bead, so it is listed while the Run is in the queue and
    gone once the Run is answered; the Bead's dated comment is only the record. The Run's id
    is how `factory answer` names the gate, and its Bead is the one the Run's message names.
    A queue or a Run Archon cannot answer for is reported and skipped, so one broken project
    never hides the rest. Answers the gates and whether Archon's queue could not be read
    or Archon could not answer for a gate's Run, which a caller naming this one project
    reports as a failure beside the Asks it did read. A paused Run Archon answered for
    whose message names no Bead is not a failed read and answers False here: it keeps its
    skipped line, because failing every lookup while such a Run waits would hide every
    other question behind it (fac-as77.141.6).
    """
    if not os.path.isdir(repo):
        return [], False
    project = project_name(repo)
    # The project's Project Manager, read once for the gates naming no pane of their own.
    manager_pane = named_manager_pane(repo)
    queue = archon_list(repo, "items", "workflow", "attention", "--json", limits=limits)
    if queue is None:
        print(f"factory: skipped {project} gates: archon could not read its attention queue", file=sys.stderr)
        return [], True
    found = []
    gates_unreadable = False
    for item in queue:
        if limits is not None and limits.cut_off:
            break
        if not is_human_gate(item):
            continue
        run = attention_run(item)
        bead, started_pane, archon_answered = run_details(repo, run, limits=limits)
        if not archon_answered:
            gates_unreadable = True
        if not bead:
            print(f"factory: skipped {project} gate {run}: its Bead could not be read", file=sys.stderr)
            continue
        ask = {
            "project": project,
            "id": gate_ask_id(run, item.get("pausedAt")),
            "kind": GATE,
            "bead": bead,
            "run": run,
            "status": "open",
            "question": item.get("message", ""),
            "how_to_answer": f'factory answer {run} {APPROVE}, or factory answer {run} {REJECT} "<your words>"',
            "asked": local_date(item.get("pausedAt")),
            # The pane heading the Run's message asked this gate; a message naming none falls
            # back to the project's Project Manager, as an unrecorded Ask does (fac-as77.1.1).
            "asking_pane": started_pane or manager_pane,
        }
        # The demo is the one thing a gate's Ask adds beyond a question: the Human judges
        # taste and fit from it, and a link lets any screen that shows text reach it. A
        # slideshow rides in its own field beside the video's, each only for its kind.
        for kind in ("video", "slideshow"):
            link = demo_link(repo, run, kind, limits=limits)
            if link:
                ask[kind] = link
        found.append(ask)
    return found, gates_unreadable


def checkouts_with_a_paused_run(limits=None):
    """The main checkouts whose Archon queue can hold a gate, or None when Archon cannot say.

    Every gate is a paused Run, so a project with none has no gate. A paused Run whose project
    name matches no listed project could wait in any queue, so then every listed project's main
    checkout is named and no gate is missed. A linked checkout stands under its main one, whose
    queue they share.
    """
    paused = going(limits=limits, statuses=("paused",))
    if paused is None:
        return None
    by_name = {}
    for repo in listed_repos():
        main = os.path.realpath(main_checkout(repo))
        for name in (project_name(repo), project_name(main)):
            by_name.setdefault(name, set()).add(main)
    projects = {run.project for run in paused}
    if not projects <= by_name.keys():
        projects = by_name.keys()
    return set().union(*(by_name[name] for name in projects))


def asks_for_group(reader, group, limits, paused_in, gates_only=False, open_only=False, beads=NOT_READ):
    """One reader group's Asks: (Asks, gates_unreadable, asks_unreadable, cut_off).

    Checkouts sharing one Beads database are read once, through the group's reader — its main
    checkout when listed, else its first listed checkout, by bin/beads-groups' rule — and each Ask
    is listed under the checkout whose Manager pane asked it, falling back to the main checkout
    (fac-uf8d.1). A paused Run comes first: a gate holds work that is ready to land, where a Bead's
    Ask waits on a question the Project Manager can carry on around. With gates_only the Bead Asks
    are not read at all: the status page reads its own Bead Asks from the Beads it already read for
    the page and asks only for the gates, which live in Archon's queue alone (fac-as77.24.14), and
    only a checkout holding a paused Run is asked for its queue at all. A set of checkouts handed
    in as paused_in says the same on any read: only those checkouts are asked for their queue, so
    the door's whole-Mac read names a checkout with no paused Run as gated by none without paying
    for its queue. Handed in as None, every checkout's queue is asked, except that a gates_only
    read with none handed in has no paused set to ask by and its gates are unreadable. After a
    cut-off gate read, project_asks starts no read: it checks the limits first. Beads handed in
    are the group's one export read already made beside the other projects', taken in place of a
    read here. The unreadable and cut-off answers ride back to the caller, which aggregates
    them in projects-file order on its own thread, so a cut-off read in a parallel gates job
    is never lost when the next job clears its own limits mark (fac-as77.141).
    """
    if not_a_project(reader):
        # One plain sentence instead of bd's error; the other projects still list.
        print(f"{reader} {NO_BEADS_NOTE}", file=sys.stderr)
        return [], False, False, False
    fallback = main_checkout(reader)
    if paused_in is not None and os.path.realpath(fallback) not in paused_in:
        gates, gates_unreadable = [], False
    elif gates_only and paused_in is None:
        gates, gates_unreadable = [], True
    else:
        gates, gates_unreadable = project_gates(reader, limits=limits)
    if gates_only:
        bead_asks, asks_unreadable = [], False
    else:
        bead_asks, asks_unreadable = project_asks(reader, open_only=open_only, limits=limits, beads=beads)
    listed = []
    for ask in gates + bead_asks:
        # His version, where the setting is on: plain.py alone decides what a screen is
        # shown, and a still-waiting question with no version kept yet starts its rewrite
        # in the background there. Off and on record it answers nothing, so the Ask stands
        # as it was read; the text form prints the original field either way.
        ask.update(plain.shown_for(ask.get("bead"), ask.get("question", ""), ask.get("round"), reader, ask.get("kind"), waiting=ask.get("status") == "open"))
        ask["project"] = project_name(checkout_for_label(group, ask.get("asking_pane")) or fallback)
        if gates_only:
            # The reader whose queue held the gate, so a caller reading every project's gates in
            # one call can tell them apart.
            ask["repo"] = reader
        listed.append(ask)
    return listed, gates_unreadable, asks_unreadable, limits.cut_off if limits is not None else False


def mac_wide_limits():
    """The bounds one Mac-wide Ask read runs under: `factory asks` over every project, and the door.

    One read gets at most the one-read limit and the whole read at most the whole limit, each
    shorter through FACTORY_ASKS_READ_TIMEOUT_SECONDS / FACTORY_ASKS_TIMEOUT_SECONDS, as the verb
    has always allowed.
    """
    whole_seconds = _deadline_seconds_from_env("FACTORY_ASKS_TIMEOUT_SECONDS", ASK_TIMEOUT_SECONDS)
    per_read_seconds = _deadline_seconds_from_env("FACTORY_ASKS_READ_TIMEOUT_SECONDS", ASK_READ_TIMEOUT_SECONDS)
    return AskReadLimits(whole_seconds, per_read_seconds)


def print_asks(found, as_json):
    """The Asks found, as JSON or as the verb's text list.

    The text list is what agents read, so it prints the original as written even where the
    JSON beside it carries his version in `question`.
    """
    if as_json:
        print(json.dumps(found, indent=2))
        return
    for index, ask in enumerate(found):
        if index:
            print()
        heading = f"{ask['project']}  {ask['bead']}  {ask['kind']}  {ask['status']}  asked {ask['asked']}"
        if ask.get("asking_pane"):
            heading += f"  asked by {ask['asking_pane']}"
        print(heading)
        for line in (ask.get("original") or ask["question"]).split("\n"):
            print(f"  {line}")
        if ask.get("video"):
            print(f"  Video: {ask['video']}")
        if ask.get("slideshow"):
            print(f"  Slideshow: {ask['slideshow']}")
        print(f"  How to answer: {ask['how_to_answer']}")


def asks(argv):
    as_json = False
    open_only = False
    gates_only = False
    wanted = None
    while argv:
        if argv[0] == "--json":
            as_json = True
            argv = argv[1:]
        elif argv[0] == "--open":
            open_only = True
            argv = argv[1:]
        elif argv[0] == "--gates":
            gates_only = True
            argv = argv[1:]
        elif argv[0] == "--project":
            if len(argv) < 2:
                sys.exit(f"factory: --project needs the repo to limit the list to\n{verb_usage('asks')}")
            wanted = argv[1]
            argv = argv[2:]
        else:
            sys.exit(f"factory: asks does not take '{argv[0]}'\n{verb_usage('asks')}")
    if wanted is not None and not_a_project(os.path.realpath(os.path.expanduser(wanted))):
        # A folder outside any project has no Asks: print nothing and end well, so
        # the per-turn blocked-mark check stays silent there (fac-as77.78).
        return
    if wanted is not None and not os.path.isdir(os.path.expanduser(wanted)):
        # A mistyped folder is not "no question waits": name the value and end nonzero.
        sys.exit(f"factory: --project {wanted} is not a project on this Mac (no such folder)")
    # Stopping this command ends every read it has running, bd reads included, so
    # nothing is left queued on a project's lock behind it (fac-as77.141).
    stop_reads_when_signalled()
    # One read gets at most the one-read limit and the whole command at most its
    # own, shorter when one project is named; the environment can shorten either
    # for tests. A read cut off at either limit makes the list incomplete, below.
    if wanted is not None:
        whole_seconds = _deadline_seconds_from_env(
            "FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS", ASK_PROJECT_TIMEOUT_SECONDS
        )
        per_read_seconds = _deadline_seconds_from_env(
            "FACTORY_ASKS_READ_TIMEOUT_SECONDS", ASK_READ_TIMEOUT_SECONDS
        )
        limits = AskReadLimits(whole_seconds, per_read_seconds)
    else:
        limits = mac_wide_limits()
    repos = listed_repos()
    if wanted is not None:
        # The projects file can list a linked checkout instead of, or beside, the main
        # checkout, so checkouts are compared through their main checkout: naming any
        # checkout of a listed repo (a main checkout, a linked worktree, an Epic's
        # worktree) finds it, while a clone of it under the same folder name does not,
        # because its main checkout is another folder.
        main = main_checkout(wanted)
        repos = [
            repo for repo in repos
            if same_repo(wanted, repo) or same_repo(main, repo) or same_repo(main, main_checkout(repo))
        ]
        if not repos:
            sys.exit(f"factory: --project {wanted} is not a project on this Mac (it is not on the list of projects)")
    paused_in = checkouts_with_a_paused_run(limits) if gates_only else None
    if gates_only and paused_in is None:
        print("factory: skipped every gate: Archon could not say which Runs are paused", file=sys.stderr)

    def asks_for(reader, group, job_limits):
        return asks_for_group(reader, group, job_limits, paused_in, gates_only, open_only)

    jobs = list(repo_groups(repos))
    # The projects a read was cut off for, named again at the end: their lists are
    # incomplete, so the command exits nonzero after printing what it did read.
    cut_off_projects = []
    # Whether a read an open question depends on could not be read — a project's
    # export, Archon's queue of gates, or the Run behind
    # a gate — which fails a command naming that one project, where a Mac-wide list
    # only skips it, as it always did (fac-as77.141.6).
    some_open_read_unreadable = False
    # The bulk gates read's unfinished readers — a queue or a gate's Run
    # Archon refused, or the project's gates read cut off at a limit — named
    # on standard error below, each by the reader repo its gates were read
    # through, so the status page puts back only that project's gates last
    # shown and still drops an answered gate whose own read finished. A
    # Mac-wide list that is not the bulk gates read keeps its older rule:
    # a refused read is reported and skipped, and changes no exit code
    # (fac-as77.141.6, fac-as77.24.14).
    bulk_gates_json = gates_only and as_json and wanted is None
    unfinished_gate_readers = []
    if bulk_gates_json:
        # The status page's one gates read for a whole build: the queues that
        # can hold a gate asked at once instead of one command start per
        # project. The reads wait on Archon, not on this command, so they
        # overlap — sixteen at a time, measured faster than eight under load —
        # and the list keeps the projects file's order either way
        # (fac-as77.24.14). Each job gets its own limits sharing the whole
        # command's deadline, because one shared limits object clears its
        # cut-off mark per project and those clears would race across jobs,
        # losing a cut-off gates read: the printed gates would then read as a
        # finished list (fac-as77.141).
        def gates_for(job):
            reader, group = job
            return asks_for(reader, group, limits.for_parallel_project())

        from concurrent.futures import ThreadPoolExecutor  # here, because loading it slows every other command

        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(pool.map(gates_for, jobs))
    else:
        results = []
        for reader, group in jobs:
            limits.begin_project()
            results.append(asks_for(reader, group, limits))
    grouped = []
    for (reader, _group), (listed, gates_unreadable, asks_unreadable, cut_off) in zip(jobs, results):
        grouped.append(listed)
        some_open_read_unreadable = some_open_read_unreadable or gates_unreadable or asks_unreadable
        if cut_off:
            cut_off_projects.append(project_name(reader))
        if bulk_gates_json and (gates_unreadable or cut_off):
            unfinished_gate_readers.append(reader)
    found = [ask for listed in grouped for ask in listed]
    if open_only:
        found = [ask for ask in found if ask["status"] == "open"]
    print_asks(found, as_json)
    # An incomplete list is a failure, never read as nothing waiting: a project cut
    # off at a limit is named here, and a named project whose failed read an open
    # question depends on was already named where its read was skipped. The Asks read
    # are printed above either way, so a Mac-wide list still shows the rest.
    for project in cut_off_projects:
        print(f"factory: skipped {project}: its Asks could not be read within the time limit", file=sys.stderr)
    if unfinished_gate_readers:
        print(f"factory: unfinished gates: {json.dumps(unfinished_gate_readers)}", file=sys.stderr)
    if cut_off_projects or unfinished_gate_readers or (wanted is not None and some_open_read_unreadable):
        sys.exit(1)


def labelled_beads(repo, label, hard_deadline=None):
    """The project's Beads carrying a label, closed ones included, or None when bd could not answer.

    --all reads closed Beads too, so an Ask stays listed after its Bead closes: an open
    question must not vanish from every screen because the Bead under it was closed.
    --flat --brief keep the rows to identity fields — the id and the comment count, which
    is all every caller reads — and leave the long free-form text behind, because a Bead
    carrying the label may be an Epic whose description is a whole Spec, and the quiet
    check reads this list at every turn's end inside a 2-second limit (fac-as77.37.4).
    """
    listed = bd_json(
        "-C", repo, "list", "--all", "--label", label, "--json", "--limit", "0", "--flat", "--brief",
        hard_deadline=hard_deadline,
    )
    return listed if isinstance(listed, list) else None


def open_ask_beads(repo):
    """The project's Beads still labelled waiting-on-human, or None when bd could not answer.

    The label is the Ask's state: `factory ask` writes the comment first and the label
    second, and `factory answer` swaps the label for answered, so a Bead carries it exactly
    while its Ask waits. `factory asks` and the quiet check read the comment for the Ask's
    fields, the asked-by pane among them.
    """
    return labelled_beads(repo, LABEL)


def bead_ask_keys(repo, manager_pane, recorded, budget, remember_entry=None):
    """One project's open Bead Asks as (key, asking pane, record entry) triples, and whether the read completed.

    The label read names the waiting Beads and each Bead's latest Ask comment names the pane
    that asked it, falling back to the project's Manager pane when the comment records none,
    the way `factory asks` reads it (fac-as77.1.1). The key names the Bead, the kind, when it
    was asked, its question and where its comment sits among the Bead's comments, so the same
    Bead answered and later asked again is a fresh key rather than the Ask that already
    remembered — even asked again in the same minute with the same kind and question, and even
    when no turn ran quiet while it stood answered for the place to be forgotten by. The
    record entry also carries the asking pane and how many comments the Bead held when they
    were read, so a Bead whose label row still carries that count is unchanged since: its
    comments are not read again on this turn, and the entry the record already holds answers
    for it. Only a Bead with no entry, a changed count — a re-ask, an answer, or a note added
    while the Ask waits — or an entry written before counts were kept (which carries none)
    has its comments read. That keeps this turn's reads from growing with the Asks already
    remembered, which pi-herdr-ding's 2-second limit on the hold check needs
    (fac-as77.37.4). Each Ask whose comments are read is handed to `remember_entry` as soon as
    its read answers, so the caller can remember it before the next read starts. No new comments
    read starts once the budget (`budget`, the one owner of the turn's read budget) has
    passed, except the turn's first new read, which always starts so a turn makes
    progress even when the label read used the budget, and is not bounded by the hard
    deadline either: cutting that first read off when a slow label read left
    no room before it threw the same Ask away on every turn, so it was never
    remembered and never sounded. The Asks this turn reached stay
    remembered, the rest are left unread for the next turn, and the read returns
    incomplete so the caller forgets nothing it could not see. A later comments read still
    running at the hard deadline is cut off and is
    incomplete the same way (fac-as77.37.4). That is what keeps a batch arriving together
    from running past pi-herdr-ding's 2-second
    kill and sounding on every turn. The comments reads run one after another, not
    together: bd answers them one at a time however they are asked for, and calls made
    together queue behind each other and take longer, measured on this Mac
    (fac-as77.37.4). The read is incomplete when bd could not answer the label read or a
    Bead's comments, so a caller remembering Asks keeps the ones it cannot see this turn
    instead of forgetting them.
    """
    listed = labelled_beads(repo, LABEL, hard_deadline=budget.hard_deadline)
    if listed is None:
        return [], False
    remembered_by_bead = {}
    for key, entry in recorded.items():
        if key.startswith("bead:"):
            remembered_by_bead.setdefault(key.split(":", 2)[1], []).append(entry)
    found = []
    complete = True
    for bead in listed:
        bead_id = bead.get("id") if isinstance(bead, dict) else None
        if not bead_id:
            complete = False
            continue
        count = bead.get("comment_count") if isinstance(bead, dict) else None
        count = count if isinstance(count, int) and not isinstance(count, bool) else None
        unchanged = next(
            (
                entry
                for entry in remembered_by_bead.get(bead_id, [])
                if count is not None and entry.get("comments") == count
            ),
            None,
        )
        if unchanged is not None:
            found.append((unchanged["key"], unchanged.get("pane"), unchanged))
            continue
        may_start, read_deadline = budget.claim_new_read()
        if not may_start:
            # The budget is spent: start no new read this turn. The Asks already read
            # stay remembered through remember_entry; the rest wait for the next turn, and
            # the incomplete answer keeps the caller from forgetting Asks it cannot see.
            complete = False
            break
        fields, readable, index, comments_count = latest_ask_occurrence(
            repo, bead_id, hard_deadline=read_deadline
        )
        if not readable:
            complete = False
            continue
        fields = fields or {}
        key = "bead:{}:{}:{}:{}:{}".format(
            bead_id,
            fields.get("kind", ""),
            fields.get("asked", ""),
            fields.get("question", ""),
            "" if index is None else index,
        )
        asking_pane = fields.get("asking_pane") or manager_pane
        entry = {"key": key, "comments": comments_count, "pane": asking_pane}
        found.append((key, asking_pane, entry))
        if remember_entry is not None:
            remember_entry(entry)
    return found, complete


def gate_ask_keys(repo, manager_pane, recorded, budget, remember_entry=None):
    """One project's Human gates as (key, asking pane, record entry) triples, and whether the read completed.

    A gate is asked by the pane heading its Run's message, or by the project's Manager pane
    when the message names none, the way `factory asks` reads it (fac-as77.1.1). A gate whose
    Run cannot be read — `workflow get` failing, or answering no Bead — names no pane: it is
    skipped, as `factory asks` skips it, and never falls back to the project's Manager, so
    one pane's gate cannot sound another pane's sound. The key is the Run's id with the
    pause that opened the gate (when it paused and its message), so a second gate on the
    same Run after the first was answered is a fresh Ask even when no turn ran quiet while
    the queue stood empty for the first gate's key to be forgotten by. The key is built from
    the queue item alone, so a gate whose key the record already holds is answered for by
    its record entry — the asking pane it carries was read when the gate was new — and its
    Run is not read again. Only a gate the record does not hold has its Run read, which
    keeps this turn's reads from growing with the gates already remembered
    (fac-as77.37.4). The new gates' Runs are read together in waves of six, because
    Archon's server answers them side by side: several gates arriving together cost
    about one Run read's time per wave, not one per gate (fac-as77.37.4). Each gate is
    handed to `remember_entry` as soon as its Run answers, for the same reason a Bead Ask
    is. No wave after the first starts once the budget (`budget`) has
    passed — the first wave always starts, so a turn makes progress even when the queue
    read used the budget, and its reads are not bounded by the hard deadline either,
    for the same reason the first new Bead comments read is not: a slow queue read
    that left no room before the deadline would otherwise throw the same gates away
    on every turn and they would never sound. The read returns incomplete then,
    leaving the unread gates for the next turn. A Run read in a later wave still running at
    the hard deadline is cut off and incomplete the same way (fac-as77.37.4). The read is incomplete when Archon's queue could not answer or a
    gate's Run could not be read, for the same reason incomplete Bead reads are: a caller
    must not forget a gate it cannot see this turn, so a gate already remembered does not
    sound when the read recovers.
    """
    queue = archon_list(repo, "items", "workflow", "attention", "--json", hard_deadline=budget.hard_deadline)
    if queue is None:
        return [], False
    order = []
    found_by_key = {}
    pending = []
    for item in queue:
        if not isinstance(item, dict) or not is_human_gate(item):
            continue
        run = attention_run(item)
        key = "gate:{}:{}:{}".format(run, item.get("pausedAt") or "", item.get("message") or "")
        order.append(key)
        prior = recorded.get(key)
        if prior is not None:
            found_by_key[key] = (key, prior.get("pane"), prior)
        elif key not in found_by_key and all(key != waiting for waiting, _run in pending):
            pending.append((key, run))
    complete = True

    def read_run(waiting, read_deadline):
        # run_details already turns every failure it meets into a Bead of None, so a Run
        # that cannot be read needs no second guard here, whether Archon answered for it
        # or not: either way the gate stays unread this turn and the read is incomplete.
        key, run = waiting
        bead, started_pane, _answered = run_details(repo, run, hard_deadline=read_deadline)
        return key, bead, started_pane

    if pending:
        from concurrent.futures import ThreadPoolExecutor, as_completed  # loaded only when needed, as above
    pending_at = 0
    while pending_at < len(pending):
        may_start, read_deadline = budget.claim_new_read()
        if not may_start:
            # The budget is spent: start no new wave this turn. Waves already read
            # stay remembered through remember_entry; the rest wait for the next turn.
            complete = False
            break
        wave = pending[pending_at : pending_at + 6]
        with ThreadPoolExecutor(max_workers=6) as pool:
            for future in as_completed(
                [pool.submit(read_run, waiting, read_deadline) for waiting in wave]
            ):
                key, bead, started_pane = future.result()
                if not bead:
                    complete = False
                    continue
                asking_pane = started_pane or manager_pane
                entry = {"key": key, "pane": asking_pane}
                found_by_key[key] = (key, asking_pane, entry)
                if remember_entry is not None:
                    remember_entry(entry)
        pending_at += len(wave)
    return [found_by_key[key] for key in order if key in found_by_key], complete


def bare_yes_or_no(words):
    """yes or no where the words are the bare word — nothing but yes or no, with
    spaces and closing punctuation stripped and case folded — else "".

    The one place that rule stands: `factory answer` marks a bare typed yes or
    no with it, and the status page sends that same mark as a flag where it
    appends saved picture paths after the words, so a typed yes means the same
    with a picture beside it as without.
    """
    if not isinstance(words, str):
        return ""

    bare = words.strip(" .!").lower()

    return bare if bare in ("yes", "no") else ""


def answer_comment(text, mark=""):
    """An answer as the Bead records it, dated, for every kind of Ask, with its yes or no beside
    the date where it has one. It opens "The Human's answer".
    """
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M") + (f" ({mark})" if mark else "")
    return f"The Human's answer, {stamp}: {text}"


def record_answer(bead, words, mark=""):
    """Writes an answer into state: the dated comment, then the label swap.

    The answer goes on the Bead before the label moves, so an Ask labelled answered always
    carries the words its status promises. Hands back whether that last label landed: where
    bd refused only it, the comment stands and waiting-on-human is already off, so the answer
    is recorded in everything but its label — False, for the caller to tell the Manager still
    and end as recorded-but (answers.py). A refusal of the comment or of taking
    waiting-on-human off ends the command as bd_write always has: the question still stands.
    """
    bd_write(bead, "comments", "add", bead, answer_comment(words, mark))
    bd_write(bead, "label", "remove", bead, LABEL)
    written = run_bd("label", "add", bead, ANSWERED, track=False)
    if written.returncode != 0:
        sys.stderr.write(written.stderr)
        sys.stderr.write(f"factory: could not write to {bead}: bd label add failed\n")
        return False
    return True


def comment_text(comment):
    """The text one bd comment holds, or '' when it holds none in the shape expected."""
    text = comment.get("text", "") if isinstance(comment, dict) else ""
    return text if isinstance(text, str) else ""


def latest_ask_in(comments, include_gates=False):
    """The latest Ask among a Bead's comments as (fields, place), or (None, None) when none is one.
    Its comment's id is the Ask's own, among the fields as `id`.

    The latest Ask's comment holds the Ask, as it holds the asking pane: an answer's
    comment is not one, so the scan runs backwards to the last Ask-shaped comment. With
    `include_gates`, a gate's question counts as the latest question too, so a caller handed
    a Bead with a question before its build and a demo after it finds the demo; this is the
    one reader for a Bead's latest question whoever asked it.
    """
    for index in range(len(comments) - 1, -1, -1):
        text = comment_text(comments[index])
        fields = parse_ask(text) or (parse_gate_ask(text) if include_gates else None)
        if fields:
            return {**fields, "id": comments[index].get("id")}, index
    return None, None


def bead_comments(repo, bead, hard_deadline=None):
    """A Bead's comments as bd gives them under the deadline, or None where bd could not
    answer within it. `latest_ask_occurrence` takes its comments from here, and a caller
    that must look past the latest question (a gate's answer standing after it, say)
    reads them here too and hands them to `latest_ask_in`."""
    comments = bd_json("-C", repo, "comments", bead, "--json", hard_deadline=hard_deadline)
    return comments if isinstance(comments, list) else None


def latest_ask_occurrence(repo, bead, hard_deadline=None, include_gates=False):
    """The latest Ask on a Bead, read from bd: its fields, whether bd could read
    its comments, its place among the Bead's comments and how many comments the Bead holds.

    Readable is False only when bd could not answer; a readable Bead carrying no Ask
    answers (None, True, None, the count). The quiet check keys an Ask by where its
    comment sits among the Bead's comments, so the same Bead asked again is a fresh
    occurrence even within the same minute and with the same kind and question, which
    the minute the comment records cannot tell apart; and it records the Bead's
    comment count beside the key, so a later turn can tell an unchanged Ask from a
    changed Bead from the label list alone, without reading the comments again
    (fac-as77.37.4). With `include_gates`, the latest question is read whether or not
    a gate asked it, as `latest_ask_in` reads it.
    """
    comments = bead_comments(repo, bead, hard_deadline=hard_deadline)
    if comments is None:
        return None, False, None, None
    fields, index = latest_ask_in(comments, include_gates=include_gates)
    return fields, True, index, len(comments)


# An answer's mark is the yes or no written with it, or "" where it has none; where a
# reading was written after it, the mark is that reading's yes or no and `reading` says so.
Answer = namedtuple("Answer", "date mark words reading", defaults=[""])


def read_answer(text):
    """One answer comment as its date, its yes or no ("" when it has neither) and its words, or
    None when it is no answer."""
    found = ANSWER_PATTERN.match(text)
    return Answer(found.group("date"), found.group("mark") or "", found.group("words").strip()) if found else None


def ask_and_its_answer(comments, kind):
    """The latest Ask of one kind on a Bead and the answer that belongs to it, as (fields, answer).

    An answer belongs to the question it follows, up to the next question on the same Bead:
    only an answer written after this Ask and before the next Ask of any kind is its answer,
    so a yes to a later question of another kind neither answers this Ask nor is read as its
    answer. Both are None where the Bead carries no Ask of the kind, and the answer is None
    where this Ask is still open or where a later question covered it before it was answered.
    The answer's mark is the yes or no written with it or, where there was none, the reading
    written after it: an answer read as yes counts as yes, and `reading` on the answer says
    where the mark came from. This stays the one reader of whether an answer is a yes or a no.
    """
    fields = None
    place = None
    for index, comment in enumerate(comments):
        found = parse_ask(comment_text(comment))
        if found and found.get("kind") == kind:
            fields, place = found, index
    if fields is None:
        return None, None
    answer = None
    reading = ""
    for comment in comments[place + 1:]:
        text = comment_text(comment)
        if parse_ask(text):
            break
        if answer is None:
            answer = read_answer(text)
            continue
        # The reading written after the answer, where there is one before the next Ask:
        # this loop stops there, and the reading must name this answer's date besides.
        parsed = parse_reading(text)
        if parsed and parsed[0] == answer.date and not reading:
            reading = parsed[1]
    if answer is None:
        return fields, None
    return fields, Answer(answer.date, answer.mark or reading, answer.words, reading)


def parse_answer(text):
    """One answer comment as its date and words, or None when it is no answer.

    `factory answer` writes every answer dated, as "The Human's answer, <date>: <words>".
    """
    found = read_answer(text)
    return (found.date, found.words) if found else None


def parse_acted_on(text):
    """The answer dates one genuine acted-on comment names, or None when it is not one.

    Only the exact whole-comment shape `factory acted` writes counts (ACTED_ON_PATTERN):
    each answer named by its date, then the acting date, then the acting pane when the
    caller named one. Any other comment, follow-through prose beginning "Acted on"
    included, names nothing and takes no answer off the waiting list.
    """
    found = ACTED_ON_PATTERN.match(text)
    if not found:
        return None
    return ACTED_ON_NAMED_DATE.findall(found.group("named"))


def parse_reading(text):
    """The answer date and the yes or no one genuine reading comment gives, or None.

    Only the exact whole-comment shape reading an answer writes counts (READING_PATTERN):
    the answer named by its date, its yes or no, the reading date, and the reading pane
    when the caller named one. Any other comment names nothing and reads no answer.
    """
    found = READING_PATTERN.match(text)
    if not found:
        return None
    return found.group("answer_date"), found.group("mark")


def reading_comment(answer_date, mark, pane):
    """The one dated comment reading an answer already recorded writes.

    It names the answer read by its date and whether it means yes or no, when it was read,
    and the pane that read it when the caller named one, so the Bead's history shows how
    the person's words were read and by whom, beside the words as he typed them.
    """
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    text = f"{READING_PREFIX}{answer_date}'s answer as {mark}, {stamp}"
    if pane:
        text += f", by {pane}"
    return text


def unacted_answers(comments):
    """The answers on a Bead not yet marked acted on, and whether a genuine one named an answer present.

    Reading the comments in order builds the waiting list of answer comments. A genuine
    acted-on comment (parse_acted_on) takes one answer off that list for each answer it
    names, the earliest waiting answer with that date first, so an acted-on comment naming
    only the older of two answers in the same minute leaves the newer one waiting alone.
    Any other comment takes nothing off, so acting on an older answer — and prose like it —
    never hides a newer one.
    """
    pending = []
    named_an_answer = False
    for comment in comments:
        text = comment_text(comment)
        parsed = parse_answer(text)
        if parsed:
            pending.append(parsed)
            continue
        named_dates = parse_acted_on(text)
        if named_dates is None:
            continue
        for date in named_dates:
            for index, (waiting_date, _words) in enumerate(pending):
                if waiting_date == date:
                    del pending[index]
                    named_an_answer = True
                    break
    return pending, named_an_answer


def acted_comment(answers, pane):
    """The one dated comment `factory acted` writes before it removes the label.

    It names each answer acted on by its date — one answer, or each of them with
    --all — when it was acted on, and the acting pane when the caller named one,
    so the Bead's history shows which answer was acted on and when.
    """
    named = " and ".join(f"{date}'s answer" for date, _words in answers)
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    text = f"{ACTED_ON_PREFIX}{named}, {stamp}"
    if pane:
        text += f", by {pane}"
    return text


def acted(argv):
    """Marks an answered Ask acted on, and closes its Bead in the same step with --close.

    Acknowledgment is only ever the Manager's explicit act: this command writes one
    dated comment naming the answer acted on, then removes the answered label, then
    closes the Bead when asked to. A Bead carrying no answered label is refused with
    nothing written, not even with --close. When two or more answers have not been
    marked acted on and --all was not given, it refuses, writes nothing, and names
    each answer with its date and words. It never touches waiting-on-human, and it
    works on a Bead that is already closed. Only an acted-on comment in the exact
    shape this command writes (unacted_answers) takes an answer off the waiting list;
    where such comments have already named every answer present while the answered
    label remains, rerunning removes only the label — and closes with --close —
    writing no second comment.
    """
    all_answers = False
    close_reason = None
    bead = None
    while argv:
        if argv[0] == "--all":
            all_answers = True
            argv = argv[1:]
        elif argv[0] == "--close":
            if len(argv) < 2 or not argv[1].strip():
                sys.exit(f"factory: --close needs the reason after it\n{verb_usage('acted')}")
            close_reason = argv[1].strip()
            argv = argv[2:]
        elif argv[0].startswith("--"):
            sys.exit(f"factory: acted does not take '{argv[0]}'\n{verb_usage('acted')}")
        elif bead is None:
            bead = argv[0]
            argv = argv[1:]
        else:
            sys.exit(f"factory: acted takes one Bead id, not '{argv[0]}'\n{verb_usage('acted')}")
    if bead is None:
        sys.exit(f"factory: acted needs a Bead id\n{verb_usage('acted')}")
    labels = bd_json("label", "list", bead, "--json")
    if not isinstance(labels, list):
        sys.exit(f"factory: could not read the labels on {bead}, so nothing was written")
    if ANSWERED not in labels:
        sys.exit(f"factory: {bead} has no answered label, so nothing was written")
    comments = bd_json("comments", bead, "--json")
    if not isinstance(comments, list):
        sys.exit(f"factory: could not read the comments on {bead}, so nothing was written")
    pending, named_an_answer = unacted_answers(comments)
    if len(pending) > 1 and not all_answers:
        named = "\n".join(f"  {date}: {words}" for date, words in pending)
        closing = f' --close "{close_reason}"' if close_reason is not None else ""
        sys.exit(
            f"factory: {bead} has {len(pending)} answers not yet marked acted on, so nothing was written:\n"
            f"{named}\n"
            f"Act on each answer, then run: factory acted --all {bead}{closing}"
        )
    if not pending and not named_an_answer:
        sys.exit(f"factory: {bead} carries answered but no answer comment, so nothing was written")
    # Whether the Bead already stands closed is read before anything is written, so
    # --close on an already closed Bead leaves it closed instead of asking bd to
    # close it again.
    already_closed = False
    if close_reason is not None:
        record = bead_record(os.getcwd(), bead)
        already_closed = bool(record and record.get("status") == "closed")
    pane = (os.environ.get("FACTORY_PM_AGENT") or "").strip() or None
    # No pending answer with a genuine acted-on comment naming an answer present means
    # a previous run wrote its comment and stopped before removing the label: only the
    # label step (and --close) remains, so no second comment is written.
    if pending:
        bd_write(bead, "comments", "add", bead, acted_comment(pending, pane))
    bd_write(bead, "label", "remove", bead, ANSWERED)
    if close_reason is not None and not already_closed:
        bd_write(bead, "close", bead, "--reason", close_reason)
    if close_reason is None:
        closed = ""
    elif already_closed:
        closed = f", leaving {bead} closed"
    else:
        closed = f" and closed {bead}"
    if len(pending) == 1:
        print(f"factory: marked {pending[0][0]}'s answer on {bead} acted on{closed}")
    elif pending:
        print(f"factory: marked {len(pending)} answers on {bead} acted on{closed}")
    else:
        print(f"factory: {bead}'s answer was already marked acted on; removed the answered label{closed}")


def open_ask_kind(repo, bead):
    """The kind of a Bead's latest Ask, or None when it carries none bd could read."""
    fields = latest_ask_occurrence(repo, bead)[0]
    return fields.get("kind") if fields else None
