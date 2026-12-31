"""The building of an Epic, started and stopped with one command and carried forward one piece at a time.

    factory build <epic id>          mark the Epic as being built, and do the next thing
    factory build <epic id> --next   do the next thing only while the Epic is so marked
                                   --ignore-run <run id> names the Run that is ending, as
                                   bin/finish names its own: still going while its last node
                                   runs, it must not hold the Epic against the next thing
    factory build <epic id> --stop   take the mark off and take back a waiting start

One call does one thing, read afresh each time: what is ready from `bd ready`, what is going from
factory_core/runs.py and what waits from factory_core/start_requests.py, the waiting starts read
before the going Runs as factory_core/runs.py reads pending before running, so a start the Run
queue begins between the two reads is seen in one or the other and never in neither. Beyond the
`building` label on the Epic (factory_core/epics.py) it keeps only the two marks in its lock
folder described below -- what was told of a start it could not make, and that the final review
was asked for -- so a call after a missed ending goes on from where the Epic stands. `--next` is the form the Factory's own callers make; nothing
else starts the next Bead of a marked Epic or its final review by itself.

While a build or the final review of the Epic is going or waiting the call does nothing, so an Epic
never has two builds at once. Otherwise it takes the first ready piece in the order Beads gives,
claims it, pushes the Epic's branch and asks Archon for its build from the Epic's own worktree, with
the Workflow the piece's `workflow:` label names, or `factory-build` where it names none. A ready
piece labelled `by-hand` is claimed for the Epic's agent instead, that agent is told in one line,
and the call goes on to the next piece; one that also waits for the landing is left alone until
then. When nothing blocks the landing (`ready_to_land` in factory_core/epic_ready.py) the call
starts the final review with the landing branch as its base and takes the mark off.

A per-Epic flock, held from the look at what is going until the start is asked for, makes two calls
at the same moment hand Archon one start. Stopping takes the mark off and takes back each waiting
start of the Epic through `factory unqueue`; a build already going runs on.

In a project that is paused or retired nothing starts, and neither does anything when Beads or
Archon cannot be read: a read that failed is tried at the next call, never guessed at. That holds
for a waiting resume whose Bead Archon has not yet named, which counts as this Epic's until Archon
says otherwise. A start Archon refuses, or one Archon never answered, leaves one line for the
Epic's agent, through bin/tell-pm, which opens a closed Owner -- from inside a Run too, as here
when bin/finish calls this program, by telling it the caller is a fixed program allowed to open
him (`--allow-in-run`); this program opens nobody itself beyond that telling.

A piece this program cannot start itself -- the push refused, the claim refused, the Epic's
worktree gone or its branch unnamed -- likewise leaves one line, and the same failure at the
next call leaves no second: the lines told are kept in the Epic's lock folder, each under the
piece or shared cause it spoke of, so a call that meets two such failures tells each once, a
waiting look does not repeat them every two minutes, and a start that succeeds for one piece
settles only that piece's lines and the shared ones. A final review Archon accepted, or never answered, is
not asked for again by this program's own calls (`--next`): its start is marked before Archon is
asked, and the mark holds whatever head the review itself later puts on the branch, until a new
piece is really started or claimed for an agent's hand, or building is stopped -- never because
the command was given, so a plain `factory build <epic>` that starts nothing while such a review
is going leaves the mark standing. A piece really started is also what a build of a piece of
this Epic seen going shows, whoever started it and whether or not its start was answered, the
Run that is ending included; the mark goes then too, while the final review's own Run, naming
the Epic itself, leaves it standing. A plain call is itself never held back by the mark: one that
reaches the final review starts it. A refusal, which is known to have started nothing, takes
the mark down again.
"""
import contextlib
import fcntl
import io
import os
import sys
import time

from factory_core import start_requests
from factory_core.epic_ready import ready_to_land
from factory_core.epics import (
    AFTER_LANDING,
    BUILDING,
    BeadRecordUnreadable,
    bead_record,
    bead_under_epic,
    epic_branch_of,
    epic_of_bead,
    is_building,
    label_bead,
)
from factory_core.managers import label_for
from factory_core.place import BIN, FACTORY_ROOT, verb_usage
from factory_core.projects import ROOT_LABEL, epic_worktree, landing_branch, main_checkout, project_name, project_roadmap
from factory_core.reads import bd_json, run_bd, run_bounded
from factory_core.runs import find_archon, going, run_message, tell_pane, waiting_bead

# A piece carrying this label is never given a Run: its steps are for an agent's hand on the live Mac.
BY_HAND = "by-hand"
WORKFLOW_PREFIX = "workflow:"
DEFAULT_WORKFLOW = "factory-build"
EPIC_REVIEW = "factory-epic-review"
LOCK_FOLDER = os.path.join(FACTORY_ROOT, "building")
# The commands this program runs itself for an answer — the push, an Archon start, unqueue, the
# going and claim reads — carry one of these limits, held while the Epic's lock is held, so a hung
# one cannot block every later call for the Epic for ever. Reads inside shared helpers it calls
# (label_bead, the fetch in ready_to_land) keep those helpers' own ways, as everywhere.
PUSH_SECONDS = 120.0
START_SECONDS = 120.0
UNQUEUE_SECONDS = 180.0
ASK_SECONDS = 60.0
LOCK_SECONDS = 300.0


class _LockTimeout(Exception):
    """Another call for this Epic held its lock past the limit, so this call did nothing."""


@contextlib.contextmanager
def _locked(epic):
    """The one lock over this Epic's building, held from the look at what is going until the start is asked for.

    The wait for it is bounded too (FACTORY_BUILD_LOCK_SECONDS, for tests): a call that timed out on
    it raises _LockTimeout and did nothing, where a plain call says so and ends nonzero.
    """
    os.makedirs(LOCK_FOLDER, exist_ok=True)
    try:
        wait = float(os.environ.get("FACTORY_BUILD_LOCK_SECONDS") or LOCK_SECONDS)
    except ValueError:
        wait = LOCK_SECONDS
    deadline = time.monotonic() + wait
    with open(os.path.join(LOCK_FOLDER, f"{epic.replace(os.sep, '-')}.lock"), "a+", encoding="utf8") as handle:
        while True:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise _LockTimeout(epic)
                time.sleep(0.05)
        yield


def _say(say, words):
    """Prints one line for the person who ran the command, where the call is theirs and not the Factory's own."""
    if say:
        print(words)


def _owner(repo, epic):
    """The label of the Epic's Owner, from bin/pm-pane through factory_core/managers.py."""
    return label_for(repo, epic, "eo")


def _tell_owner(repo, epic, line):
    """Leaves one line for the Epic's Owner through bin/tell-pm, which opens a closed Owner.

    Called by bin/finish, this program runs inside a Run, where tell-pm opens a closed Manager
    only for a fixed program that says it may (`--allow-in-run`, as bin/finish itself tells
    with): without it the line would lie unread in a stopped Owner's file, and _tell_once would
    then keep later calls from telling it again."""
    options = ("--allow-in-run",) if os.environ.get("WORKFLOW_ID") else ()
    tell_pane(_owner(repo, epic), line, *options)


def _marker_path(epic, name):
    """The path of one of this Epic's marks in the lock folder, beside its lock file."""
    return os.path.join(LOCK_FOLDER, f"{epic.replace(os.sep, '-')}.{name}")


def _read_marker(epic, name):
    """What an Epic's mark says, or None where no mark stands."""
    try:
        with open(_marker_path(epic, name), encoding="utf8") as handle:
            return handle.read().strip()
    except OSError:
        return None


def _write_marker(epic, name, text):
    os.makedirs(LOCK_FOLDER, exist_ok=True)
    with open(_marker_path(epic, name), "w", encoding="utf8") as handle:
        handle.write(text + "\n")


def _clear_marker(epic, name):
    with contextlib.suppress(OSError):
        os.unlink(_marker_path(epic, name))


def _told_entries(epic):
    """The (key, line) pairs told since their start last succeeded, as the mark holds them: one
    per line, tab-separated, the key naming the piece (`bead:<id>`) or the shared cause
    (`start` for a piece's push, worktree, branch or Archon read, `review` for the final
    review's) whose success settles the line."""
    told = _read_marker(epic, "could-not-start")
    entries = []
    for held in told.splitlines() if told else []:
        key, separator, line = held.partition("\t")
        if separator:
            entries.append((key, line))
    return entries


def _tell_once(repo, epic, line, key):
    """Leaves a line for the Epic's Owner, unless the same line under the same key was told and
    not yet settled by a success. One call can meet several such failures -- a by-hand piece
    unclaimed and the next piece unpushed -- so each is told once under its own key. Held under
    the Epic's lock, where every caller of this program's own calls already stands, so two calls
    cannot tell at once."""
    entries = _told_entries(epic)
    if (key, line) in entries:
        return
    _write_marker(epic, "could-not-start", "\n".join(f"{each_key}\t{each_line}" for each_key, each_line in [*entries, (key, line)]))
    _tell_owner(repo, epic, line)


def _clear_told(epic, keys):
    """Takes away the told lines a success settled, leaving every other piece's lines standing."""
    entries = [entry for entry in _told_entries(epic) if entry[0] not in keys]
    if entries:
        _write_marker(epic, "could-not-start", "\n".join(f"{key}\t{line}" for key, line in entries))
    else:
        _clear_marker(epic, "could-not-start")


def _under(repo, bead, epic):
    """Whether a Bead sits under an Epic: True or False, or None where Beads could not be read on the way."""
    if not bead:
        return False
    try:
        return bead_under_epic(repo, bead, epic)
    except BeadRecordUnreadable:
        return None


def _claim(repo, bead):
    """Claims a Bead for building, or False where bd refused."""
    return run_bd("-C", repo, "update", bead, "--claim", timeout=ASK_SECONDS, track=False).returncode == 0


def _workflow(labels):
    """The Workflow a piece's labels name, or the default where they name none."""
    for label in labels:
        if isinstance(label, str) and label.startswith(WORKFLOW_PREFIX) and label[len(WORKFLOW_PREFIX) :]:
            return label[len(WORKFLOW_PREFIX) :]
    return DEFAULT_WORKFLOW


def _start_seconds():
    """How long a start may take Archon to answer, or FACTORY_BUILD_START_SECONDS where a test names
    a shorter one, as FACTORY_BUILD_LOCK_SECONDS names the lock's wait."""
    try:
        return float(os.environ.get("FACTORY_BUILD_START_SECONDS") or START_SECONDS)
    except ValueError:
        return START_SECONDS


def _asked(archon, arguments, folder, env):
    """Hands a start to Archon: True where it accepted or queued the start, False with what it refused
    it in (its last word, where a warning may stand before the refusal), or None with why it could
    not be told: no answer within the limit is unknown, never a refusal."""
    limit = _start_seconds()
    try:
        done = run_bounded([archon, *arguments], cwd=folder, env=env, default_timeout=limit)
    except OSError as failure:
        return None, str(failure)
    if done is None:
        return None, f"Archon did not answer within {limit:g} seconds, so whether the start began is not known"
    if done.returncode == 0:
        return True, ""
    said = [line.strip() for line in (done.stderr or done.stdout).splitlines() if line.strip()]
    return False, said[-1] if said else "Archon refused the start and gave no reason"


def _env(repo, epic, branch):
    """The environment of the Owner's pane, as a start asked for here carries it."""
    env = dict(os.environ)
    env.pop("FACTORY_EM_EPIC", None)
    env["FACTORY_PM_AGENT"] = _owner(repo, epic)
    env["FACTORY_EO_EPIC"] = epic
    env["FACTORY_PM_BRANCH"] = branch
    return env


def _start_piece(repo, epic, branch, bead, workflow, say):
    """Claims one ready piece, pushes the Epic's branch and asks Archon for its build.

    A start this program cannot make at all leaves one line for the Epic's agent, told once
    for the same failure (_tell_once): the piece stays ready, so the next call tries again,
    and only a start that succeeds clears the line."""
    if not branch:
        line = f"factory build: {epic} names no Epic branch, so Bead {bead} was not started"
        _tell_once(repo, epic, line, "start")
        _say(say, line)
        return
    worktree = epic_worktree(repo, epic)
    if not os.path.isdir(worktree):
        line = f"factory build: {epic}'s worktree is not at {worktree}, so Bead {bead} was not started"
        _tell_once(repo, epic, line, "start")
        _say(say, line)
        return
    archon = find_archon()
    if archon is None:
        line = f"factory build: Archon could not be read, so Bead {bead} was not started"
        _tell_once(repo, epic, line, "start")
        _say(say, line)
        return
    pushed = run_bounded(["git", "-C", worktree, "push", "origin", branch], default_timeout=PUSH_SECONDS)
    if pushed is None or pushed.returncode != 0:
        line = (
            f"factory build: {branch} could not be pushed from {worktree} within {PUSH_SECONDS:g} seconds, so Bead {bead} was not started"
            if pushed is None
            else f"factory build: {branch} could not be pushed from {worktree}, so Bead {bead} was not started"
        )
        _tell_once(repo, epic, line, "start")
        _say(say, line)
        return
    if not _claim(repo, bead):
        line = f"factory build: Bead {bead} could not be claimed, so it was not started"
        _tell_once(repo, epic, line, f"bead:{bead}")
        _say(say, line)
        return
    owner = _owner(repo, epic)
    accepted, reason = _asked(
        archon,
        ["workflow", "run", workflow, "--base", branch, "--detach", run_message(owner, bead)],
        worktree,
        _env(repo, epic, branch),
    )
    if accepted:
        _clear_told(epic, {"start", f"bead:{bead}"})
        # A piece really started is what lets a later final review be asked for again: the
        # review-start mark goes here, and at a by-hand claim, never at the giving of the command.
        _clear_marker(epic, "review-start")
        _say(say, f"factory: started {workflow} for Bead {bead}")
    elif accepted is None:
        line = f"factory build: {reason} for Bead {bead} with {workflow}. Bead {bead} stays claimed"
        _tell_owner(repo, epic, line)
        _say(say, line)
    else:
        line = f"factory build: Archon refused to start {workflow} for Bead {bead}: {reason}. Bead {bead} stays claimed; set it open again with bd update {bead} --status open"
        _tell_owner(repo, epic, line)
        _say(say, line)


def _start_review(repo, epic, branch, say, by_itself=False):
    """Starts the final review of an Epic nothing blocks, and takes the building mark off it.

    A review Archon accepted, or never answered, is not asked for again by this program's own
    calls (`--next`, `by_itself`): its start is marked before Archon is asked, and the mark
    holds whatever head the review itself later puts on the branch -- its own fix commits move
    that head -- until a new piece is really started or claimed for an agent's hand, or building
    is stopped; a build of a piece of this Epic seen going among the Runs, the ending Run
    included, shows a piece really started whoever started it, and takes the mark down there
    too, where the final review's own Run leaves it standing. A manual call is never held by
    the mark, and a manual call that starts nothing leaves it standing. A refusal is known to
    have started nothing, so it takes the mark down and its line is told once, like a piece
    that cannot start."""
    if not branch:
        line = f"factory build: {epic} names no Epic branch, so its final review was not started"
        _tell_once(repo, epic, line, "review")
        _say(say, line)
        return
    worktree = epic_worktree(repo, epic)
    if not os.path.isdir(worktree):
        line = f"factory build: {epic}'s worktree is not at {worktree}, so its final review was not started"
        _tell_once(repo, epic, line, "review")
        _say(say, line)
        return
    archon = find_archon()
    if archon is None:
        line = f"factory build: Archon could not be read, so the final review of {epic} was not started"
        _tell_once(repo, epic, line, "review")
        _say(say, line)
        return
    if by_itself and _read_marker(epic, "review-start") is not None:
        return
    _write_marker(epic, "review-start", "started")
    base = landing_branch(repo)
    accepted, reason = _asked(
        archon,
        ["workflow", "run", EPIC_REVIEW, "--from", branch, "--base", base, "--detach", run_message(_owner(repo, epic), epic)],
        worktree,
        _env(repo, epic, branch),
    )
    if accepted:
        _clear_told(epic, {"review", "start"})
        if not label_bead(repo, epic, BUILDING, "remove"):
            line = f"factory build: {EPIC_REVIEW} started for Epic {epic} with {base} as its base, but the building mark could not be taken off {epic}"
            _tell_owner(repo, epic, line)
            _say(say, line)
            return
        _say(say, f"factory: started {EPIC_REVIEW} for Epic {epic} with {base} as its base")
    elif accepted is None:
        line = f"factory build: {reason} for the final review of Epic {epic}"
        _tell_owner(repo, epic, line)
        _say(say, line)
    else:
        _clear_marker(epic, "review-start")
        line = f"factory build: Archon refused to start {EPIC_REVIEW} for Epic {epic}: {reason}"
        _tell_once(repo, epic, line, "review")
        _say(say, line)


def _advance(repo, epic, say, ignore_run="", by_itself=False):
    """Does the next thing for a marked Epic, read afresh: nothing while a build or a waiting start
    of it stands, else the first ready piece, else the final review where nothing blocks the landing."""
    record = bead_record(repo, epic)
    if record is None:
        _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
        return
    if not is_building(record):
        return
    branch = epic_branch_of(record)
    # The roadmap read says on stderr why it will not pass; this program answers it with its own
    # one line, or with silence for a call of its own. The landing check's lines are the person's
    # own evidence and are passed on verbatim below, where the call is theirs.
    with contextlib.redirect_stderr(io.StringIO()):
        entry = project_roadmap(repo)
    state = entry.get("state")
    if state in ("paused", "retired"):
        _say(say, f"factory: {entry.get('project') or project_name(repo)} is {state}, so nothing was started for {epic}")
        return
    if state != "active":
        _say(say, f"factory: {entry.get('project') or project_name(repo)}'s Beads could not be read, so nothing was started for {epic}")
        return
    # What waits is read before what is going, back to back, so a start the Run queue begins
    # between the reads is in one list or the other (factory_core/runs.py reads pending before
    # running for the same reason). The Bead walks below come after both reads.
    requests, problem = start_requests.waiting_checked()
    if problem:
        _say(say, f"factory: {problem}, so nothing was started for {epic}")
        return
    found = going(timeout=ASK_SECONDS)
    if found is None:
        _say(say, f"factory: Archon could not be read, so nothing was started for {epic}")
        return
    waiting_beads, archon = {}, find_archon()
    for request in requests:
        bead = waiting_bead(request, archon, ASK_SECONDS, waiting_beads)
        if bead is None:
            _say(say, f"factory: a waiting start could not be told whose it is, so nothing was started for {epic}")
            return
        under = _under(repo, bead, epic)
        if under is None:
            _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
            return
        if under:
            _say(say, f"factory: a start for {epic} is waiting, so nothing was started")
            return
    for run in found:
        if ignore_run and run.id == ignore_run:
            # The Run that is ending is ignored as something going, but not unseen: a build of a
            # piece of this Epic that is ending has really started, whoever started it and
            # whether this program saw the start answered or not, so the review-start mark goes
            # here as it does in _start_piece. The final review's own Run names the Epic itself
            # and leaves the mark standing. A Run whose Bead cannot be read settles nothing.
            if run.bead and run.bead != epic and _under(repo, run.bead, epic) is True:
                _clear_marker(epic, "review-start")
            continue
        under = _under(repo, run.bead, epic)
        if under is None:
            _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
            return
        if under:
            # A build of a piece of this Epic going, started by hand outside this program
            # included, has really started: the review-start mark goes, as in _start_piece.
            # The final review's own Run names the Epic itself and leaves the mark standing.
            if run.bead != epic:
                _clear_marker(epic, "review-start")
            _say(say, f"factory: a build of {epic} is {run.status}, so nothing was started")
            return
    ready = bd_json("-C", repo, "ready", "--exclude-type=spike,epic", "--json", "--limit", "0", hard_deadline=time.monotonic() + ASK_SECONDS)
    if not isinstance(ready, list):
        _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
        return
    for row in ready:
        if not isinstance(row, dict) or not row.get("id"):
            continue
        bead = str(row["id"])
        under = _under(repo, bead, epic)
        if under is None:
            _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
            return
        if not under:
            continue
        labels = row.get("labels") or []
        if BY_HAND in labels:
            if AFTER_LANDING in labels:
                continue
            if _claim(repo, bead):
                _clear_told(epic, {f"bead:{bead}"})
                # Claimed for an agent's hand, this piece is what lets a later final review be
                # asked for again, as a piece really started does in _start_piece.
                _clear_marker(epic, "review-start")
                line = f"factory build: Bead {bead} is labelled by-hand, so it is claimed for the Epic's agent and no Run was started for it"
                _tell_owner(repo, epic, line)
                _say(say, line)
            else:
                line = f"factory build: Bead {bead} could not be claimed"
                _tell_once(repo, epic, line, f"bead:{bead}")
                _say(say, line)
            continue
        _start_piece(repo, epic, branch, bead, _workflow(labels), say)
        return
    # ready_to_land answers False alike for a child in the way, tips that differ and a read that
    # never arrived; its own lines say which, so a call the person made hears them as written and
    # a call of the Factory's own stays silent and tries again at the next look.
    captured = io.StringIO()
    with contextlib.redirect_stderr(captured):
        landed_ready = ready_to_land(repo, epic)
    if not landed_ready:
        if say:
            sys.stderr.write(captured.getvalue() or f"factory: {epic} could not be checked against the landing, so nothing was started\n")
        return
    listed = bd_json("-C", repo, "list", "--all", "--json", "--limit", "0", hard_deadline=time.monotonic() + ASK_SECONDS)
    if not isinstance(listed, list):
        _say(say, f"factory: {epic}'s Beads could not be read, so its final review was not started")
        return
    if not any(isinstance(each, dict) and each.get("parent") == epic for each in listed):
        _say(say, f"factory: {epic} has no pieces yet, so its final review was not started")
        return
    _start_review(repo, epic, branch, say, by_itself)


def _stop(repo, epic):
    """Takes the building mark off an Epic and takes back each waiting start of it. A build already
    going runs on: `factory unqueue` never stops one itself.

    Every step is attempted, readable waiting starts included beside a file that could not be read,
    and what could not be done comes back as failures for the caller to end nonzero on: a stop is
    never reported done while the mark or a waiting start still stands."""
    failures = []
    record = bead_record(repo, epic)
    if record is None:
        failures.append(f"{epic}'s Beads could not be read, so its building mark is not known to be off")
    elif is_building(record) and not label_bead(repo, epic, BUILDING, "remove"):
        failures.append(f"the building mark could not be taken off {epic}")
    requests, problem = start_requests.waiting_checked()
    if problem:
        failures.append(problem)
    waiting, resolved, archon = [], {}, find_archon()
    for request in requests:
        bead = waiting_bead(request, archon, ASK_SECONDS, resolved)
        if bead is None:
            failures.append(f"a waiting start ({request.get('description') or 'a resume'}) could not be told whose it is, so it was not taken back")
            continue
        under = _under(repo, bead, epic) if bead else False
        if under is None:
            failures.append(f"{bead}'s Beads could not be read, so its waiting start was not taken back")
        elif under and bead not in waiting:
            waiting.append(bead)
    took = []
    for bead in waiting:
        done = run_bounded([os.path.join(BIN, "factory"), "unqueue", bead], cwd=repo, default_timeout=UNQUEUE_SECONDS)
        if done is None:
            failures.append(f"factory unqueue {bead} did not answer within {UNQUEUE_SECONDS:g} seconds, so its waiting start may still stand")
        elif done.returncode != 0:
            said = [line.strip() for line in (done.stderr or done.stdout).splitlines() if line.strip()]
            failures.append(said[-1] if said else f"factory unqueue {bead} refused, so its waiting start still stands")
        else:
            took.append(bead)
    if not failures:
        _clear_marker(epic, "could-not-start")
        _clear_marker(epic, "review-start")
        said = f"factory: {epic} is no longer being built"
        if took:
            said += f"; took {', '.join(took)} out of the queue"
        print(said)
    return failures


def build(argv):
    """`factory build <epic id> [--stop|--next] [--ignore-run <run id>]`: see the top of this module."""
    stop, nxt = "--stop" in argv, "--next" in argv
    ignore_run = ""
    rest = []
    place = 0
    while place < len(argv):
        word = argv[place]
        if word == "--ignore-run" and place + 1 < len(argv):
            ignore_run = argv[place + 1]
            place += 2
        elif word.startswith("--ignore-run="):
            ignore_run = word.split("=", 1)[1]
            place += 1
        else:
            rest.append(word)
            place += 1
    asked = [word for word in rest if word not in ("--stop", "--next")]
    if stop and nxt or len(asked) != 1 or "--ignore-run" in rest or any(word.startswith("--ignore-run") for word in rest):
        sys.exit(verb_usage("build"))
    repo = main_checkout(os.getcwd())
    held = epic_of_bead(repo, asked[0])
    if held is None or not held.get("id"):
        sys.exit(f"factory: no Epic holds {asked[0]}, or its Beads could not be read")
    epic = str(held["id"])
    if not stop and ROOT_LABEL in (held.get("labels") or []):
        if not nxt:
            sys.exit(f"factory: {epic} is the project's root Bead, not an Epic to build")
        return
    if not stop and held.get("status") == "closed":
        if not nxt:
            sys.exit(f"factory: {epic} is closed, so it cannot be built")
        return
    try:
        with _locked(epic):
            if stop:
                failures = _stop(repo, epic)
                if failures:
                    sys.exit(f"factory: {epic} is not fully stopped: {'; '.join(failures)}")
                return
            if not nxt and not label_bead(repo, epic, BUILDING):
                sys.exit(f"factory: the building mark could not be put on {epic}")
            # A plain call does not clear the review-start mark: giving the command is not what
            # settles a review already asked for. The mark goes when a new piece is really
            # started or claimed for an agent's hand (_start_piece, _advance) or when building
            # is stopped, so a plain call made while a review -- answered or not -- is going
            # cannot let a later --next start a second one by itself. A plain call that reaches
            # the final review itself is never held back by the mark.
            _advance(repo, epic, say=not nxt, ignore_run=ignore_run, by_itself=nxt)
    except _LockTimeout:
        if not nxt:
            sys.exit(f"factory: another factory build for {epic} is still running, so this call did nothing")
