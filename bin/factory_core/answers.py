"""The one writer of the Human's answers, and who hears of each one.

    factory answer <bead id> "<the person's words>"                    a waiting Ask, in his words
    factory answer --yes|--no <bead id> ["<the person's words>"]     the same, marked; or, with no question waiting, a reading of its answer already recorded
    factory answer <run id> approve | reject "<the person's words>"  a Human gate
    factory answer --ask <ask id> ...                                any of these, for that question alone

An answer goes into state first: the dated comment on the Bead, then the label, so an answer
whose Notice goes missing is still where every screen and the asking Manager's next check find
it. An answer sent to an Ask that is no longer open is refused and nothing is written, so a late
relay or a second tap changes nothing — apart from the reading below, where --yes or --no without
--ask says what the answer already recorded means. Neither does one sent at the same moment: answers to one Bead, or to one Run's
gate, take turns from the first check until all is written (asks.one_at_a_time), and the telling
comes after, because it may take minutes to bring a Manager back. A question bd cannot read is not
answered, since nobody could say who asked it.

A screen shows a question and sends the answer later, when another question may stand in its place.
So it sends the id `factory asks --json` gave with --ask, and the answer is recorded only while that
question is the one waiting. A Manager that asked in its own pane knows its question and needs none.

A yes stays a yes. A screen's button passes --yes or --no, and so does a Manager that has read
the person's sentence, because reading a sentence is a model's work and no list of words here
does it. The mark stands in the comment beside the words. Only the bare words yes and no need no
flag. A promotion moves main on a yes marked with the answer or read after it, and on nothing else.

The same --yes and --no also read an answer already recorded, where no question waits on the
Bead: `factory answer --yes <bead id>` (or --no), with the person's words repeated after the
id where the Manager repeats them, writes one dated reading comment on the Bead saying
whether his words mean yes or no and, where the caller named one, which pane read them. His
words stay as typed beside it, and no second question or answer is written; from then on the
answer counts as that yes or no wherever the Factory asks, a promotion included. It works
only where the latest question's answer carries no mark and no reading, has not been marked
acted on, and is no grilling round's answer; words that differ from the recorded ones are
refused with them shown, and nothing is written in any refusal. A command naming its question
with --ask never writes a reading. While a question waits, --yes and --no answer that question
as they always have. A reading sends no Notice and adds no news, because the answer already
did both, and it is not an answer still to be acted on.

A grilling round's answers come back by number: `factory answer <bead id> --answers` reads a
JSON list on standard input, each entry a question's number with `yes` true or with the
person's `words` (the words are the answer where a card holds both). An entry may also carry
`pictures`: the full paths of pictures the page saved for that card, named as pictures rather
than folded into its words, so a card whose only answer is a picture is told apart from one
whose typed words happen to span lines. The comment and the Notice then say each question by
number — `Q4: yes. Q5: left open. Q6: Call it Archive.` — his words as he typed them, and a
number the round does not hold is refused with nothing written. Where a card carries pictures,
each path stands on a line of its own after that card's words or yes — or after its bare
number, where the picture is its whole answer — with no full stop after the last path, and
the next card on its own line: a picture is told apart by being named, never guessed from a
line break in the words.

A gate waits in Archon's queue, which is its state, so Archon gets the answer first and the Run
goes on in the background; the Bead's comment is the record. The Run inherits the PATH of whatever
answered it, and a screen started by launchd has only the bare one, so the person's login PATH is
put on first. Without it a landing once died for want of npm.

The answer also goes into the news (factory_core/news.py), naming the project the folder
belongs to rather than an Epic's own folder, so the GM's catch-up can say where each answer
belongs; like a question, an answer whose news cannot be kept is still recorded and told, and
the feed warns instead. A gate's answer is news too.

The Notice goes to the Manager that asked, through bin/tell-pm with --now, because it is the
person's own word: tell-pm writes the line first -- `[now]` after its date, so a busy Manager
takes it in before its next step -- and then opens a stopped Manager on its own conversation,
beside its project's other Managers, without waiting for it to be ready. An Ask from a Manager
whose Epic has closed, or that names none, goes to the project's Project Manager. A rejected
gate goes to the Epic's Owner, who decides the rework. A command run in the very pane the
Notice would go to leaves none. It also passes --woken, because the answer is his word about
that very project. On PLAIN_WORDS=on the line also names `factory plain --of <bead id>`, the
command that prints what he was shown: the one place a line to an agent points to his version.

A Manager that was not brought up never undoes the answer. herdr may refuse it, a Run may not
start it, or a Manager that never ran may take longer than bin/tell-pm waits after asking to
open it as new. The line is already in its Notice file for its next session, and standard error
says the answer waits for it. The command exits 0 all the same, except inside a Run, where it
exits nonzero with the refusal naming factory answer.

A gate's answer that Beads cannot record still sends its Notice, because Archon has already taken it
and a second try finds no gate. The command then says the record is missing and exits nonzero.

Where the answer is in state and only something after it failed, the command exits 3, its own
status for "recorded, but …": bd refused only the answered label, after the comment was written
and waiting-on-human taken off; bin/tell-pm could not leave the Notice (or gave no answer in
time), or who to tell could not be looked up; the refusal above inside a Run; and a gate's Bead
comment that Beads refused after Archon took the answer. In the label case the telling still
happens first, as it does for a gate. A screen reading the status takes the question out of what
it keeps on 0 and on 3, and leaves it in on every other status, where the answer did not get into
state — a comment written while waiting-on-human still stands is still an open question, and 1
is right there. Every other exit here — a refusal before anything is written, a usage error —
is 1, as before.

What was done goes to standard output, and what went wrong to standard error, also when the answer
was recorded and the command exits 0. So a screen tells a warning from a plain success by whether
standard error is empty.
"""
from functools import partial
import json
import os
import subprocess
import sys

from factory_core import managers, news, plain
from factory_core.asks import (
    APPROVE, GATE, GRILLING, LANDING, REJECT, answer_comment, ask_and_its_answer, bare_yes_or_no,
    gate_ask_id, is_human_gate, latest_ask_in, one_at_a_time, open_question, reading_comment,
    record_answer, unacted_answers,
)
from factory_core.epics import epic_of_bead
from factory_core.place import adopt_person_path, verb_usage
from factory_core.projects import main_checkout
from factory_core.reads import archon_json, bd_json, bd_write, run_bd
from factory_core.runs import run_details


# What an answer given with --ask is refused with when its question is not the one waiting.
QUESTION_GONE = "factory: the question has changed or is no longer open, so nothing was recorded"


# The exit status for an answer already in state — its comment written and waiting label off,
# or given to Archon at a gate — where only what followed failed: bd refused the answered label,
# the Notice could not be left or who to tell could not be looked up, or Beads refused the
# comment Archon had already been given the answer ahead of (fac-as77.24.16). It stands apart
# from 1, where the answer did not get into state, so a reader of the status need not guess
# from the words.
RECORDED_BUT = 3


def _recorded_but(message):
    """Ends the command with `RECORDED_BUT`, saying `message` on standard error: the answer is
    in state and only what followed it failed, so no second try should be made to record it."""
    print(message, file=sys.stderr)
    raise SystemExit(RECORDED_BUT)


def _tell_then_recorded_but(tell):
    """Tells the Manager, then ends with `RECORDED_BUT`: the answer is recorded — its comment
    stands and waiting-on-human is off — but bd refused the answered label, which standard
    error named in record_answer, so the telling happens before the status is given."""
    tell()
    sys.exit(RECORDED_BUT)


# The one sentence answers given in any other shape are refused with, showing the
# JSON list `factory answer <bead id> --answers` wants on standard input.
ANSWERS_REFUSAL = (
    'factory: answers are a JSON list on standard input like '
    '[{"number": 4, "yes": true}, {"number": 6, "words": "words"}, {"number": 5, "pictures": ["/path/to/picture.jpg"]}].'
)


def landing_state(repo, bead):
    """Where a Bead's latest landing Ask stands, and the person's words: missing, open, approved,
    rejected, other (answered, but marked neither yes nor no) or unreadable."""
    comments = bd_json("-C", repo, "comments", bead, "--json")
    if not isinstance(comments, list):
        return "unreadable", None
    fields, answer = ask_and_its_answer(comments, LANDING)
    if fields is None:
        return "missing", None
    if answer is None:
        return "open", None
    return {"yes": "approved", "no": "rejected"}.get(answer.mark, "other"), answer.words


def _manager_for(bead, label, repo):
    """The Manager an answer goes to, and whether the caller asks bin/tell-pm to open it as
    new: the one that asked, running or stopped, or the project's Project Manager. Only the
    fallback Project Manager, when none runs now, carries the ask; bin/tell-pm opens as new
    only a Manager with no record, and opens a stopped one on its conversation either way."""
    newest = managers.last_known(label)
    if newest is not None:
        if newest.running or newest.role not in ("em", "eo"):
            return newest, False
        epic = epic_of_bead(repo, bead)
        if epic and epic.get("status") != "closed" and os.path.isdir(newest.folder):
            return newest, False
    main = main_checkout(repo)
    label = managers.label_for(main)
    running = managers.find(label)
    return (running, False) if running else (managers.never_run(label, "pm", main), True)


def _leave_notice(label, notice, done, open_new=False):
    """Leaves the Notice through bin/tell-pm, which writes the line first and then opens a
    stopped Manager. Hands back tell-pm's Telling, for the telling; ends the command where
    tell-pm could not leave the line, or gave no answer in time."""
    told = managers.leave_line("tell-pm", "--known", "--now", "--woken", *(["--open-new"] if open_new else []), label, notice)
    if not told.left:
        if told.trouble:
            sys.stderr.write(told.trouble + "\n")
        _recorded_but(f"factory: {done}, but bin/tell-pm could not tell {label}")
    return told


def _tell(bead, notice, done, label, repo):
    """Leaves the Notice through bin/tell-pm, which writes the line first and then opens its
    Manager when it has stopped, so a slow start loses nothing. Where nobody can be opened
    or herdr refuses, the line stays in the Notice file for the Manager's next session:
    standard error says the answer waits for it, and the command ends well, except inside a
    Run, where the refusal naming factory answer ends it nonzero, as it did when this command
    opened the Manager itself. `done` says what became of the answer."""
    here = os.environ.get("FACTORY_PM_AGENT")
    if label and here == label:
        print(f"factory: {done}; {label} is the pane this command runs in, so no Notice was left.")
        return
    try:
        manager, open_new = _manager_for(bead, label, repo)
    except Exception as error:
        # The answer is recorded and only the telling could not be made: who to tell is read
        # from the record, and a record that cannot be read must not end the command with a
        # traceback and 1 where the answer stands (fac-as77.24.16).
        _recorded_but(f"factory: {done}, but the Manager to tell could not be looked up ({error})")
    if here and manager.label == here:
        print(f"factory: {done}; {here} is the pane this command runs in, so no Notice was left.")
        return
    told = _leave_notice(manager.label, notice, done, open_new=open_new)
    sent = told.said
    waits = f"the answer waits for {manager.label}, whose next session takes it up."
    if "look at that pane" in sent:
        # It was started, so say in which pane, never that no Manager runs yet: the sentence
        # the status page showed before this telling went through bin/tell-pm, with only
        # tell-pm's closing words about the Notice file taken off it.
        print(f"factory: {done}.")
        failure = sent.removeprefix("tell-pm: ").removesuffix(f"; the line is in {manager.label}'s Notice file.")
        print(f"factory: {waits} {failure}", file=sys.stderr)
        return
    reason = told.reason
    if reason is not None:
        # The line is safe in the Notice file and is left unread. Standard error keeps the
        # words the status page showed before, with only the reason taken from tell-pm.
        print(f"factory: {done}.")
        refusal = managers.refusal_inside_a_run("factory answer")
        if refusal:
            _recorded_but(f"{refusal}\nfactory: {waits}")
        print(f"factory: no Manager runs yet to act on it ({reason}); {waits}", file=sys.stderr)
        return
    started = f"; started {manager.label}" if f"started {manager.label}" in sent else ""
    print(f"factory: {done} and told {manager.label}{started}.")


def _answer_gate(run, decision, words):
    """Gives Archon the answer and records it; hands back the telling."""
    if decision == APPROVE and words:
        sys.exit(f"factory: approve takes no words after it; reject with the Human's words\n{verb_usage('answer')}")
    if decision == REJECT and not words:
        sys.exit(f"factory: reject needs the Human's words for the rework\n{verb_usage('answer')}")
    repo = os.getcwd()
    bead, starter, _answered = run_details(repo, run)
    if not bead:
        sys.exit(f"factory: could not read the Bead Run {run} names, so nothing was recorded")
    command = ["archon", "workflow", decision, run, *(["--reason", words] if words else []), "--detach"]
    result = subprocess.run(command, cwd=repo, capture_output=True, text=True)
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        sys.exit(f"factory: archon could not {decision} Run {run}, so nothing was recorded")
    said = f"approved gate Run {run}" if decision == APPROVE else f"rejected gate Run {run}: {words}"
    written = run_bd("comments", "add", bead, answer_comment(said), track=False)
    if written.returncode != 0:
        # Said before the telling, which may itself end the command.
        print(f"{written.stderr}factory: bd could not write to {bead}, so {bead} has no record of the answer: {said}", file=sys.stderr)

    def tell():
        label = starter
        if decision == REJECT:
            try:
                epic = epic_of_bead(repo, bead)
                owner = managers.owner_of(main_checkout(repo), str(epic["id"])) if epic and epic.get("id") else None
            except Exception:
                # Archon has the answer; a lookup that fails here must not undo the telling
                # to the pane that started the Run, which is the fallback below anyway.
                owner = None
            label = owner.label if owner else starter
        _tell_answered(bead, said, label, repo, f"gave Archon the Human's answer for {bead}" if written.returncode != 0 else "")
        if written.returncode != 0:
            # Archon has the answer and the Manager was told; only the Bead's record is
            # missing, which standard error already named above: recorded-but, not refused.
            sys.exit(RECORDED_BUT)

    return tell


def _tell_answered(bead, said, label, repo, done=""):
    """Tells the Manager named what the Human answered; `done` is given where the Bead has no record of it."""
    done = done or f"recorded the Human's answer on {bead}"
    project = managers.project_of_folder(repo)
    shown = f" What he was shown is printed by factory plain --of {bead}." if plain.mode() == "on" else ""
    text = f"The Human answered Ask {bead} in {project}: {said}"
    # The shown-command sentence goes only in the line to the agent; the news feed the
    # person and his assistant read carries his answer without it.
    news.happened(news.ANSWERED, project, text)
    _tell(bead, text + shown, done, label, repo)


def _open_ask_fields(ask, ask_id):
    """The latest Ask's fields on a Bead that carries an open one, which is the Ask `ask_id` names
    where it names one; otherwise ends with nothing recorded."""
    fields = open_question(ask)
    if fields is None:
        sys.exit(QUESTION_GONE if ask_id else f"factory: {ask} carries no open Ask, so nothing was recorded")
    if ask_id and fields.get("id") != ask_id:
        sys.exit(QUESTION_GONE)
    return fields


def _answers_from_stdin():
    """A round's answers from the JSON list on standard input, as number: (yes, words, pictures).

    Pictures are the saved paths a card carries, named as their own field and read as strings
    here: told apart explicitly, so neither a typed answer spanning lines nor a card whose
    whole answer is one picture is guessed at from the shape of its words.
    """
    try:
        entries = json.loads(sys.stdin.read())
    except ValueError:
        sys.exit(ANSWERS_REFUSAL)
    if not isinstance(entries, list) or not entries:
        sys.exit(ANSWERS_REFUSAL)
    by_number = {}
    for entry in entries:
        if not isinstance(entry, dict):
            sys.exit(ANSWERS_REFUSAL)
        number, yes, words = entry.get("number"), entry.get("yes", False), entry.get("words", "")
        pictures = entry.get("pictures", [])
        if (
            type(number) is not int
            or number in by_number
            or not isinstance(yes, bool)
            or not isinstance(words, str)
            or not isinstance(pictures, list)
            or any(not isinstance(path, str) or not path.strip() for path in pictures)
        ):
            sys.exit(ANSWERS_REFUSAL)
        by_number[number] = (yes, words.strip(), pictures)
    if not any(yes or words or pictures for yes, words, pictures in by_number.values()):
        sys.exit(ANSWERS_REFUSAL)
    return by_number


def _answer_by_number(ask, ask_id, by_number):
    """Records a round's answers by number; hands back the telling.

    Every question the round holds is named in the comment and the Notice: with its
    typed words as he typed them where it has words, `yes` where its recommendation
    was taken, and `left open` where it has neither. A card's saved picture paths,
    named as pictures on its answer, stand each on a line of its own after that:
    after its words or yes, or after its bare number where a picture is its whole
    answer. A number the round does not hold is refused with nothing written.
    """
    repo = os.getcwd()
    fields = _open_ask_fields(ask, ask_id)
    round_parts = fields.get("round")
    if round_parts is None:
        sys.exit(f"factory: {ask} carries no grilling round, so nothing was recorded")
    held = {question["number"] for question in round_parts["questions"]}
    for number in by_number:
        if number not in held:
            sys.exit(f"factory: Ask {ask} holds no Q{number}, so nothing was recorded")
    segments = []
    any_pictures = False
    for question in round_parts["questions"]:
        number = question["number"]
        yes, words, pictures = by_number.get(number, (False, "", []))
        segment = f"Q{number}: {words}" if words else f"Q{number}: yes" if yes else f"Q{number}: left open"
        if pictures:
            # Named as pictures, never guessed from a line break: each path stands
            # whole on its own line after this card's words or yes — or after its
            # bare number, where a picture is the whole answer — with no full
            # stop stuck to the last path and no next card sharing its line.
            any_pictures = True
            head = segment if (words or yes) else f"Q{number}:"
            segment = head + "\n" + "\n".join(pictures)
        else:
            segment = segment if segment.endswith((".", "?", "!")) else segment + "."
        segments.append(segment)
    # Cards without pictures keep the one dotted sentence they always had, typed
    # words spanning lines included; cards with them stand line by line.
    said = "\n".join(segments) if any_pictures else " ".join(segments)
    labelled = record_answer(ask, said)
    told = partial(_tell_answered, ask, said, fields.get("asking_pane") or "", repo)
    return told if labelled else partial(_tell_then_recorded_but, told)


def _answer_waiting_gate(ask, ask_id, decision, words):
    """Answers the gate this Run waits at and hands back the telling, or None when Archon knows no such Run."""
    waiting = archon_json(os.getcwd(), "workflow", "attention", ask, "--json")
    if not isinstance(waiting, dict) or not waiting.get("ok"):
        if ask_id:
            sys.exit(f"factory: Archon could not say whether gate {ask} still waits, so nothing was recorded")
        return None
    item = waiting.get("item")
    if ask_id and (not isinstance(item, dict) or gate_ask_id(ask, item.get("pausedAt")) != ask_id):
        sys.exit(QUESTION_GONE)
    if not isinstance(item, dict):
        sys.exit(f"factory: gate {ask} no longer waits in {managers.project_of_folder(os.getcwd())}'s Archon queue, so nothing was answered")
    if not is_human_gate(item):
        sys.exit(f"factory: Run {ask} waits on something other than a Human gate, so nothing was answered")
    return _answer_gate(ask, decision, words)


def _read_recorded_answer(ask, mark, given_words):
    """Reads the answer already recorded on a Bead as `mark`; hands back the telling, which
    only says what was read: a reading sends no Notice and adds no news.

    No question waits on the Bead — the caller has read that — so this is the reading, never a
    second answer: the person's words stay as typed, and one dated reading comment stands
    beside them. Every refusal writes nothing: no answer recorded, a grilling round's or a
    gate's answer, words given that differ from the recorded ones (shown in the refusal), an
    answer already carrying a mark or a reading, and one already marked acted on.
    """
    def refuse(reason=""):
        ending = f": {reason}" if reason else ""
        sys.exit(f"factory: {ask} carries no open Ask, so nothing was recorded{ending}")

    comments = bd_json("comments", ask, "--json")
    if not isinstance(comments, list):
        sys.exit(f"factory: could not read the question on {ask}, so nothing was recorded")
    fields, _place = latest_ask_in(comments)
    answer = ask_and_its_answer(comments, fields.get("kind"))[1] if fields else None
    if answer is None:
        refuse()
    if fields.get("kind") == GRILLING:
        refuse("a grilling round's answers are not read this way")
    if fields.get("kind") == GATE:
        refuse("a gate is answered in Archon, not read this way")
    if given_words and given_words != answer.words:
        sys.exit(
            f"factory: the words given are not the Human's answer on {ask}, so nothing was written. "
            f"The Human answered: {answer.words}"
        )
    if answer.reading:
        refuse(f"its latest answer was already read as {answer.reading}")
    if answer.mark:
        refuse(f"its latest answer was already marked {answer.mark}")
    pending, _named = unacted_answers(comments)
    if (answer.date, answer.words) not in pending:
        refuse("its latest answer has already been marked acted on")
    pane = (os.environ.get("FACTORY_PM_AGENT") or "").strip() or None
    bd_write(ask, "comments", "add", ask, reading_comment(answer.date, mark, pane))

    def tell():
        by = f", by {pane}" if pane else ""
        print(f"factory: read {ask}'s answer ({answer.date}) as {mark}{by}.")

    return tell


def _answer_in_words(ask, ask_id, words, mark):
    """Records the answer to a Bead's question, or reads the answer already recorded where
    --yes or --no was given with no question waiting; hands back the telling."""
    given_words = words
    explicit_mark = mark
    if not mark:
        mark = bare_yes_or_no(words)
    words = words or mark
    repo = os.getcwd()
    # No question waits: an explicit --yes or --no naming no question by its id reads the
    # answer already recorded. Otherwise _open_ask_fields is the one check, as it is for a
    # round's answers, and a reading is never written for a question named with --ask.
    if explicit_mark and not ask_id and open_question(ask) is None:
        return _read_recorded_answer(ask, explicit_mark, given_words)
    fields = _open_ask_fields(ask, ask_id)
    labelled = record_answer(ask, words, mark)
    said = f'{mark}: {words}' if mark and bare_yes_or_no(words) != mark else words
    told = partial(_tell_answered, ask, said, fields.get("asking_pane") or "", repo)
    return told if labelled else partial(_tell_then_recorded_but, told)


def answer(argv):
    """`factory answer`: see the top of this module."""
    mark, ask_id = "", None
    while argv and argv[0].startswith("--"):
        flag, argv = argv[0], argv[1:]
        if flag in ("--yes", "--no"):
            mark = flag[2:]
        elif flag == "--ask":
            if not argv or not argv[0]:
                sys.exit(f"factory: --ask needs the question's id after it\n{verb_usage('answer')}")
            ask_id, argv = argv[0], argv[1:]
        else:
            sys.exit(f"factory: '{flag}' is not a form of factory answer\n{verb_usage('answer')}")
    if argv[1:2] == ["--answers"]:
        if mark:
            sys.exit(f"factory: --answers takes no --yes or --no, because each answer carries its own yes or words\n{verb_usage('answer')}")
        if len(argv) != 2:
            sys.exit(f"factory: answer --answers needs a Bead id and the answers on standard input\n{verb_usage('answer')}")
        by_number = _answers_from_stdin()
        with one_at_a_time(argv[0]):
            tell = _answer_by_number(argv[0], ask_id, by_number)
        tell()
        return
    if len(argv) < 2 and not (argv and mark):
        sys.exit(f"factory: answer needs an Ask and the Human's answer\n{verb_usage('answer')}")
    ask, given_words = argv[0], " ".join(argv[1:]).strip()
    if not given_words and not mark:
        sys.exit(f"factory: answer needs the Human's words for {ask}\n{verb_usage('answer')}")
    # An id says whether its question is this Run's gate, so an answer to a Bead's never waits for Archon.
    at_a_gate = len(argv) > 1 and argv[1] in (APPROVE, REJECT) and (not ask_id or ask_id.startswith(gate_ask_id(ask, "")))
    if at_a_gate:
        adopt_person_path()
    with one_at_a_time(ask):
        tell = _answer_waiting_gate(ask, ask_id, argv[1], " ".join(argv[2:]).strip()) if at_a_gate else None
        # Where Archon knows no Run by this id it is a Bead, whose answer may begin with either word.
        tell = tell or _answer_in_words(ask, ask_id, given_words, mark)
    tell()
