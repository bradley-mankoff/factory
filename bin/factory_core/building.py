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
says otherwise. A build of this Epic whose process was killed, though Archon still lists it as
going, likewise starts nothing and leaves one line naming that Run for the Epic's agent, told
once for that Run however often a later call meets it. A start Archon refuses, or one Archon never answered, leaves one line for the
Epic's agent, through bin/tell-pm, which opens a closed Manager -- from inside a Run too, as here
when bin/finish calls this program, by telling it the caller is a fixed program allowed to open
him (`--allow-in-run`); this program opens nobody itself beyond that telling.

A piece this program cannot start itself -- the push refused, the claim refused, the Epic's
worktree gone or its branch unnamed -- likewise leaves one line, and the same failure at the
next call leaves no second: the lines told are kept in the Epic's lock folder, each under the
piece or shared cause it spoke of, so a call that meets two such failures tells each once, a
waiting look does not repeat them every two minutes, and a start that succeeds for one piece
settles only that piece's lines and the shared ones.

The mark that a final review was asked for (the second of the two marks above) is written before
Archon is asked for that review, and holds back only this program's own calls (`--next`): a call
of its own never asks for a second review while the mark stands, whatever head the review itself
later puts on the branch. A plain call is itself never held back by it: one that reaches the final
review starts it. The mark goes when a new piece is really started or claimed for an agent's hand,
and when building is stopped, never because the command was given and never because landed work
was cleared away. A piece really started is also what a build of a piece of this Epic seen going
shows, whoever started it and whether or not its start was answered, the Run that is ending
included -- but only where that build began after the review was asked for, which is the moment
the mark holds from: the last piece's own build, begun before it and only now ending, leaves it
standing, while the final review's own Run, naming the Epic itself, leaves it standing too. A
refusal of the review, which is known to have started nothing, takes the mark down again. For a
closed Epic the mark goes once nothing of it is left to clear -- a landed build still listed as
going, and a Bead that could not be read, both count as something left -- so the look does not
call for a closed Epic for ever; while the Epic is open the mark stands whatever was cleared.

The one retry of a failed build is made by a call of this program, under the Epic's lock like
every other start, and by no other program. bin/finish runs inside the failed Run, which Archon
does not resume while it runs, so it only leaves a `building-resume` note in that Run's own
artifacts -- the Run, the pane its Notice would have been told to, and that Notice -- and ends.
A later call that finds the Run ended failed, read afresh after what waits and what is going
so an ending in between is seen, makes the retry only where no `landed`, `withheld` or
`rejected` note in the Run's artifacts is newer than the pending note itself and its piece
is not closed -- a Run that has since
ended otherwise, on a later pass whatever the Epic's mark then said, is left alone, and
bin/finish takes the pending note away on every later ending. It writes `building-resumed`
first -- that note stands for good, so
the Run's next failure is told however it was started again -- then asks Archon for the resume and
starts nothing else. Where Archon refuses, that stored Notice is told to its pane and the call
goes on with another piece; where the answer is not known, the Notice is told saying so and the
call ends. A Run listed as going again in that fresh listing, a listing Archon did not answer and
a Bead that could not be read likewise start nothing beside it. Stopping names a failed build
whose retry was not made yet, so it is not lost in silence; giving `factory build <epic>` again
makes that retry. Each call also removes the worktree and demo recording of each build of
this Epic that has landed, which a build cannot remove itself.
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
from factory_core.place import BIN, BUILDING_FOLDER, FACTORY_DEMOS, file_value, verb_usage
from factory_core.projects import ROOT_LABEL, epic_worktree, landing_branch, main_checkout, project_name, project_roadmap
from factory_core.reads import bd_json, run_bd, run_bounded
from factory_core.runs import artifacts_of, dead, epoch_of, find_archon, going, recent, run_by_id, run_message, tell_pane, waiting_bead
from factory_core.runs import landed as run_landed

# A piece carrying this label is never given a Run: its steps are for an agent's hand on the live Mac.
BY_HAND = "by-hand"
WORKFLOW_PREFIX = "workflow:"
DEFAULT_WORKFLOW = "factory-build"
EPIC_REVIEW = "factory-epic-review"
LOCK_FOLDER = BUILDING_FOLDER
# The commands this program runs itself for an answer — the push, an Archon start, unqueue, the
# going and claim reads — carry one of these limits, held while the Epic's lock is held, so a hung
# one cannot block every later call for the Epic for ever. Reads inside shared helpers it calls
# (label_bead, the fetch in ready_to_land) keep those helpers' own ways, as everywhere.
PUSH_SECONDS = 120.0
START_SECONDS = 120.0
UNQUEUE_SECONDS = 180.0
COMPLETE_SECONDS = 120.0
ASK_SECONDS = 60.0
LOCK_SECONDS = 300.0
# How far back the search for a pending retry looks: the newest hundred Runs on this Mac go
# back about a day and a half, and a project paused or stopped for longer than that must not
# lose its retry in silence. The listing costs one Archon answer; only Runs holding the note
# cost a walk of their Bead's parents.
RETRY_SEARCH_LIMIT = 5000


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


def _manager_label(repo, epic):
    """The label of the Epic's Manager, from bin/pm-pane through factory_core/managers.py."""
    return label_for(repo, epic, "em")


def _tell_manager(repo, epic, line):
    """Leaves one line for the Epic's Manager through bin/tell-pm, which opens a closed Manager.

    Called by bin/finish, this program runs inside a Run, where tell-pm opens a closed Manager
    only for a fixed program that says it may (`--allow-in-run`, as bin/finish itself tells
    with): without it the line would lie unread in a stopped Manager's file, and _tell_once would
    then keep later calls from telling it again."""
    options = ("--allow-in-run",) if os.environ.get("WORKFLOW_ID") else ()
    tell_pane(_manager_label(repo, epic), line, *options)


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


def review_pending():
    """The (repo, epic) pairs whose final review was asked for, from their review-start marks,
    for the look of bin/run-slots, which calls `--next` for them after the building label has
    come off so their landed last pieces are still cleared. A mark holding no repo, written
    before marks held one, names none."""
    found = []
    try:
        names = os.listdir(LOCK_FOLDER)
    except OSError:
        return found
    for name in sorted(names):
        if not name.endswith(".review-start"):
            continue
        epic = name[: -len(".review-start")]
        _asked, separator, repo = (_read_marker(epic, "review-start") or "").partition("\t")
        if separator and repo.strip():
            found.append((repo.strip(), epic))
    return found


def _clear_review_marker_for(epic, run):
    """Takes away the review-start mark for a build seen going that the rule at the top counts as a
    piece really started: `run` began at or after the moment the mark was written. A Run Archon
    gave no start moment proves nothing either way, so it leaves the mark standing."""
    marked = _read_marker(epic, "review-start")
    if marked is None:
        return
    try:
        asked_at = float(marked.split("\t", 1)[0])
    except ValueError:
        return
    began = epoch_of(run.started_at)
    if began is not None and int(began) >= int(asked_at):
        _clear_marker(epic, "review-start")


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
    """Leaves a line for the Epic's Manager, unless the same line under the same key was told and
    not yet settled by a success. One call can meet several such failures -- a by-hand piece
    unclaimed and the next piece unpushed -- so each is told once under its own key. Held under
    the Epic's lock, where every caller of this program's own calls already stands, so two calls
    cannot tell at once."""
    entries = _told_entries(epic)
    if (key, line) in entries:
        return
    _write_marker(epic, "could-not-start", "\n".join(f"{each_key}\t{each_line}" for each_key, each_line in [*entries, (key, line)]))
    _tell_manager(repo, epic, line)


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
    """The environment of the Manager's pane, as a start asked for here carries it."""
    env = dict(os.environ)
    env["FACTORY_PM_AGENT"] = _manager_label(repo, epic)
    env["FACTORY_EM_EPIC"] = epic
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
    manager = _manager_label(repo, epic)
    accepted, reason = _asked(
        archon,
        ["workflow", "run", workflow, "--base", branch, "--detach", run_message(manager, bead)],
        worktree,
        _env(repo, epic, branch),
    )
    if accepted:
        _clear_told(epic, {"start", f"bead:{bead}"})
        _clear_marker(epic, "review-start")
        _say(say, f"factory: started {workflow} for Bead {bead}")
    elif accepted is None:
        line = f"factory build: {reason} for Bead {bead} with {workflow}. Bead {bead} stays claimed"
        _tell_manager(repo, epic, line)
        _say(say, line)
    else:
        line = f"factory build: Archon refused to start {workflow} for Bead {bead}: {reason}. Bead {bead} stays claimed; set it open again with bd update {bead} --status open"
        _tell_manager(repo, epic, line)
        _say(say, line)


def _start_review(repo, epic, branch, say, by_itself=False):
    """Starts the final review of an Epic nothing blocks, and takes the building mark off it.

    The mark is written before Archon is asked, and goes again on a refusal, which is known to
    have started nothing; the rest of its rule is at the top. A refusal's line is told once,
    like a piece that cannot start."""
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
    _write_marker(epic, "review-start", f"{time.time()}\t{repo}")
    base = landing_branch(repo)
    accepted, reason = _asked(
        archon,
        ["workflow", "run", EPIC_REVIEW, "--from", branch, "--base", base, "--detach", run_message(_manager_label(repo, epic), epic)],
        worktree,
        _env(repo, epic, branch),
    )
    if accepted:
        _clear_told(epic, {"review", "start"})
        if not label_bead(repo, epic, BUILDING, "remove"):
            line = f"factory build: {EPIC_REVIEW} started for Epic {epic} with {base} as its base, but the building mark could not be taken off {epic}"
            _tell_manager(repo, epic, line)
            _say(say, line)
            return
        _say(say, f"factory: started {EPIC_REVIEW} for Epic {epic} with {base} as its base")
    elif accepted is None:
        line = f"factory build: {reason} for the final review of Epic {epic}"
        _tell_manager(repo, epic, line)
        _say(say, line)
    else:
        _clear_marker(epic, "review-start")
        line = f"factory build: Archon refused to start {EPIC_REVIEW} for Epic {epic}: {reason}"
        _tell_once(repo, epic, line, "review")
        _say(say, line)


def _clear_landed(repo, epic, found):
    """Removes the worktree and demo recording of each build of this Epic that landed.

    Each call of this program clears the landed builds it finds among the recent Runs: an ended
    Run of this project and of a piece of this Epic whose artifacts hold the `landed` note
    (factory_core.runs.landed), its worktree removed with `archon complete --force` on the
    branch standing there, as the ending Notice names, and its demo files, slideshow and video
    alike, taken from the folder the project's `.archon/.env` names. A build that did not land
    left no such note and keeps both, as does one still listed going or paused at the person's
    gate. Only a Run already passing the checks that cost nothing -- this project's, landed,
    with a worktree or demo still standing -- costs a walk of its Bead's parents, so a call over
    the whole Mac's recent Runs stays a listing and a handful of file checks. A removal that
    fails is tried again at the next call and holds nothing else up. Hands back whether anything
    is still standing to clear: a build still listed as going and a Bead that could not be read
    both count as something left, so a closed Epic's review mark is not taken away over them
    (the rule at the top)."""
    if found is None:
        return True
    archon = find_archon()
    demos = file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_DEMOS") or FACTORY_DEMOS
    project = project_name(repo)
    under = {}
    left = False
    for run in found:
        if run.project != project or not run.bead or run.bead == epic:
            continue
        if not run_landed(run):
            continue
        if not (run.folder and os.path.isdir(run.folder)) and not any(
            os.path.isfile(os.path.join(demos, f"{run.id}.{ending}")) for ending in ("html", "mp4")
        ):
            continue
        if run.bead not in under:
            under[run.bead] = _under(repo, run.bead, epic)
        if under[run.bead] is None:
            left = True
            continue
        if under[run.bead] is not True:
            continue
        if run.status not in ("completed", "failed"):
            left = True
            continue
        if archon and run.folder and os.path.isdir(run.folder):
            try:
                branch = run_bounded(["git", "-C", run.folder, "branch", "--show-current"], default_timeout=ASK_SECONDS)
            except OSError:
                branch = None
            branch = branch.stdout.strip() if branch is not None and branch.returncode == 0 else ""
            if branch:
                with contextlib.suppress(OSError):
                    run_bounded([archon, "complete", "--force", branch], cwd=repo, default_timeout=COMPLETE_SECONDS)
        for ending in ("html", "mp4"):
            with contextlib.suppress(FileNotFoundError):
                os.unlink(os.path.join(demos, f"{run.id}.{ending}"))
        if (run.folder and os.path.isdir(run.folder)) or any(
            os.path.isfile(os.path.join(demos, f"{run.id}.{ending}")) for ending in ("html", "mp4")
        ):
            left = True
    return left


def _resume_note(folder):
    """The pane and Notice a Run's `building-resume` note holds, as bin/finish left them in
    the one form it writes: its first line names the Run, the second the pane its Notice
    would have been told to, and the rest is that Notice."""
    with open(os.path.join(folder, "building-resume"), encoding="utf8") as handle:
        lines = handle.read().splitlines()
    return (lines[1].strip() if len(lines) > 1 else "", "\n".join(lines[2:]).strip() if len(lines) > 2 else "")


def _retry_blocked(repo, run):
    """Whether a Run's pending retry must not be made because its ending or its piece has
    settled since the note was left: its artifacts hold a `landed`, `withheld` or `rejected`
    note newer than the `building-resume` note, or its Bead is closed. An ending note older
    than the pending note is an earlier pass's -- no node clears ending notes when a Run is
    resumed, and bin/finish judges a resumed pass that way -- so it decides nothing. None
    where the Bead could not be read: missing, not settled."""
    folder = artifacts_of(run)
    if folder:
        try:
            pending_since = os.stat(os.path.join(folder, "building-resume")).st_mtime
        except OSError:
            pending_since = None
        for name in ("landed", "withheld", "rejected"):
            try:
                since = os.stat(os.path.join(folder, name)).st_mtime
            except OSError:
                continue
            if pending_since is None or since > pending_since:
                return True
    record = bead_record(repo, run.bead)
    if record is None:
        return None
    return record.get("status") == "closed"


def _pending_resumes(repo, epic, found, ignore_run=""):
    """The Runs of this Epic whose one retry is still to be made, from `found`: a Run of this
    project whose Bead sits under this Epic, holding a `building-resume` note and no
    `building-resumed` one, and not blocked by a later ending or a closed piece
    (`_retry_blocked`). None where a Run holding such a note could not be told whose it is or
    whether its piece closed, Beads being unreadable on the way: that is missing, never
    another Epic's and never settled."""
    project = project_name(repo)
    under = {}
    pending = []
    for run in found:
        if run.id == ignore_run or run.project != project or not run.bead or run.bead == epic:
            continue
        folder = artifacts_of(run)
        if not folder or not os.path.isfile(os.path.join(folder, "building-resume")):
            continue
        if os.path.isfile(os.path.join(folder, "building-resumed")):
            continue
        # A note cut off while bin/finish wrote it is missing, never settled: hold the Epic up.
        try:
            with open(os.path.join(folder, "building-resume"), encoding="utf8") as handle:
                if len(handle.read().splitlines()) < 3:
                    return None
        except OSError:
            return None
        if run.bead not in under:
            under[run.bead] = _under(repo, run.bead, epic)
        if under[run.bead] is None:
            return None
        if not under[run.bead]:
            continue
        blocked = _retry_blocked(repo, run)
        if blocked is None:
            return None
        if not blocked:
            pending.append(run)
    return pending


def _make_resume(repo, epic, branch, run, say):
    """Makes the one retry of an ended Run whose resume is pending, under the Epic's lock.

    An Epic naming no branch is reported first, as a piece that cannot start is, and the
    retry left unmarked: the branch check must come before anything is written, or a missing
    branch would use the retry up in silence. The Run is then asked for again by id and its
    ending and piece rechecked (`_retry_blocked`): one resumed by hand, already retried, or
    landed or refused while this call walked Beads is never asked for a second time, and no
    next piece starts beside a resume under way. Blocked or no longer failed goes on telling
    nothing; going, unreadable or already retried ends having done nothing. Otherwise
    `building-resumed` is written first, the pending note taken away, and Archon asked once.
    True ends the call (asked for, answer not known with its Notice told saying so, or
    nothing safely made); False goes on (refused and told, or nothing left to retry)."""
    if not branch:
        line = f"factory build: Run {run.id} for Bead {run.bead} was not resumed, because {epic} names no Epic branch"
        _tell_once(repo, epic, line, "start")
        _say(say, line)
        return True
    folder = artifacts_of(run)
    again = run_by_id(run.id, ASK_SECONDS)
    if again is None:
        _say(say, f"factory: Archon could not be read, so nothing was started for {epic}")
        return True
    if again.status in ("pending", "running", "paused"):
        _say(say, f"factory: a resume of Run {run.id} is pending for {epic}, so nothing was started")
        return True
    if again.status != "failed":
        return False
    blocked = _retry_blocked(repo, again)
    if blocked is None:
        _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
        return True
    if blocked:
        return False
    if not os.path.isfile(os.path.join(folder, "building-resume")) or os.path.isfile(os.path.join(folder, "building-resumed")):
        _say(say, f"factory: a resume of Run {run.id} is pending for {epic}, so nothing was started")
        return True
    pane, notice = _resume_note(folder)
    try:
        with open(os.path.join(folder, "building-resumed"), "w", encoding="utf8") as handle:
            handle.write(run.id + "\n")
    except OSError:
        _say(say, f"factory: Run {run.id}'s resume could not be marked, so nothing was started for {epic}")
        return True
    with contextlib.suppress(OSError):
        os.unlink(os.path.join(folder, "building-resume"))
    archon = find_archon()
    if archon is None:
        accepted, reason = None, "Archon could not be read, so whether the resume began is not known"
    else:
        accepted, reason = _asked(archon, ["workflow", "resume", run.id, "--detach"], repo, _env(repo, epic, branch))
    if accepted:
        _say(say, f"factory: asked Archon to resume Run {run.id} for Bead {run.bead}")
        return True
    line = notice
    if accepted is None:
        line = f"{line} {reason}"
    options = ("--allow-in-run",) if os.environ.get("WORKFLOW_ID") else ()
    tell_pane(pane, line, *options)
    _say(say, line)
    return accepted is None


def _advance(repo, epic, say, ignore_run="", by_itself=False):
    """Does the next thing for a marked Epic, read afresh: nothing while a build or a waiting start
    of it stands, else the first ready piece, else the final review where nothing blocks the landing."""
    record = bead_record(repo, epic)
    if record is None:
        _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
        return
    recent_runs = recent()
    left = _clear_landed(repo, epic, recent_runs)
    if record.get("status") == "closed":
        # Nothing starts for a closed Epic, but its landed last piece was still cleared above:
        # with nothing left standing, its review mark goes too, so the look does not call for
        # it for ever. An open Epic's mark stands whatever was cleared (the rule at the top).
        if not left:
            _clear_marker(epic, "review-start")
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
    killed = None
    for run in found:
        if ignore_run and run.id == ignore_run:
            # The Run that is ending is ignored as something going, but not unseen: the rule
            # at the top counts it as a piece really started, where that build began after
            # the review was asked for and its Bead can be read.
            if run.bead and run.bead != epic and _under(repo, run.bead, epic) is True:
                _clear_review_marker_for(epic, run)
            continue
        under = _under(repo, run.bead, epic)
        if under is None:
            _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
            return
        if under:
            # A build of a piece of this Epic going is a piece really started (the rule at
            # the top), whoever started it; the final review's own Run names the Epic itself.
            if run.bead != epic:
                _clear_review_marker_for(epic, run)
            if killed is None:
                killed = {each.id for each in dead(found, ASK_SECONDS)}
            if run.id in killed:
                subject = f"Epic {epic}" if run.bead == epic else f"Bead {run.bead}"
                line = (
                    f"factory build: Run {run.id} for {subject} was killed, though Archon still "
                    f"lists it as {run.status}, so nothing was started for {epic}"
                )
                _tell_once(repo, epic, line, f"dead:{run.id}")
                _say(say, line)
                return
            _say(say, f"factory: a build of {epic} is {run.status}, so nothing was started")
            return
    # The pending retry is read last of the three, from a fresh listing here: a note written
    # while this call read what waits and what is going is seen by this reading though the
    # Run it names has ended and so stands in neither list, and a resume accepted in between
    # is seen going in it. Archon or Beads not answering holds the Epic up likewise.
    fresh = recent(limit=RETRY_SEARCH_LIMIT)
    if fresh is None:
        _say(say, f"factory: Archon could not be read, so nothing was started for {epic}")
        return
    candidates = _pending_resumes(repo, epic, fresh, ignore_run)
    if candidates is None:
        _say(say, f"factory: {epic}'s Beads could not be read, so nothing was started")
        return
    for run in candidates:
        if run.status in ("pending", "running", "paused"):
            _say(say, f"factory: a resume of Run {run.id} is pending for {epic}, so nothing was started")
            return
        if run.status != "failed":
            continue
        if _make_resume(repo, epic, branch, run, say):
            return
        break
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
                _clear_marker(epic, "review-start")
                line = f"factory build: Bead {bead} is labelled by-hand, so it is claimed for the Epic's agent and no Run was started for it"
                _tell_manager(repo, epic, line)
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
    pending = []
    found = recent(limit=RETRY_SEARCH_LIMIT)
    if found is None:
        failures.append(f"Archon could not be read, so whether a failed build of {epic} awaits its one resume is not known")
    else:
        candidates = _pending_resumes(repo, epic, found)
        if candidates is None:
            failures.append(f"{epic}'s Beads could not be read, so a failed build awaiting its one resume was not named")
        else:
            pending = [run.id for run in candidates if run.status == "failed"]
    if not failures:
        _clear_marker(epic, "could-not-start")
        _clear_marker(epic, "review-start")
        said = f"factory: {epic} is no longer being built"
        if took:
            said += f"; took {', '.join(took)} out of the queue"
        if pending:
            said += f"; Run {', '.join(pending)} awaits its one resume, which was not made yet, so give factory build {epic} again to make it"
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
    if not stop and held.get("status") == "closed" and not nxt:
        sys.exit(f"factory: {epic} is closed, so it cannot be built")
    # A closed Epic's own call still goes through `_advance` under the lock, which starts
    # nothing for it but clears its landed last piece and, with nothing left, its review mark.
    try:
        with _locked(epic):
            if stop:
                failures = _stop(repo, epic)
                if failures:
                    sys.exit(f"factory: {epic} is not fully stopped: {'; '.join(failures)}")
                return
            if held.get("status") == "closed":
                _advance(repo, epic, say=False, ignore_run=ignore_run, by_itself=True)
                return
            if not nxt and not label_bead(repo, epic, BUILDING):
                sys.exit(f"factory: the building mark could not be put on {epic}")
            _advance(repo, epic, say=not nxt, ignore_run=ignore_run, by_itself=nxt)
    except _LockTimeout:
        if not nxt:
            sys.exit(f"factory: another factory build for {epic} is still running, so this call did nothing")
