"""Which projects are going, which go next, and setting them going.

A script decides this, never an agent: the GM, the live page's button and the end of a project's
work all run the same `factory wake`, and a clock or an always-on agent can later.

A project holds one of this Mac's places (the Profile's MAX_PROJECTS: four unless it says
otherwise, `none` for no limit, and 0 for no project set going by itself) while a Run of it is going or waiting to start, its Project Manager or an Epic
Manager is working, or it was woken in the last few minutes and has not started yet. An idle Epic Manager holds no place on its own account. A project goes
next when all of these hold: it is active on the roadmap, its priority is at or above the floor,
it holds no place, it was not woken in the last three hours, and it has something to do, which is
ready work in its Beads or an answer of the person's nobody has acted on. The next ones go by
priority, then due date, then name, as many as there are free places. Lowering the limit stops
nothing that is going.

    factory motion [--json]           who holds a place and why, the limit, and the free places
    factory wake [--dry-run]          set the next projects going, as far as places are free
    factory wake <project>...         set these going now, whatever the limit: the person named them
    factory pause [<why>]             start no new Run and wake no project until `factory resume`
    factory out-of-work --project <repo>  the check that ends each Project Manager's turn: a project
                                      with nothing ready and nothing building says so in the news
                                      once, and offers its place to the next project every time,
                                      because an offer made while the Factory is paused or Archon
                                      does not answer comes to nothing
    factory stuck "<what it waits on>"  the same feed, for a wait outside the project that only its
                                      Project Manager can judge

While the Factory is paused, `wake` sends nothing and says so, except to a project named.

Several wakes may run at once. One lock covers choosing the projects and recording them as woken, so
each wake sees what the one before it chose. The reads choosing makes under it are bounded, one read
and the whole choosing, so an Archon or a bd that hangs counts as no answer and frees the lock.

A wake for a project the person named does not take that lock, so it never waits for another wake's
reads, and its project holds a place like every other one. So in the one step that records its choice,
an unnamed wake drops every project woken since its choosing began, and keeps no more of the rest than
there are places left once those are counted.

Telling their Managers comes after, outside the lock, because starting one takes up to a minute. A
project whose Manager could not be told is taken out of the record again, as is every project a wake
stopped halfway had not told yet.
"""
import contextlib
import datetime
import fcntl
import json
import os
import signal
import subprocess
import sys
import time

from factory_core.build_order import priority_level
from factory_core import managers as managers_module
from factory_core import news, runs as runs_module, settings
from factory_core.place import BIN, FACTORY_ROOT, verb_usage
from factory_core.projects import (
    beads_read_with_signature, below_priority_floor, due_moment, exported_beads, listed_repos, not_a_project,
    priority_floor, project_name, project_roadmap, repo_groups,
)
from factory_core.reads import AskReadLimits, _deadline_seconds_from_env, bd_json, stop_reads_when_signalled

WOKEN = os.path.join(FACTORY_ROOT, "woken.json")
CHOOSING = os.path.join(FACTORY_ROOT, "waking")
TOLD_OUT_OF_WORK = os.path.join(FACTORY_ROOT, "out-of-work.json")
PAUSED = os.path.join(FACTORY_ROOT, "paused")
STARTING_FOR = 5 * 60
NOT_AGAIN_FOR = 3 * 60 * 60
# How long choosing's reads may run under the lock: one read this long, and choosing whole no longer,
# so a hung read frees the lock instead of holding every later wake. The environment can shorten
# either for tests, as `factory asks` allows for its reads.
CHOOSING_READ_SECONDS = 20
CHOOSING_WHOLE_SECONDS = 120
GET_TO_WORK = "Get to work, on the person's word: this project has something ready and a place is free."


def _kept(path):
    try:
        with open(path, encoding="utf8") as handle:
            held = json.load(handle)
        return held if isinstance(held, dict) else {}
    except (OSError, ValueError):
        return {}


def _choosing_seconds():
    """How long choosing whole may take, and so how long another wake waits for it."""
    return _deadline_seconds_from_env("FACTORY_WAKE_TIMEOUT_SECONDS", CHOOSING_WHOLE_SECONDS)


def _read_limits():
    """The time bounds for the reads of one choosing, or of one `factory motion`."""
    return AskReadLimits(
        _choosing_seconds(),
        _deadline_seconds_from_env("FACTORY_WAKE_READ_TIMEOUT_SECONDS", CHOOSING_READ_SECONDS),
    )


@contextlib.contextmanager
def _one_at_a_time(path, wait_for=None):
    """One program at a time at `path`, and whether the lock was taken.

    With no `wait_for` it waits as long as it takes, for the records, whose holders only read and
    write a file. Given `wait_for` seconds it gives up after them and yields False, for choosing,
    whose holder makes the bounded reads above: another wake need not queue behind those reads
    without end, and the next turn offers the place again.
    """
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".lock", "a", encoding="utf8") as lock:
        if wait_for is None:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield True
            return
        deadline = time.monotonic() + wait_for
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    yield False
                    return
                time.sleep(0.02)
        yield True


def _change(path, change):
    """Changes a record in place, and gives what `change` returned. Reading and writing are one step,
    so two programs that write at once both keep their entry."""
    with _one_at_a_time(path):
        held = _kept(path)
        before = dict(held)
        answer = change(held)
        if held != before:
            with open(path + ".new", "w", encoding="utf8") as handle:
                json.dump(held, handle, indent=1)
            os.replace(path + ".new", path)
        return answer


def paused():
    """Why the Factory is paused, or None when it is not."""
    try:
        with open(PAUSED, encoding="utf8") as handle:
            return handle.read().strip() or "the person asked for it"
    except OSError:
        return None


def limit_number(value):
    """A limit the settings list allows, as a number to count against, a billion at most.
    The list allows a number of any length, and int() refuses one of thousands of digits;
    eleven digits already pass the cap, so the rest are never read."""
    return min(int(value.lstrip("+0")[:11] or "0"), 10**9)


def project_limit():
    """The most projects that may be going at once on this Mac, or None for no limit:
    the empty value, which is how the settings list reads a hand-typed none and
    an empty line."""
    named = settings.get_value("MAX_PROJECTS")
    return None if named == "" else limit_number(named)


def free_places(held, limit):
    """How many more projects may be set going: as many as there are listed where nothing limits them."""
    return len(listed_repos()) if limit is None else max(0, limit - len(held))


def places(going=None, up=None, limits=None, waiting=None):
    """Who holds a place and why: {project name: {reasons, in_motion, runs_in_motion}},
    or None when Archon could not say which Runs are going, a read cut off at `limits` included,
    or the starts waiting in the Run queue could not be read: a queued build holds its project's
    place like a going one, and a queue nobody could read is missing, never no starts waiting.
    `waiting` given is that list already read, as `runs_module.waiting_checked` lists it."""
    # What waits is read before what is going, back to back, as `building._advance` reads
    # them: a start the Run queue hands to Archon between the two reads is in the waiting
    # list already read or in the going list read after it, and never in neither, so its
    # project holds its place either way.
    if waiting is None:
        waiting, problem = runs_module.waiting_checked()
        if problem is not None:
            return None
    going = runs_module.going(limits=limits) if going is None else going
    if going is None:
        return None
    up = managers_module.running() if up is None else up
    names = {project_name(repo) for repo in listed_repos()}
    held = {}

    def hold(project, reason, **facts):
        if project not in names:
            return
        entry = held.setdefault(project, {"reasons": [], "in_motion": False, "runs_in_motion": 0})
        if reason not in entry["reasons"]:
            entry["reasons"].append(reason)
        for fact, amount in facts.items():
            entry[fact] = entry[fact] or amount if isinstance(amount, bool) else entry[fact] + amount

    for manager in up:
        if manager.role in ("pm", "em", "eo") and manager.state == "working":
            hold(manager.project, "its Project Manager is working" if manager.role == "pm" else "an Epic Manager is working")
    for run in going:
        reason = "a Run is paused" if run.status == "paused" else "a Run is waiting to start" if run.status == "pending" else "a Run is going"
        hold(run.project, reason, in_motion=True, runs_in_motion=1)
    for queued in waiting:
        hold(queued.get("project", ""), "a Run is waiting to start", in_motion=True, runs_in_motion=1)
    for project, woken_at in _kept(WOKEN).items():
        if time.time() - woken_at < STARTING_FOR:
            hold(project, "it was just set going")
    return held


def something_to_do(repo, limits):
    """What a project has to do, in a few words, "" when nothing, or None when bd does not answer."""
    beads = exported_beads(repo, limits=limits)
    if beads is not None and any("answered" in (bead.get("labels") or []) for bead in beads):
        return "an answer waits to be acted on"
    ready = ready_work(repo, limits=limits)
    if ready is None:
        return None
    return "ready work" if ready else ""


def going_next(held, limit, limits):
    """The projects to set going, best first: [(repo, name, what it has to do)].

    Every read it makes runs under `limits`, so choosing under the lock ends in time
    however slowly Archon or bd answers; a project whose read is cut off is skipped this time,
    and the next choosing reads it again.
    """
    free = free_places(held, limit)
    if not free:
        return []
    floor, woken, now = priority_floor(), _kept(WOKEN), time.time()
    candidates = []
    for repo, _group in repo_groups(listed_repos(), limits=limits):
        entry = project_roadmap(repo, limits=limits)
        if entry.get("state") != "active" or below_priority_floor(entry, floor):
            continue
        name = project_name(repo)
        if name in held or now - woken.get(name, 0) < NOT_AGAIN_FOR:
            continue
        candidates.append((priority_level(entry.get("priority")), entry.get("due") or "9999", name, repo))
    chosen = []
    for _priority, _due, name, repo in sorted(candidates):
        # Beads is asked only as far down this line as there are places to fill.
        what = something_to_do(repo, limits=limits)
        if what:
            chosen.append((repo, name, what))
        if len(chosen) == free:
            break
    return chosen


def send_to(repo, line):
    """Leaves a line for a project's Project Manager, which bin/tell-pm opens after it when none runs.

    A line left unread is not told, though report-pm ends well with it safe in the Notice
    file: its sentence is the trouble, so the wake says the project was not set going and
    the next wake tries it again, rather than marking it woken for hours. A report that
    could not be left at all and said nothing is trouble too, in the words below."""
    told = managers_module.leave_line("report-pm", "--woken", repo, line)
    if told.trouble:
        return told.trouble
    return "" if told.left else "report-pm left nothing"


def _told_at(woken, name, chosen_at):
    """Renews a told project's moment to when it was told, unless another wake has written it since.

    Managers are told one after another and a start may take a minute, so the moment the project
    was chosen would eat into the last one's minutes as just set going."""
    if woken.get(name) == chosen_at:
        woken[name] = time.time()


def _take_back(woken, untold, chosen_at):
    """Puts each project nobody told back to its entry in `untold`, unless another wake has written it since."""
    for name, before in untold.items():
        if woken.get(name) != chosen_at:
            continue
        del woken[name]
        if before is not None:
            woken[name] = before


def _still_fitting(chosen, woken, since, held, limit):
    """The chosen projects that may still go, now that the record reads `woken` and no longer `since`,
    as it did when choosing began: none woken in between, and no more than the places left once
    those are counted beside the ones that `held` a place already."""
    woken_since = {name for name, at in woken.items() if since.get(name) != at}
    fitting = [entry for entry in chosen if entry[1] not in woken_since]
    return fitting[:free_places(woken_since.union(held), limit)]


def _mark_woken(choice):
    """Records as woken now the projects that `choice` gives for the record as it stands. Gives those
    projects, that moment, and each one's entry before it or None."""
    now = time.time()

    def mark(woken):
        chosen = choice(woken)
        before = {name: woken.get(name) for _repo, name, _what in chosen}
        woken.update(dict.fromkeys(before, now))
        return chosen, now, before

    return _change(WOKEN, mark)


def _stop(signum, _frame):
    """Ends a sending wake by signal, so its `finally` can take back what it had not told."""
    raise SystemExit(128 + signum)


def _tell(chosen, chosen_at, before):
    """Tells each chosen project's Manager, and gives whether all of them were told.

    A wake stopped halfway must not leave projects marked as woken that nobody told: they would hold
    a place and be passed over for hours. So a signal raises here instead of ending the wake at once
    (a time limit sends SIGTERM, a person Ctrl-C), and whoever was not told is taken back.
    """
    untold = dict(before)
    for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(signum, _stop)
    try:
        for repo, name, what in chosen:
            trouble = send_to(repo, GET_TO_WORK)
            if trouble:
                sys.stderr.write(f"factory: {name} was not set going: {trouble}\n")
                continue
            untold.pop(name, None)
            _change(WOKEN, lambda woken: _told_at(woken, name, chosen_at))
            print(f"{name} was set going: {what}")
    finally:
        _change(WOKEN, lambda woken: _take_back(woken, untold, chosen_at))
    return not untold


def hand_on():
    """Offers the free places to the next projects, in a `factory wake` of its own, because opening a
    Manager takes longer than the end of a turn may."""
    subprocess.Popen(
        [os.path.join(BIN, "factory"), "wake"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True
    )


def wake(argv):
    """`factory wake [--dry-run] | <project>...`: see the top of this module."""
    dry_run = argv == ["--dry-run"]
    named = [] if dry_run else argv
    if any(word.startswith("-") for word in named):
        sys.exit(verb_usage('wake'))

    if named:
        # A project the person named needs no choosing and no Archon answer, so it takes no
        # choosing lock: it must not wait behind another wake's reads, however slow they run.
        by_name = {project_name(repo): repo for repo in listed_repos()}
        unknown = [name for name in named if name not in by_name]
        if unknown:
            sys.exit(f"factory: no project named {', '.join(unknown)} is on this Mac's list")
        named_ones = [(by_name[name], name, "the person named it") for name in named]
        chosen, chosen_at, before = _mark_woken(lambda _woken: named_ones)
    else:
        with _one_at_a_time(CHOOSING, wait_for=_choosing_seconds()) as choosing:
            if not choosing:
                print("nothing was set going: another wake is still choosing the next projects")
                return
            why = paused()
            if why:
                print(f"nothing was set going: the Factory is paused ({why})")
                return
            limits = _read_limits()
            since = _kept(WOKEN)
            held = places(limits=limits)
            if held is None:
                sys.exit("factory: which Runs are going or waiting could not be read, so nothing was set going")
            limit = project_limit()
            next_ones = going_next(held, limit, limits)
            if dry_run:
                chosen = next_ones
            else:
                chosen, chosen_at, before = _mark_woken(lambda woken: _still_fitting(next_ones, woken, since, held, limit))
        if not chosen:
            print(
                "nothing was set going: a read did not answer in time, so ready work may have been missed" if limits.cut_off
                else "nothing to set going: no place is free, or no project has anything ready"
            )
            return
    if dry_run:
        for _repo, name, what in chosen:
            print(f"{name} would go next: {what}")
        return
    if not _tell(chosen, chosen_at, before):
        sys.exit(1)


def motion(argv):
    """`factory motion [--json]`: see the top of this module."""
    if argv not in ([], ["--json"]):
        sys.exit(verb_usage('motion'))
    held = places(limits=_read_limits())
    if held is None:
        sys.exit("factory: which Runs are going or waiting could not be read, so no count of free places was given")
    limit = project_limit()
    free = None if limit is None else free_places(held, limit)
    if argv:
        print(json.dumps({
            "projects": [{"project": name, **facts} for name, facts in sorted(held.items())],
            "count": len(held), "in_motion_count": sum(facts["in_motion"] for facts in held.values()),
            "limit": limit, "free": free, "paused": paused(),
        }))
        return
    for name, facts in sorted(held.items()):
        print(f"{name}: {', '.join(facts['reasons'])}")
    print((f"{len(held)} going, with no limit" if limit is None else f"{len(held)} of {limit} places taken, {free} free") + (f"; paused: {paused()}" if paused() else ""))


def out_of_work(argv):
    """The turn-end check: see the top of this module. It says each run-out once."""
    if len(argv) != 2 or argv[0] != "--project":
        sys.exit(verb_usage('out-of-work'))
    repo = os.path.realpath(os.path.expanduser(argv[1]))
    if not_a_project(repo):
        return
    stop_reads_when_signalled()
    name = managers_module.project_of_folder(repo)
    run_out = nothing_to_do(repo)
    if run_out is None:
        sys.exit(f"factory: {name}'s ready or building work could not be read")
    if not run_out:
        _change(TOLD_OUT_OF_WORK, lambda told: told.pop(name, None))
        return
    now = time.time()
    if _change(TOLD_OUT_OF_WORK, lambda told: told.setdefault(name, now)) == now:
        news.happened(news.OUT_OF_WORK, name, f"{name} is out of work: nothing ready and nothing building")
    hand_on()


def nothing_to_do(repo, limits=None):
    """Whether a project has nothing ready and nothing building: True, False, or None when bd does not answer.

    The one rule `factory out-of-work` and every other reader of a run-out project share: nothing
    building (`bd list --status=in_progress`) and nothing ready (`bd ready`, Epics and spikes aside)
    is out of work. A read bd does not answer is None, never a run-out project.
    """
    building = bd_json("-C", repo, "list", "--status=in_progress", "--json", "--limit", "1", limits=limits)
    ready = ready_work(repo, limits=limits)
    if not isinstance(building, list):
        return None
    return run_out(bool(building), ready)


def run_out(building, ready):
    """Whether nothing building and nothing ready is out of work, from the two answers already read.

    `ready` is `ready_work`'s answer — a list, empty where bd lists nothing ready — or None
    where bd did not answer, which is never a run-out project. The door takes its building
    from the project's one export read and its ready from `ready_work_cached`, bd's own
    answer kept by store signature; `nothing_to_do` takes both from its own reads. Either
    way what counts as ready is bd ready's answer, never a copy of its rule here.
    """
    return None if ready is None else not building and not ready


def ready_expiry(beads):
    """The earliest future deferral in Beads already read, as an ISO moment, or None when none stands.

    A kept ready answer may stand until then: past the earliest deferral bd ready may wake
    a Bead with no write in the store, so an answer kept by signature alone would outstay
    the readiness it found.
    """
    now = datetime.datetime.now(datetime.timezone.utc)
    future = [
        moment
        for bead in beads or []
        if isinstance(bead, dict) and (moment := due_moment(bead.get("defer_until"))) is not None and moment > now
    ]
    return min(future).isoformat(timespec="seconds") if future else None


def ready_work_cached(repo, limits=None, valid_until=None):
    """The project's ready work with when it was read: (rows or None, taken at), kept by store signature.

    The read is `ready_work` itself — bd's own answer, with Epics and spikes aside — kept
    by projects.beads_read_with_signature until the store changes or `valid_until`, the
    earliest future deferral in the project's Beads (see ready_expiry), passes. None, not
    [], is bd not answering, exactly as ready_work answers.
    """
    rows, _signature, _taken_at, taken_iso = beads_read_with_signature(
        repo, "ready", lambda: ready_work(repo, limits=limits), valid_until=valid_until
    )
    return rows, taken_iso


def ready_work(repo, limits=None):
    """The project's ready work — `bd ready` with Epics and spikes aside — or None when bd does not answer.

    The one ready-work query waking and every run-out reader share, so the two never drift apart
    over what counts as ready.
    """
    ready = bd_json("-C", repo, "ready", "--exclude-type=spike,epic", "--json", "--limit", "1", limits=limits)
    return ready if isinstance(ready, list) else None


def stuck(argv):
    """`factory stuck "<what the project waits on>"`, run in the project's folder."""
    if not argv:
        sys.exit(verb_usage('stuck'))
    name = managers_module.project_of_folder(os.getcwd())
    if not news.happened(news.STUCK, name, f"{name} is stuck: {' '.join(argv)}"):
        sys.exit(1)
    print(f"factory: kept for the catch-up: {name} is stuck: {' '.join(argv)}")
