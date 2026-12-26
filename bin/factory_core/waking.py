"""Which projects are going, which go next, and setting them going.

A script decides this, never an agent: the GM, the live page's button and the end of a project's
work all run the same `factory wake`, and a clock or an always-on agent can later.

A project holds one of this Mac's places (the Profile's MAX_PROJECTS: four unless it says
otherwise, and `none` for no limit) while an Epic Manager of it is up, a Run of it is going, its Project Manager or an Epic
Owner is working, or it was woken in the last few minutes and has not started yet. A project goes
next when all of these hold: it is active on the roadmap, its priority is at or above the floor,
it holds no place, it was not woken in the last three hours, and it has something to do, which is
ready work in its Beads or an answer of the person's nobody has acted on. A project with an open
Epic at P0 counts as a P0 project, for the floor and for its place in line, however low its root
Bead stands. The next ones go by priority, then due date, then name, as many as there are free
places. Lowering the limit stops nothing that is going.

    factory motion [--json]           who holds a place and why, the limit, and the free places
    factory wake [--dry-run]          set the next projects going, as far as places are free
    factory wake <project>...         set these going now, whatever the limit: the person named them
    factory pause [<why>]             start no new Run and wake no project until `factory resume`
    factory out-of-work --project <repo>  the check that ends each Project Manager's turn: a project
                                      with nothing ready and nothing building says so in the news
                                      once, and its free place goes to the next project
    factory stuck "<what it waits on>"  the same feed, for a wait outside the project that only its
                                      Project Manager can judge

While the Factory is paused, `wake` sends nothing and says so, except to a project named.
"""
import json
import os
import subprocess
import sys
import time

from factory_core import managers as managers_module
from factory_core import news, runs as runs_module, settings
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.projects import (
    below_priority_floor, effective_project_level, exported_beads, listed_repos, not_a_project, priority_floor,
    project_name, project_roadmap, repo_groups,
)
from factory_core.reads import bd_json, stop_reads_when_signalled

WOKEN = os.path.join(FACTORY_ROOT, "woken.json")
TOLD_OUT_OF_WORK = os.path.join(FACTORY_ROOT, "out-of-work.json")
PAUSED = os.path.join(FACTORY_ROOT, "paused")
STARTING_FOR = 5 * 60
NOT_AGAIN_FOR = 3 * 60 * 60
GET_TO_WORK = "Get to work, on the person's word: this project has something ready and a place is free."


def _kept(path):
    try:
        with open(path, encoding="utf8") as handle:
            held = json.load(handle)
        return held if isinstance(held, dict) else {}
    except (OSError, ValueError):
        return {}


def _keep(path, held):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".new", "w", encoding="utf8") as handle:
        json.dump(held, handle, indent=1)
    os.replace(path + ".new", path)


def paused():
    """Why the Factory is paused, or None when it is not."""
    try:
        with open(PAUSED, encoding="utf8") as handle:
            return handle.read().strip() or "the person asked for it"
    except OSError:
        return None


def project_limit():
    """The most projects that may be going at once on this Mac, or None for no limit."""
    named = settings.get_value("MAX_PROJECTS").lower()
    return None if named == "none" else int(named)


def free_places(held, limit):
    """How many more projects may be set going: as many as there are listed where nothing limits them."""
    return len(listed_repos()) if limit is None else max(0, limit - len(held))


def places(going=None, up=None):
    """Who holds a place and why: {project name: {reasons, in_motion, epic_managers_up, runs_in_motion}},
    or None when Archon could not say which Runs are going."""
    going = runs_module.going() if going is None else going
    if going is None:
        return None
    up = managers_module.running() if up is None else up
    names = {project_name(repo) for repo in listed_repos()}
    held = {}

    def hold(project, reason, **facts):
        if project not in names:
            return
        entry = held.setdefault(project, {"reasons": [], "in_motion": False, "epic_managers_up": 0, "runs_in_motion": 0})
        if reason not in entry["reasons"]:
            entry["reasons"].append(reason)
        for fact, amount in facts.items():
            entry[fact] = entry[fact] or amount if isinstance(amount, bool) else entry[fact] + amount

    for manager in up:
        if manager.role == "em":
            hold(manager.project, "an Epic Manager is up", in_motion=True, epic_managers_up=1)
        elif manager.role in ("pm", "eo") and manager.state == "working":
            hold(manager.project, "its Project Manager is working" if manager.role == "pm" else "an Epic Owner is working")
    for run in going:
        hold(run.project, "a Run is paused" if run.status == "paused" else "a Run is going", in_motion=True, runs_in_motion=1)
    for project, woken_at in _kept(WOKEN).items():
        if time.time() - woken_at < STARTING_FOR:
            hold(project, "it was just set going")
    return held


def something_to_do(repo):
    """What a project has to do, in a few words, "" when nothing, or None when bd does not answer."""
    beads = exported_beads(repo)
    if beads is not None and any("answered" in (bead.get("labels") or []) for bead in beads):
        return "an answer waits to be acted on"
    ready = bd_json("-C", repo, "ready", "--exclude-type=spike,epic", "--json", "--limit", "1")
    if not isinstance(ready, list):
        return None
    return "ready work" if ready else ""


def going_next(held, limit):
    """The projects to set going, best first: [(repo, name, what it has to do)]."""
    free = free_places(held, limit)
    if not free:
        return []
    floor, woken, now = priority_floor(), _kept(WOKEN), time.time()
    candidates = []
    for repo, _group in repo_groups(listed_repos()):
        entry = project_roadmap(repo)
        if entry.get("state") != "active" or below_priority_floor(entry, floor):
            continue
        name = project_name(repo)
        if name in held or now - woken.get(name, 0) < NOT_AGAIN_FOR:
            continue
        candidates.append((effective_project_level(entry), entry.get("due") or "9999", name, repo))
    chosen = []
    for _priority, _due, name, repo in sorted(candidates):
        # Beads is asked only as far down the roadmap as there are places to fill.
        what = something_to_do(repo)
        if what:
            chosen.append((repo, name, what))
        if len(chosen) == free:
            break
    return chosen


def send_to(repo, line):
    """Leaves a line for a project's Project Manager, starting that Manager first when none runs."""
    sent = subprocess.run([os.path.join(BIN, "report-pm"), "--woken", repo, line], capture_output=True, text=True)
    return "" if sent.returncode == 0 else (sent.stderr or sent.stdout).strip() or "report-pm left nothing"


def wake(argv):
    """`factory wake [--dry-run] | <project>...`: see the top of this module."""
    dry_run = argv == ["--dry-run"]
    named = [] if dry_run else argv
    if any(word.startswith("-") for word in named):
        sys.exit("usage: factory wake [--dry-run] | factory wake <project>...")
    if named:
        by_name = {project_name(repo): repo for repo in listed_repos()}
        unknown = [name for name in named if name not in by_name]
        if unknown:
            sys.exit(f"factory: no project named {', '.join(unknown)} is on this Mac's list")
        chosen = [(by_name[name], name, "the person named it") for name in named]
    else:
        why = paused()
        if why:
            print(f"nothing was set going: the Factory is paused ({why})")
            return
        held = places()
        if held is None:
            sys.exit("factory: Archon could not be read, so nothing was set going")
        chosen = going_next(held, project_limit())
    if not chosen:
        print("nothing to set going: no place is free, or no project has anything ready")
        return
    failed = False
    for repo, name, what in chosen:
        if dry_run:
            print(f"{name} would go next: {what}")
            continue
        trouble = send_to(repo, GET_TO_WORK)
        if trouble:
            failed = True
            sys.stderr.write(f"factory: {name} was not set going: {trouble}\n")
            continue
        _keep(WOKEN, {**_kept(WOKEN), name: time.time()})
        print(f"{name} was set going: {what}")
    if failed:
        sys.exit(1)


def motion(argv):
    """`factory motion [--json]`: see the top of this module."""
    if argv not in ([], ["--json"]):
        sys.exit("usage: factory motion [--json]")
    held = places()
    if held is None:
        sys.exit("factory: Archon could not be read, so no count of free places was given")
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
        sys.exit("usage: factory out-of-work --project <repo>")
    repo = os.path.realpath(os.path.expanduser(argv[1]))
    if not_a_project(repo):
        return
    stop_reads_when_signalled()
    name = project_name(repo)
    building = bd_json("-C", repo, "list", "--status=in_progress", "--json", "--limit", "1")
    ready = bd_json("-C", repo, "ready", "--exclude-type=spike,epic", "--json", "--limit", "1")
    if not isinstance(building, list) or not isinstance(ready, list):
        sys.exit(f"factory: {name}'s ready or building work could not be read")
    told = _kept(TOLD_OUT_OF_WORK)
    if building or ready:
        if told.pop(name, None):
            _keep(TOLD_OUT_OF_WORK, told)
        return
    if name in told:
        return
    _keep(TOLD_OUT_OF_WORK, {**told, name: time.time()})
    news.happened(news.OUT_OF_WORK, name, f"{name} is out of work: nothing ready and nothing building")
    # Its place is free, so the next project takes it. This runs on its own, because opening a
    # Manager takes longer than the end of a turn may.
    subprocess.Popen(
        [os.path.join(BIN, "factory"), "wake"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True
    )


def stuck(argv):
    """`factory stuck "<what the project waits on>"`, run in the project's folder."""
    if not argv:
        sys.exit('usage: factory stuck "<what the project waits on>"')
    name = project_name(os.getcwd())
    if not news.happened(news.STUCK, name, f"{name} is stuck: {' '.join(argv)}"):
        sys.exit(1)
    print(f"factory: kept for the catch-up: {name} is stuck: {' '.join(argv)}")
