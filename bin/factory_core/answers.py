"""The one writer of the Human's answers, and who hears of each one.

    factory answer [--yes|--no] <bead id> "<the person's words>"     an Ask on a Bead
    factory answer <run id> approve | reject "<the person's words>"  a Human gate
    factory answer --gm [--reason "<why>"] <bead id> "<words>"       the GM, on a standing grant
    factory answer --ask <ask id> ...                                any of these, for that question alone

An answer goes into state first: the dated comment on the Bead, then the label, so an answer
whose Notice goes missing is still where every screen and the asking Manager's next check find
it. An Ask that is no longer open is refused and nothing is written, so a late relay or a second
tap changes nothing. Neither does one sent at the same moment: answers to one Bead, or to one Run's
gate, take turns from the first check until all is written (asks.one_at_a_time), and the telling
comes after, because it may take minutes to bring a Manager back. A question bd cannot read is not
answered, since nobody could say who asked it.

A screen shows a question and sends the answer later, when another question may stand in its place.
So it sends the id `factory asks --json` gave with --ask, and the answer is recorded only while that
question is the one waiting. A Manager that asked in its own pane knows its question and needs none.

A yes stays a yes. A screen's button passes --yes or --no, and so does a Manager that has read
the person's sentence, because reading a sentence is a model's work and no list of words here
does it. The mark stands in the comment beside the words. Only the bare words yes and no need no
flag. A promotion moves main on a marked yes and on nothing else.

A grilling round's answers come back by number: `factory answer <bead id> --answers` reads a
JSON list on standard input, each entry a question's number with `yes` true or with the
person's `words` (the words are the answer where a card holds both). The comment and the Notice
then say each question by number — `Q4: yes. Q5: left open. Q6: Call it Archive.` — his words
as he typed them, and a number the round does not hold is refused with nothing written.

A gate waits in Archon's queue, which is its state, so Archon gets the answer first and the Run
goes on in the background; the Bead's comment is the record. The Run inherits the PATH of whatever
answered it, and a screen started by launchd has only the bare one, so the person's login PATH is
put on first. Without it a landing once died for want of npm.

The Notice goes to the Manager that asked. When that Manager has stopped, the answer brings it back
on its own conversation and waits until it is ready, so the answer is acted on rather than left in
a file nobody reads; an Ask from a Manager whose Epic has closed, or that names none, goes to the
project's Project Manager. A rejected gate goes to the Epic's Owner, who decides the rework. A
command run in the very pane the Notice would go to leaves none.

A Manager that was not brought up never undoes the answer. herdr may refuse it, a Run may not start
it, or its session may take longer than the wait, a minute unless FACTORY_ANSWER_START_SECONDS names
another. The Notice then goes into the kept file its next session takes up (bin/tell-pm --held). The
command exits 0 all the same, except inside a Run, where it exits nonzero with the refusal.

A gate's answer that Beads cannot record still sends its Notice, because Archon has already taken it
and a second try finds no gate. The command then says the record is missing and exits nonzero.

What was done goes to standard output, and what went wrong to standard error, also when the answer
was recorded and the command exits 0. So a screen tells a warning from a plain success by whether
standard error is empty.

The GM's form stands only on a grant the person has written in ~/.local/state/factory/gm/grants. It
records the answer as the GM's, and adds the decision with its reason and its undo to `decided`
beside the grants.
"""
from functools import partial
import json
import os
import subprocess
import sys

from factory_core import managers
from factory_core.asks import (
    APPROVE, GM_GRANTS_BY_KIND, LANDING, REJECT, answer_comment, comment_text, gate_ask_id, gm_grants,
    is_human_gate, latest_ask_in, on_the_standing_grant, one_at_a_time, open_question,
    read_answer, record_answer, record_gm_decision,
)
from factory_core.epics import epic_of_bead
from factory_core.place import BIN, adopt_person_path
from factory_core.projects import main_checkout, project_name
from factory_core.reads import _deadline_seconds_from_env, archon_json, bd_json, run_bd
from factory_core.runs import run_details

USAGE = "usage: factory answer [--ask <ask id>] [--yes|--no] [--gm [--reason <why>]] <ask> <words> | factory answer [--ask <ask id>] <bead id> --answers | factory answer [--ask <ask id>] <run id> approve|reject <words>"

# What an answer given with --ask is refused with when its question is not the one waiting.
QUESTION_GONE = "factory: the question has changed or is no longer open, so nothing was recorded"


# The one sentence answers given in any other shape are refused with, showing the
# JSON list `factory answer <bead id> --answers` wants on standard input.
ANSWERS_REFUSAL = (
    'factory: answers are a JSON list on standard input like '
    '[{"number": 4, "yes": true}, {"number": 6, "words": "words"}].'
)


def landing_state(repo, bead):
    """Where a Bead's latest landing Ask stands, and the person's words: missing, open, approved,
    rejected, other (answered, but marked neither yes nor no) or unreadable."""
    comments = bd_json("-C", repo, "comments", bead, "--json")
    if not isinstance(comments, list):
        return "unreadable", None
    asked = max((place for place, each in enumerate(comments) if (latest_ask_in([each])[0] or {}).get("kind") == LANDING), default=None)
    if asked is None:
        return "missing", None
    answers = [found for found in (read_answer(comment_text(each)) for each in comments[asked + 1:]) if found]
    if not answers:
        return "open", None
    mark, words = answers[-1].mark, answers[-1].words
    return {"yes": "approved", "no": "rejected"}.get(mark, "other"), words


def _manager_for(bead, label, repo):
    """The Manager an answer goes to: the one that asked, running or stopped, or the project's
    Project Manager. A stopped one comes with everything needed to bring it back."""
    known = [each for each in managers.every() if each.label == label]
    if known:
        newest = max(known, key=lambda each: (each.running, each.started_at))
        if newest.running or newest.role not in ("em", "eo"):
            return newest
        epic = epic_of_bead(repo, bead)
        if epic and epic.get("status") != "closed" and os.path.isdir(newest.folder):
            return newest
    main = main_checkout(repo)
    label = managers.label_for(main)
    running = managers.find(label)
    return running or managers.never_run(label, "pm", main)


def _leave_notice(label, notice, done, held=False):
    """Leaves the Notice through bin/tell-pm, for the running session or `held` for the next one."""
    command = [os.path.join(BIN, "tell-pm"), "--known", *(["--held"] if held else []), label, notice]
    told = subprocess.run(command, capture_output=True, text=True)
    if told.returncode != 0:
        sys.stderr.write(told.stderr)
        sys.exit(f"factory: {done}, but bin/tell-pm could not tell {label}")


def _tell(bead, notice, done, label, repo):
    """Leaves the Notice, bringing its Manager back first when it has stopped, or keeps it for the
    Manager's next session when that Manager was not brought up. `done` says what became of the answer."""
    here = os.environ.get("FACTORY_PM_AGENT")
    if label and here == label:
        print(f"factory: {done}; {label} is the pane this command runs in, so no Notice was left.")
        return
    manager = _manager_for(bead, label, repo)
    if here and manager.label == here:
        print(f"factory: {done}; {here} is the pane this command runs in, so no Notice was left.")
        return
    started = ""
    if not manager.running:
        try:
            managers.open_in_new_space(
                manager.folder, manager.label, managers.command_to_bring_back(manager), "factory answer",
                _deadline_seconds_from_env("FACTORY_ANSWER_START_SECONDS", managers.SESSION_TIMEOUT),
            )
            started = f"; started {manager.label}"
        except managers.ManagerNotStarted as failure:
            _leave_notice(manager.label, notice, done, held=True)
            print(f"factory: {done}.")
            waits = f"the answer waits for {manager.label}, whose next session takes it up."
            if isinstance(failure, managers.ManagerStartRefused):
                sys.exit(f"{failure}\nfactory: {waits}")
            if isinstance(failure, managers.ManagerStartedNotReady):
                # It was started, so say in which pane, never that no Manager runs yet.
                print(f"factory: {waits} {failure}", file=sys.stderr)
                return
            print(f"factory: no Manager runs yet to act on it ({failure}); {waits}", file=sys.stderr)
            return
    _leave_notice(manager.label, notice, done)
    print(f"factory: {done} and told {manager.label}{started}.")


def _answer_gate(run, decision, words):
    """Gives Archon the answer and records it; hands back the telling."""
    if decision == APPROVE and words:
        sys.exit(f"factory: approve takes no words after it; reject with the Human's words\n{USAGE}")
    if decision == REJECT and not words:
        sys.exit(f"factory: reject needs the Human's words for the rework\n{USAGE}")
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
            epic = epic_of_bead(repo, bead)
            owner = managers.owner_of(main_checkout(repo), str(epic["id"])) if epic and epic.get("id") else None
            label = owner.label if owner else starter
        _tell_answered(bead, said, label, repo, f"gave Archon the Human's answer for {bead}" if written.returncode != 0 else "")
        if written.returncode != 0:
            sys.exit(1)

    return tell


def _tell_answered(bead, said, label, repo, done=""):
    """Tells the Manager named what the Human answered; `done` is given where the Bead has no record of it."""
    done = done or f"recorded the Human's answer on {bead}"
    _tell(bead, f"The Human answered Ask {bead} in {project_name(repo)}: {said}", done, label, repo)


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
    """A round's answers from the JSON list on standard input, as number: (yes, words)."""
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
        if type(number) is not int or number in by_number or not isinstance(yes, bool) or not isinstance(words, str):
            sys.exit(ANSWERS_REFUSAL)
        by_number[number] = (yes, words.strip())
    if not any(yes or words for yes, words in by_number.values()):
        sys.exit(ANSWERS_REFUSAL)
    return by_number


def _answer_by_number(ask, ask_id, by_number):
    """Records a round's answers by number; hands back the telling.

    Every question the round holds is named in the comment and the Notice: with its
    typed words as he typed them where it has words, `yes` where its recommendation
    was taken, and `left open` where it has neither. A number the round does not
    hold is refused with nothing written.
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
    for question in round_parts["questions"]:
        number = question["number"]
        yes, words = by_number.get(number, (False, ""))
        segment = f"Q{number}: {words}" if words else f"Q{number}: yes" if yes else f"Q{number}: left open"
        segments.append(segment if segment.endswith((".", "?", "!")) else segment + ".")
    said = " ".join(segments)
    record_answer(ask, said)
    return partial(_tell_answered, ask, said, fields.get("asking_pane") or "", repo)


def _answer_waiting_gate(ask, ask_id, decision, words, gm):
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
        sys.exit(f"factory: gate {ask} no longer waits in {project_name(os.getcwd())}'s Archon queue, so nothing was answered")
    if not is_human_gate(item):
        sys.exit(f"factory: Run {ask} waits on something other than a Human gate, so nothing was answered")
    if gm:
        sys.exit(f"factory: the GM answers no Human gate under a grant, so nothing was recorded for {ask}")
    return _answer_gate(ask, decision, words)


def _answer_in_words(ask, ask_id, words, mark, gm, why):
    """Records the answer to a Bead's question; hands back the telling."""
    if not mark and words.strip(" .!").lower() in ("yes", "no"):
        mark = words.strip(" .!").lower()
    repo = os.getcwd()
    fields = _open_ask_fields(ask, ask_id)
    grant = None
    if gm:
        kind = fields.get("kind")
        grant = GM_GRANTS_BY_KIND.get(kind)
        if grant not in gm_grants():
            sys.exit(f"factory: the GM has no standing grant for {grant or f'a question of the kind {kind}'}, so nothing was recorded for {ask}")
    record_answer(ask, words, grant, mark)
    said = f'{mark}: {words}' if mark and words.strip(" .!").lower() != mark else words
    label = fields.get("asking_pane") or ""
    if grant:
        record_gm_decision(ask, fields.get("kind"), words, grant, why)
        notice = f"The GM answered Ask {ask} in {project_name(repo)} {on_the_standing_grant(grant)}: {said}"
        done = f"recorded the GM's answer on {ask} {on_the_standing_grant(grant)}"
        return partial(_tell, ask, notice, done, label, repo)
    return partial(_tell_answered, ask, said, label, repo)


def answer(argv):
    """`factory answer`: see the top of this module."""
    mark, gm, why, ask_id = "", False, None, None
    while argv and argv[0] in ("--yes", "--no", "--gm", "--reason", "--ask"):
        flag, argv = argv[0], argv[1:]
        if flag in ("--yes", "--no"):
            mark = flag[2:]
        elif flag == "--gm":
            gm = True
        elif flag == "--ask":
            if not argv or not argv[0]:
                sys.exit(f"factory: --ask needs the question's id after it\n{USAGE}")
            ask_id, argv = argv[0], argv[1:]
        elif argv:
            gm, why, argv = True, argv[0].strip() or None, argv[1:]
        else:
            sys.exit(f"factory: --reason needs the why after it\n{USAGE}")
    if argv[1:2] == ["--answers"]:
        if mark or gm:
            sys.exit(f"factory: --answers takes no --yes, --no or --gm, because each answer carries its own yes or words\n{USAGE}")
        if len(argv) != 2:
            sys.exit(f"factory: answer --answers needs a Bead id and the answers on standard input\n{USAGE}")
        by_number = _answers_from_stdin()
        with one_at_a_time(argv[0]):
            tell = _answer_by_number(argv[0], ask_id, by_number)
        tell()
        return
    if len(argv) < 2 and not (argv and mark):
        sys.exit(f"factory: answer needs an Ask and the Human's answer\n{USAGE}")
    ask, words = argv[0], " ".join(argv[1:]).strip() or mark
    if not words:
        sys.exit(f"factory: answer needs the Human's words for {ask}\n{USAGE}")
    # An id says whether its question is this Run's gate, so an answer to a Bead's never waits for Archon.
    at_a_gate = len(argv) > 1 and argv[1] in (APPROVE, REJECT) and (not ask_id or ask_id.startswith(gate_ask_id(ask, "")))
    if at_a_gate:
        adopt_person_path()
    with one_at_a_time(ask):
        tell = _answer_waiting_gate(ask, ask_id, argv[1], " ".join(argv[2:]).strip(), gm) if at_a_gate else None
        # Where Archon knows no Run by this id it is a Bead, whose answer may begin with either word.
        tell = tell or _answer_in_words(ask, ask_id, words, mark, gm, why)
    tell()
