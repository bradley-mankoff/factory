"""Upkeep: a change to the programs Runs and Managers run on takes one turn in the Run queue.

A new release and an install that applies a changed setting both take a moment when nothing builds. A
build finishes on its own version of the Factory (scripts/install-version), but an install also changes
what all builds share: Archon, and the packages in the Runs' pi folder. Each used to wait for that
moment by a rule of its own, and on a busy Mac it never came. Here they wait together: the turn holds
new starts back, lets the builds that are going finish, does all the upkeep that waits, and lets the
starts go again, one at a time (bin/run-slots spaces them).

A Run paused at a question of the person's builds nothing, so it holds nothing up, with one
exception: a new release can change the Archon that Run will finish on. So a release also waits
until no Run is paused, and holds no start back while it waits for the person.

    factory upkeep                         what waits, what runs, and how the last ones ended
    factory upkeep update|apply            add one and return; the turn runs by itself
    factory upkeep cancel                  drop what still waits; a job that has begun finishes
    factory pause ["<why>"]                start no new Run and wake no project
    factory resume                         let them go again, and set the next projects going

`update` brings the newest release, and `apply` runs the installed release's own installer again,
which is what a changed setting needs. A refresh of the Runs' extensions waits for nothing, so it
is no job here (factory_core/run_packages.py). The turn runs apart from whatever asked for it, so
closing that pane stops nothing. One turn runs at a time; a job asked for while it runs joins it.
A job that fails says why here and in the news, and the queue goes on.

Managers are not restarted here. Each one sees by itself that what it runs on has changed and
restarts once it is quiet (project-manager/factory-manager.ts), so an install that changes no file
a Manager loads restarts nobody.
"""
import fcntl
import json
import os
import subprocess
import sys
import time

from factory_core import news, runs as runs_module
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.waking import PAUSED, hand_on, paused

STATE = os.path.join(FACTORY_ROOT, "upkeep.json")
LOCK = os.path.join(FACTORY_ROOT, "upkeep.lock")
LOG = os.path.join(FACTORY_ROOT, "upkeep.log")
# bin/run-slots gives no slot while this file names a process that still runs, or while the
# Factory is paused.
HOLD = os.path.join(FACTORY_ROOT, "run-queue.held")
JOBS = {
    "update": [os.path.join(BIN, "factory"), "update", "--now"],
    "apply": [os.path.join(FACTORY_ROOT, "release", "scripts", "install.sh")],
}
LOOK_EVERY = float(os.environ.get("FACTORY_UPKEEP_LOOK_SECONDS") or 10)
USAGE = "usage: factory upkeep [update|apply|cancel]"


def _state(change=None):
    """The turn's state, changed under a lock when `change` is given: the jobs that wait, the one
    running, and how each ended last."""
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(STATE + ".lock", "a+") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        try:
            with open(STATE, encoding="utf8") as handle:
                state = json.load(handle)
        except (OSError, ValueError):
            state = {}
        # An earlier version may have left the name of a job that is none any more.
        state = {
            "waiting": [job for job in state.get("waiting", []) if job in JOBS],
            "running": state.get("running", "") if state.get("running") in JOBS else "",
            "ended": {job: end for job, end in state.get("ended", {}).items() if job in JOBS},
        }
        if change is not None:
            change(state)
            with open(STATE + ".new", "w", encoding="utf8") as handle:
                json.dump(state, handle, indent=1)
            os.replace(STATE + ".new", STATE)
        return state


def in_the_way(job, going):
    """The Runs a job must wait for: every one building or about to, and for a new release the
    paused ones too."""
    return [run for run in going if run.status in ("running", "pending") or (job == "update" and run.status == "paused")]


def quiet_for(job):
    """Whether this job could run right now, or None when Archon cannot say."""
    going = runs_module.going()
    return None if going is None else not in_the_way(job, going)


def go_on():
    """Starts a turn when upkeep waits. One that runs already makes a second end at once, so this may
    be asked at any time: when a job is added, when somebody looks, and at login, because a restart
    of the Mac ends a turn and leaves its jobs waiting."""
    if _state()["waiting"]:
        with open(LOG, "a", encoding="utf8") as log:
            subprocess.Popen([os.path.join(BIN, "factory"), "upkeep", "--turn"], stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)


def ask_for(job):
    """Adds a job and makes sure a turn is running to do it."""
    _state(lambda state: job in state["waiting"] or state["waiting"].append(job))
    go_on()


def _hold(why):
    with open(HOLD, "w", encoding="utf8") as handle:
        json.dump({"pid": os.getpid(), "why": why}, handle)


def _let_go():
    try:
        os.unlink(HOLD)
    except OSError:
        pass


def _turn():
    """Does all the upkeep that waits. A second turn started while one runs ends at once, because the
    running one looks at the list again after it has let go of the lock."""
    while _state()["waiting"]:
        with open(LOCK, "a+") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                return
            # Only a turn that died, with the Mac or by itself, leaves a job named as running.
            _state(lambda state: state.update(running=""))
            try:
                _do_what_waits()
            finally:
                _let_go()


def _do_what_waits():
    while True:
        waiting = _state()["waiting"]
        if not waiting:
            return
        going = runs_module.going()
        ready = [job for job in waiting if going is not None and not in_the_way(job, going)]
        if not ready:
            if going is not None and any(run.status in ("running", "pending") for run in going):
                _hold(f"upkeep waits for the builds going now to end: {', '.join(waiting)}")
            else:
                # Only a question of the person's, or an Archon that does not answer, is in the way.
                # Neither is a reason to keep builds from starting.
                _let_go()
            time.sleep(LOOK_EVERY)
            continue
        _hold(f"upkeep is running: {', '.join(ready)}")
        # A start that took its slot just before the hold is seen by this second look.
        going = runs_module.going()
        if going is None or in_the_way(ready[0], going):
            continue
        _run(ready[0])


def _run(job):
    def begins(state):
        state["running"] = job
        state["waiting"] = [each for each in state["waiting"] if each != job]

    _state(begins)
    try:
        done = subprocess.run(JOBS[job], stdin=subprocess.DEVNULL, capture_output=True, text=True)
        worked, said = done.returncode == 0, (done.stdout + done.stderr).strip()
    except OSError as error:
        worked, said = False, str(error)
    print(f"{time.strftime('%F %T')} {job}: {'done' if worked else 'failed'}\n{said}", flush=True)
    ended = {"at": time.strftime("%Y-%m-%d %H:%M"), "worked": worked, "last_lines": said.splitlines()[-12:]}

    def ends(state):
        state["running"] = ""
        state["ended"][job] = ended

    _state(ends)
    if not worked:
        news.happened(news.STUCK, "factory", f"The Factory's upkeep '{job}' failed: {said.splitlines()[-1] if said else 'it said nothing'}")


def upkeep(argv):
    """`factory upkeep`: see the top of this module."""
    if argv == ["--turn"]:
        _turn()
        return
    if argv == ["cancel"]:
        dropped = _state()["waiting"]
        _state(lambda state: state.update(waiting=[]))
        print(f"dropped: {', '.join(dropped)}" if dropped else "nothing waited")
        return
    if len(argv) == 1 and argv[0] in JOBS:
        ask_for(argv[0])
        going = runs_module.going()
        ahead = in_the_way(argv[0], going) if going is not None else []
        print(f"{argv[0]} takes its turn " + (f"when {len(ahead)} Run{'s end' if len(ahead) > 1 else ' ends'}" if ahead else "now") + "; see: factory upkeep")
        return
    if argv not in ([], ["--json"]):
        sys.exit(USAGE)
    go_on()
    state = _state()
    if argv:
        print(json.dumps({**state, "paused": paused()}, indent=2))
        return
    if paused():
        print(f"the Factory is paused: {paused()}")
    if state["running"]:
        print(f"running: {state['running']}")
    if state["waiting"]:
        print(f"waiting: {', '.join(state['waiting'])}")
    for job, end in state["ended"].items():
        print(f"{end['at']}  {job} {'done' if end['worked'] else 'failed'}")
        if not end["worked"]:
            print("\n".join(f"    {line}" for line in end["last_lines"]))
    if not (paused() or state["running"] or state["waiting"] or state["ended"]):
        print("no upkeep waits")


def pause(argv):
    """`factory pause ["<why>"]`: Runs that are going finish, and no other starts."""
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(PAUSED, "w", encoding="utf8") as handle:
        handle.write((" ".join(argv) or "the person asked for it") + "\n")
    print("paused: the Runs going now finish, no new one starts and no project is woken until: factory resume")


def resume(argv):
    """`factory resume`."""
    if argv:
        sys.exit("usage: factory resume")
    try:
        os.unlink(PAUSED)
    except OSError:
        print("the Factory was not paused")
        return
    hand_on()
    print("resumed: waiting Runs start again, one at a time, and free places go to the next projects")
