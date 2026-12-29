"""Upkeep: a new release, or an install that applies a changed setting, goes in while Runs are going.

Each Run finishes on the version and the packages it started with (docs/adr/008), so an install waits
for none, going or paused. No Run starts while the installer works, because a start would get half of
each version. So the turn writes a hold, which bin/run-slots looks for, and then waits for the lock a look
holds until Archon has answered its start: seconds as a rule, and about two minutes when Archon hangs.

One kind of install needs the Mac to itself: one with another version of Archon, or one that cannot
share the Factory's records with the version in use. The new release's own installer says so
(scripts/install.sh --beside-runs). That install waits until no Run is going or paused. While going
Runs alone are in its way it holds starts back, or its moment might never come. While a paused Run is,
or one whose process was killed, as by a restart of the Mac, that Run ends only when somebody answers,
resumes or cancels it, so the install holds back nothing and looks once a minute. While its newest
release cannot be read, it holds back nothing either, because there is nothing to install.

    factory update                         bring the newest release, and wait while it goes in
    factory upkeep                         what waits, what runs, and how the last ones ended
    factory upkeep update|apply            add one and return; the turn runs by itself
    factory upkeep cancel                  drop what still waits; a job that has begun finishes
    factory upkeep --json                  {"waiting", "waits_for": {<job>: {"runs", "why"}}, "running",
                                           "ended", "paused"}; "runs" is null while it is not known
    factory pause ["<why>"]                start no new Run and wake no project
    factory resume                         let them go again, and set the next projects going

`update` brings the newest release, and `apply` runs the installed release's own installer again,
which is what a changed setting needs. The installer itself notes the settings it ran with at
its successful end, captured when it read the Profile, which is what "saved, not applied yet"
is worked out against; a failed install notes nothing. A refresh of the Runs' extensions holds
back nothing, so it is no job here (factory_core/run_packages.py). The turn runs apart from
whatever asked for it, so
closing that pane stops nothing. One turn runs at a time; a job asked for while it runs joins it.
A job that fails says why here and in the news, and the queue goes on.

Managers are not restarted here. Each one sees by itself that what it runs on has changed and
restarts once it is quiet (project-manager/factory-manager.ts), so an install that changes no file
a Manager loads restarts nobody.
"""
import fcntl
import json
import os
import shutil
import subprocess
import sys
import time
from typing import NamedTuple, Optional

from factory_core import news, release, runs as runs_module, start_requests
from factory_core.place import BIN, FACTORY_ROOT, UPDATE_USAGE
from factory_core.reads import run_bounded
from factory_core.waking import PAUSED, hand_on, paused

STATE = os.path.join(FACTORY_ROOT, "upkeep.json")
LOCK = os.path.join(FACTORY_ROOT, "upkeep.lock")
LOG = os.path.join(FACTORY_ROOT, "upkeep.log")
# bin/run-slots starts nothing while this file names a process that still runs, or while the
# Factory is paused.
HOLD = os.path.join(FACTORY_ROOT, "run-queue.held")
JOBS = ("update", "apply")
LOOK_EVERY = float(os.environ.get("FACTORY_UPKEEP_LOOK_SECONDS") or 10)
LOOK_EVERY_WHILE_PAUSED = 6 * LOOK_EVERY
# How long Archon may take to say which Runs are dead.
ASK_SECONDS = 60
# Why a job waits whose release is not known, so neither is whether Runs are in its way.
NOT_READ = "its newest release could not be read yet"
USAGE = "usage: factory upkeep [update|apply|cancel]"


def _state(change=None):
    """The turn's state, changed under a lock when `change` is given: the jobs that wait and for how
    many Runs each does, the one running, and how each ended last."""
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(STATE + ".lock", "a+") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)
        try:
            with open(STATE, encoding="utf8") as handle:
                state = json.load(handle)
        except (OSError, ValueError):
            state = {}
        # An earlier version may have left the name of a job that is none any more.
        waiting = [job for job in state.get("waiting", []) if job in JOBS]
        known = state.get("waits_for", {})
        state = {
            "waiting": waiting,
            "waits_for": {job: known.get(job, {"runs": None, "why": ""}) for job in waiting},
            "running": state.get("running", "") if state.get("running") in JOBS else "",
            "ended": {job: end for job, end in state.get("ended", {}).items() if job in JOBS},
        }
        if change is not None:
            change(state)
            _write(STATE, state)
        return state


def _write(path, content):
    with open(path + ".new", "w", encoding="utf8") as handle:
        json.dump(content, handle, indent=1)
    os.replace(path + ".new", path)


def go_on():
    """Starts a turn when upkeep waits, or when one was cut short. One that runs already makes a
    second end at once, so this may be asked at any time: when a job is added, when somebody looks, and
    at login, because a restart of the Mac ends a turn and leaves its jobs waiting."""
    state = _state()
    if state["waiting"] or state["running"]:
        with open(LOG, "a", encoding="utf8") as log:
            subprocess.Popen([os.path.join(BIN, "factory"), "upkeep", "--turn"], stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)


def ask_for(job):
    """Adds a job and makes sure a turn is running to do it. How it ended before is forgotten, so an
    end that stands afterwards is this asking's."""
    def add(state):
        state["ended"].pop(job, None)
        if job not in state["waiting"]:
            state["waiting"].append(job)

    _state(add)
    go_on()


def snapshot():
    """The turn's state as it stands on disk: the jobs waiting and, under `waits_for`, how many
    Runs each waits for (null while that is not known) and why, the job running, and how each
    job ended last. A reader that only shows it asks here, so a restart of the reader loses
    nothing it would show."""
    return _state()


def turn_dead():
    """Whether no turn runs now. A running turn holds the turn lock for its whole doing, so the
    lock being free means the turn that left a job waiting or running is gone — by finishing,
    whose next look would have cleared it, or by dying, whose jobs a new turn must pick up."""
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(LOCK, "a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return False
        return True


def drop_waiting(job):
    """Drops one job while it waits, leaving every other waiting job standing, and says whether
    it stood waiting to be dropped. A job that has begun is not dropped: it runs to its end."""
    dropped = []

    def drop(state):
        if job in state["waiting"]:
            state["waiting"] = [each for each in state["waiting"] if each != job]
            dropped.append(job)

    _state(drop)
    return bool(dropped)


def _hold(why):
    _write(HOLD, {"pid": os.getpid(), "why": why})


def _let_go():
    try:
        os.unlink(HOLD)
    except OSError:
        pass


def _turn():
    """Does all the upkeep that waits. A second turn started while one runs ends at once, because the
    running one looks at the list again after it has let go of the lock."""
    while True:
        with open(LOCK, "a+") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError:
                return
            # Only a turn that died, with the Mac or by itself, leaves a job named as running:
            # that job was cut short — its installer may or may not still be running apart
            # from us, but this turn will not learn how it ended — so it is ended here as
            # cut short, and stands so on `factory upkeep` and the Settings page until the
            # next asking, instead of vanishing with no ending shown.
            def restart(state):
                job = state["running"]
                if job:
                    state["ended"][job] = {
                        "at": time.strftime("%Y-%m-%d %H:%M"),
                        "worked": False,
                        "last_lines": ["the turn doing it ended before the installer finished, so it was cut short"],
                    }
                state["running"] = ""

            _state(restart)
            try:
                _do_what_waits()
            finally:
                _let_go()
        if not _state()["waiting"]:
            return


class Install(NamedTuple):
    """An installer that is ready to run, the release it installs, or None for an apply, which installs
    the one that is here, and the folder to remove when it is no longer needed."""

    installer: str
    newest: Optional[release.Release] = None
    scratch: str = ""


def _install_for(newest):
    """What installs this release. One that is an archive or on GitHub is unpacked for it."""
    tree, unpacked_folder = release.fetched(newest)
    return Install(os.path.join(tree, "scripts", "install.sh"), newest, unpacked_folder)


def _look_up(job, installs, afresh=False):
    """Keeps in `installs` what a waiting job would install now, and returns why the newest release
    cannot be read, or "".

    A newer release takes the place of the one that waited, and `afresh` fetches even the same one
    again. While the newest cannot be read, as when the network is not up at login, the job drops the
    install it had, if any, and waits on: a job that kept it would look ready once no Run is going.
    With nothing to install, or a release that cannot be fetched, the job ends here.
    """
    if job == "apply":
        installs[job] = Install(os.path.join(FACTORY_ROOT, "release", "scripts", "install.sh"))
        return ""
    try:
        newest, why_none = release.newest()
    except SystemExit as refused:
        if job in installs:
            _clear(installs.pop(job))
        return (str(refused.code).strip().splitlines() or ["it gave no reason"])[0]
    if job in installs:
        if installs[job].newest == newest and not afresh:
            return ""
        _clear(installs.pop(job))
    if newest is None:
        _ends(job, True, why_none)
        return ""
    try:
        installs[job] = _install_for(newest)
    except SystemExit as refused:
        _ends(job, False, str(refused.code))
    return ""


def _clear(install):
    if install.scratch:
        shutil.rmtree(install.scratch, ignore_errors=True)


def _why_alone(install):
    """Why an install needs the Mac to itself, or "". An installer that cannot say is given the Mac."""
    try:
        answer = run_bounded(["/bin/sh", install.installer, "--beside-runs"], default_timeout=60)
    except OSError:
        answer = None
    if answer is None or answer.returncode != 0:
        return "its installer does not say that it can go in beside them"
    return answer.stdout.strip()


def _do_what_waits():
    installs = {}
    try:
        while True:
            waiting = _state()["waiting"]
            for dropped in installs.keys() - set(waiting):
                _clear(installs.pop(dropped))
            if not waiting:
                return
            unread = {job: _look_up(job, installs) for job in waiting}
            if _state()["waiting"] != waiting:
                continue
            why = {job: _why_alone(installs[job]) if job in installs else f"{NOT_READ}: {unread[job]}" for job in waiting}
            going = runs_module.going() if any(why.values()) else []
            in_the_way = None if going is None else len(going)
            known = {
                job: {"runs": in_the_way if why[job] else 0, "why": why[job]} if job in installs
                else {"runs": None, "why": why[job]}
                for job in waiting
            }
            _state(lambda state, known=known: state.update(waits_for=known))
            ready = next((job for job in waiting if job in installs and known[job]["runs"] == 0), None)
            if ready is None:
                if going and any(job in installs and why[job] for job in waiting) and _end_by_themselves(going):
                    _hold(f"upkeep waits for the builds going now to end: {', '.join(waiting)}")
                    _rest(LOOK_EVERY, waiting)
                else:
                    # A question of the person's, a dead Run, an Archon that does not answer, or a release that
                    # cannot be read yet is in the way. None is a reason to keep builds from starting.
                    _let_go()
                    _rest(LOOK_EVERY_WHILE_PAUSED if going else LOOK_EVERY, waiting)
                continue
            # Fetched afresh before starts are held, so that the hold covers the installer only, and a
            # cleaner of $TMPDIR cannot have taken files from the tree while it waited. A release that is
            # newer than the one judged above goes round again. After the hold the release is not looked up
            # again: _may_begin reads the waiting list again, to see whether the job was cancelled.
            if ready == "update":
                judged = installs[ready].newest
                unreadable = _look_up(ready, installs, afresh=True)
                if unreadable or ready not in installs or installs[ready].newest != judged:
                    # The next round begins at once. It judges a newer release, or says why none can be
                    # read and rests. Only an unreadable one lets starts go: a newer one is there to install.
                    if unreadable:
                        _let_go()
                    continue
            _hold(f"upkeep is running: {ready}")
            if _may_begin(ready, alone=bool(why[ready])):
                _run(ready, installs[ready])
                _let_go()
                _clear(installs.pop(ready))
    finally:
        for install in installs.values():
            _clear(install)


def _end_by_themselves(going):
    """Whether every Run in the way is building, so that waiting is all it takes."""
    return all(run.status != "paused" for run in going) and not runs_module.dead(going, ASK_SECONDS)


def _rest(seconds, waiting):
    """Waits for the next look, and no longer once another job is asked for or one is dropped."""
    end = time.monotonic() + seconds
    while time.monotonic() < end and _state()["waiting"] == waiting:
        time.sleep(min(1, seconds))


def _may_begin(job, alone):
    """Whether a job may begin, once Archon has answered the start that a look chose before the hold.
    A start accepted meanwhile is a Run now, so one that needs the Mac to itself looks again."""
    with start_requests.locked():
        # A look that takes this lock from now on reads the hold first, so the lock need not be kept.
        pass
    return (not alone or runs_module.going() == []) and job in _state()["waiting"]


def _run(job, install):
    def begins(state):
        state["running"] = job
        state["waiting"] = [each for each in state["waiting"] if each != job]

    _state(begins)
    _ends(job, *_installed(install))


def _installed(install):
    """Runs an installer to its end: whether it worked, and what it said."""
    newest = install.newest
    environment = {"FACTORY_VERSION": newest.version, "FACTORY_SOURCE": newest.source} if newest else {}
    try:
        done = subprocess.run(
            ["/bin/sh", install.installer], cwd=os.path.expanduser("~"), env={**os.environ, **environment},
            stdin=subprocess.DEVNULL, capture_output=True, text=True,
        )
    except OSError as error:
        return False, str(error)
    said = (done.stdout + done.stderr).strip()
    if done.returncode != 0 or newest is None:
        return done.returncode == 0, said
    updated = (
        f"factory: updated from {newest.before} to {newest.version} from {newest.source}. "
        "Managers whose files changed restart themselves once they are quiet."
    )
    return True, "\n".join(line for line in (said, updated, release.missing_model_roles()) if line)


def _ends(job, worked, said):
    print(f"{time.strftime('%F %T')} {job}: {'done' if worked else 'failed'}\n{said}", flush=True)
    ended = {"at": time.strftime("%Y-%m-%d %H:%M"), "worked": worked, "last_lines": said.splitlines()[-12:]}

    def ends(state):
        if state["running"] == job:
            state["running"] = ""
        else:
            # It ended before it began, because there was nothing it could install.
            state["waiting"] = [each for each in state["waiting"] if each != job]
        state["ended"][job] = ended

    _state(ends)
    if not worked:
        news.happened(news.STUCK, "factory", f"The Factory's upkeep '{job}' failed: {said.splitlines()[-1] if said else 'it said nothing'}")


def _is_kept_waiting(waits):
    return bool(waits["why"]) and waits["runs"] != 0


def _followed(job, to_its_end=False):
    """The state once the turn has begun this job or knows what it waits for, or once it has ended."""
    looks = 0
    while True:
        state = _state()
        if job in state["waiting"]:
            if _is_kept_waiting(state["waits_for"][job]) or (state["running"] and not to_its_end):
                return state
        elif state["running"] != job or not to_its_end:
            return state
        looks += 1
        if looks % 100 == 0:
            go_on()
        time.sleep(0.2)


def _waits(waits):
    """What a job waits for, as the end of a sentence."""
    if not _is_kept_waiting(waits):
        return "takes its turn"
    if waits["why"].startswith(NOT_READ):
        return f"waits, because {waits['why']}"
    if waits["runs"] is None:
        return f"waits until no Run is going or paused, because {waits['why']}; how many there are is not known now"
    return f"waits until {waits['runs']} Run{' has' if waits['runs'] == 1 else 's have'} ended, going and paused ones, because {waits['why']}"


def update(argv):
    """`factory update`: brings this Mac to the newest release, or refreshes its extensions with
    `--extensions`."""
    rest = [word for word in argv if word != "--now"]
    if rest == ["--extensions"]:
        release.update_extensions()
        return
    if rest:
        sys.exit(f"factory: update takes no arguments, or --extensions alone\n{UPDATE_USAGE}")
    if "--now" in argv:
        _now()
        return
    newest, why_none = release.newest()
    if newest is None:
        print(why_none)
        return
    print(f"factory: release {newest.version} is there, and this Mac runs {newest.before}", flush=True)
    ask_for("update")
    state = _followed("update", to_its_end=True)
    if "update" in state["waiting"]:
        print(f"factory: release {newest.version} {_waits(state['waits_for']['update'])}. See: factory upkeep")
        return
    end = state["ended"].get("update")
    if end is None:
        sys.exit(f"factory: release {newest.version} did not go in: its turn was dropped or cut short. See: factory upkeep")
    print("\n".join(end["last_lines"]), flush=True)
    if not end["worked"]:
        sys.exit(f"factory: release {newest.version} did not go in; once the cause is gone, run factory update again")


def _now():
    """Installs the newest release at once, as a turn begun by an earlier version asks: it has
    waited by that version's rules, holds the starts back, and waits on this call, so asking for
    a turn in its place would wait on itself for ever. A later version takes this away, once no Mac
    updates from a version whose turn calls it."""
    newest, why_none = release.newest()
    if newest is None:
        print(why_none, flush=True)
        return
    install = _install_for(newest)
    try:
        worked, said = _installed(install)
    finally:
        _clear(install)
    if said:
        print(said, flush=True)
    if not worked:
        sys.exit(f"factory: installing {newest.version} failed, so this Mac still runs its earlier release")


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
        state = _followed(argv[0])
        if argv[0] in state["waiting"]:
            print(f"{argv[0]} {_waits(state['waits_for'][argv[0]])}; see: factory upkeep")
        elif state["running"] == argv[0]:
            print(f"{argv[0]} goes in now, and no Run starts until it is done; see: factory upkeep")
        else:
            _tell_ends(state)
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
    for job in state["waiting"]:
        print(f"waiting: {job} {_waits(state['waits_for'][job])}")
    _tell_ends(state)
    if not (paused() or state["running"] or state["waiting"] or state["ended"]):
        print("no upkeep waits")


def _tell_ends(state):
    for job, end in state["ended"].items():
        print(f"{end['at']}  {job} {'done' if end['worked'] else 'failed'}")
        if not end["worked"]:
            print("\n".join(f"    {line}" for line in end["last_lines"]))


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
