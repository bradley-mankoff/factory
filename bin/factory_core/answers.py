"""The one writer of the Human's answers, and who hears of each one.

    factory answer [--yes|--no] <bead id> "<the person's words>"     an Ask on a Bead
    factory answer <run id> approve | reject "<the person's words>"  a Human gate
    factory answer --gm [--reason "<why>"] <bead id> "<words>"       the GM, on a standing grant

An answer goes into state first: the dated comment on the Bead, then the label, so an answer
whose Notice goes missing is still where every screen and the asking Manager's next check find
it. An Ask that is no longer open is refused and nothing is written, so a late relay or a second
tap changes nothing.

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
command run in the very pane the Notice would go to leaves none. A Manager that cannot be started
never undoes the answer: it stays recorded, and the command says no Manager is running to act on it.

The GM's form stands only on a grant the person has written in ~/.local/state/factory/gm/grants. It
records the answer as the GM's, and adds the decision with its reason and its undo to `decided`
beside the grants.
"""
import json
import os
import subprocess
import sys

from factory_core import managers
from factory_core.asks import (
    APPROVE, GM_GRANTS_BY_KIND, LABEL, LANDING, REJECT, answer_comment, comment_text, gm_grants, is_human_gate,
    latest_ask_fields, latest_ask_in, on_the_standing_grant, read_answer, record_answer, record_gm_decision,
)
from factory_core.epics import epic_of_bead
from factory_core.place import BIN, adopt_person_path
from factory_core.projects import main_checkout, project_name
from factory_core.reads import archon_json, bd_json, bd_write
from factory_core.runs import run_details

USAGE = "usage: factory answer [--yes|--no] [--gm [--reason <why>]] <ask> <words> | factory answer <bead id> --answers | factory answer <run id> approve|reject <words>"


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
    return running or managers.Manager(
        label=label, role="pm", project=project_name(main), folder=main, epic="", branch="", pane="", pid=0, state="gone",
        state_at="", started_at="", session_id="", session_file="", running=False, ended=True,
    )


def _tell(bead, notice, recorded, label, repo):
    """Leaves the Notice, bringing its Manager back first when it has stopped."""
    here = os.environ.get("FACTORY_PM_AGENT")
    if label and here == label:
        print(f"factory: {recorded}; {label} is the pane this command runs in, so no Notice was left.")
        return
    manager = _manager_for(bead, label, repo)
    if here and manager.label == here:
        print(f"factory: {recorded}; {here} is the pane this command runs in, so no Notice was left.")
        return
    started = ""
    if not manager.running:
        try:
            managers.open_in_new_space(manager.folder, manager.label, managers.command_to_bring_back(manager), "factory answer")
            started = f"; started {manager.label}"
        except managers.ManagerStartRefused as refusal:
            print(f"factory: {recorded}, but no Manager was started to act on it.")
            sys.exit(str(refusal))
        except managers.ManagerNotStarted:
            print(f"factory: {recorded}, but no Manager is running to act on it.")
            return
    told = subprocess.run([os.path.join(BIN, "tell-pm"), "--known", manager.label, notice], capture_output=True, text=True)
    if told.returncode != 0:
        sys.stderr.write(told.stderr)
        sys.exit(f"factory: {recorded}, but bin/tell-pm could not tell {manager.label}")
    print(f"factory: {recorded} and told {manager.label}{started}.")


def _answer_gate(run, decision, words):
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
    bd_write(bead, "comments", "add", bead, answer_comment(said))
    label = starter
    if decision == REJECT:
        epic = epic_of_bead(repo, bead)
        owner = managers.owner_of(main_checkout(repo), str(epic["id"])) if epic and epic.get("id") else None
        label = owner.label if owner else starter
    _tell(bead, f"The Human answered Ask {bead} in {project_name(repo)}: {said}", f"recorded the Human's answer on {bead}", label, repo)


def _answer_by_number(ask):
    """Records a round's answers by number, from the JSON list on standard input.

    Every question the round holds is named in the comment and the Notice: with its
    typed words as he typed them where it has words, `yes` where its recommendation
    was taken, and `left open` where it has neither. A number the round does not
    hold, and answers in any other shape, are refused with nothing written.
    """
    try:
        entries = json.loads(sys.stdin.read())
    except ValueError:
        sys.exit(ANSWERS_REFUSAL)
    if not isinstance(entries, list) or not entries:
        sys.exit(ANSWERS_REFUSAL)
    by_number = {}
    answered = False
    for entry in entries:
        if not isinstance(entry, dict):
            sys.exit(ANSWERS_REFUSAL)
        number, yes, words = entry.get("number"), entry.get("yes", False), entry.get("words", "")
        if type(number) is not int or number in by_number or not isinstance(yes, bool) or not isinstance(words, str):
            sys.exit(ANSWERS_REFUSAL)
        words = words.strip()
        answered = answered or bool(words or yes)
        by_number[number] = (yes, words)
    if not answered:
        sys.exit(ANSWERS_REFUSAL)
    repo = os.getcwd()
    labels = bd_json("label", "list", ask, "--json")
    if not isinstance(labels, list):
        sys.exit(f"factory: could not read the labels on {ask}, so nothing was recorded")
    if LABEL not in labels:
        sys.exit(f"factory: {ask} carries no open Ask, so nothing was recorded")
    fields = latest_ask_fields(repo, ask) or {}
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
    _tell(ask, f"The Human answered Ask {ask} in {project_name(repo)}: {said}", f"recorded the Human's answer on {ask}", fields.get("asking_pane") or "", repo)


def answer(argv):
    """`factory answer`: see the top of this module."""
    mark, gm, why = "", False, None
    while argv and argv[0] in ("--yes", "--no", "--gm", "--reason"):
        flag, argv = argv[0], argv[1:]
        if flag in ("--yes", "--no"):
            mark = flag[2:]
        elif flag == "--gm":
            gm = True
        elif argv:
            gm, why, argv = True, argv[0].strip() or None, argv[1:]
        else:
            sys.exit(f"factory: --reason needs the why after it\n{USAGE}")
    if argv[1:2] == ["--answers"]:
        if mark or gm:
            sys.exit(f"factory: --answers takes no --yes, --no or --gm, because each answer carries its own yes or words\n{USAGE}")
        if len(argv) != 2:
            sys.exit(f"factory: answer --answers needs a Bead id and the answers on standard input\n{USAGE}")
        _answer_by_number(argv[0])
        return
    if len(argv) < 2 and not (argv and mark):
        sys.exit(f"factory: answer needs an Ask and the Human's answer\n{USAGE}")
    ask, words = argv[0], " ".join(argv[1:]).strip() or mark
    if not words:
        sys.exit(f"factory: answer needs the Human's words for {ask}\n{USAGE}")
    if len(argv) > 1 and argv[1] in (APPROVE, REJECT):
        adopt_person_path()
        waiting = archon_json(os.getcwd(), "workflow", "attention", ask, "--json")
        if isinstance(waiting, dict) and waiting.get("ok"):
            if not isinstance(waiting.get("item"), dict):
                sys.exit(f"factory: gate {ask} no longer waits in {project_name(os.getcwd())}'s Archon queue, so nothing was answered")
            if not is_human_gate(waiting["item"]):
                sys.exit(f"factory: Run {ask} waits on something other than a Human gate, so nothing was answered")
            if gm:
                sys.exit(f"factory: the GM answers no Human gate under a grant, so nothing was recorded for {ask}")
            _answer_gate(ask, argv[1], " ".join(argv[2:]).strip())
            return
        # Archon knows no Run by this id: it is a Bead, whose answer may begin with either word.
    if not mark and words.strip(" .!").lower() in ("yes", "no"):
        mark = words.strip(" .!").lower()
    repo = os.getcwd()
    labels = bd_json("label", "list", ask, "--json")
    if not isinstance(labels, list):
        sys.exit(f"factory: could not read the labels on {ask}, so nothing was recorded")
    if LABEL not in labels:
        sys.exit(f"factory: {ask} carries no open Ask, so nothing was recorded")
    fields = latest_ask_fields(repo, ask) or {}
    grant = None
    if gm:
        kind = fields.get("kind")
        grant = GM_GRANTS_BY_KIND.get(kind)
        if grant not in gm_grants():
            sys.exit(f"factory: the GM has no standing grant for {grant or f'a question of the kind {kind}'}, so nothing was recorded for {ask}")
    record_answer(ask, words, grant, mark)
    said = f'{mark}: {words}' if mark and words.strip(" .!").lower() != mark else words
    if grant:
        record_gm_decision(ask, fields.get("kind"), words, grant, why)
        notice = f"The GM answered Ask {ask} in {project_name(repo)} {on_the_standing_grant(grant)}: {said}"
        recorded = f"recorded the GM's answer on {ask} {on_the_standing_grant(grant)}"
    else:
        notice = f"The Human answered Ask {ask} in {project_name(repo)}: {said}"
        recorded = f"recorded the Human's answer on {ask}"
    _tell(ask, notice, recorded, fields.get("asking_pane") or "", repo)
