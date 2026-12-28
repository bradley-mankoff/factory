"""The pi packages Runs load, and changing them while Runs are going.

pi changes a package in place: it takes its node_modules away and puts it back, and a step of a
Run that starts in between loads half of it. So the packages live in numbered sets, and one link
names the set in use:

    run-packages/<number>/npm, git    a set, as pi lays out the two folders
    run-packages/in-use               the link
    run-packages/next                 a pi folder with a copy of the set in use, being changed
    run-packages/replaced.json        for each replaced set, the Runs that were going at that moment
    pi-agent/npm, pi-agent/git        lead through that link

A refresh and an install both work on the copy, which becomes a set of its own, and move the link by a
rename, so no moment has none. A copy left as it was becomes no set. A step that has begun keeps what
it loaded, because pi loads a package by its real path, and the next step loads the new set.

scripts/install.sh makes this layout, holds the lock in the shell, and calls between its own steps:

    python3 -m factory_core.run_packages next      makes the copy and prints its folder
    python3 -m factory_core.run_packages use       puts it in place, with the settings.json it holds
"""
import fcntl
import filecmp
import json
import os
import shutil
import subprocess
import sys

from factory_core import runs
from factory_core.place import FACTORY_ROOT

RUNS_FOLDER = os.path.join(FACTORY_ROOT, "pi-agent")
SETS = os.path.join(FACTORY_ROOT, "run-packages")
IN_USE = os.path.join(SETS, "in-use")
NEXT = os.path.join(SETS, "next")
REPLACED = os.path.join(SETS, "replaced.json")
KINDS = ("git", "npm")


def refresh(update):
    """Puts a refreshed copy of the set in use in its place. `update` is given a pi folder that holds
    the copy, and ends the command when it fails; the set in use then stays as it is."""
    if not os.path.islink(IN_USE):
        sys.exit(f"update: no set of the Runs' packages at {IN_USE}; run scripts/install.sh")
    # One at a time. scripts/install.sh takes the same lock until its own copy is in place, because
    # what one of two copies adds would be lost.
    with open(os.path.join(SETS, "lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            _make_next()
            update(NEXT)
            _use_next()
        finally:
            shutil.rmtree(NEXT, ignore_errors=True)


def _make_next():
    # One that was cut short may have left its copy.
    shutil.rmtree(NEXT, ignore_errors=True)
    os.mkdir(NEXT)
    settings = os.path.join(RUNS_FOLDER, "settings.json")
    if os.path.exists(settings):
        shutil.copy(settings, NEXT)
    # -c shares the disk blocks of the files, so a copy takes seconds and almost no space.
    if subprocess.run(["/bin/cp", "-cRp", *(os.path.join(IN_USE, kind) for kind in KINDS), NEXT]).returncode != 0:
        sys.exit("the Runs' packages could not be copied, so they stay as they are")


def _use_next(with_settings=False):
    changed = any(not _same(os.path.join(IN_USE, kind), os.path.join(NEXT, kind)) for kind in KINDS)
    if changed:
        previous = os.path.basename(os.readlink(IN_USE))
        new = str(max(map(int, _sets())) + 1)
        folder = os.path.join(SETS, new)
        os.mkdir(folder)
        for kind in KINDS:
            os.rename(os.path.join(NEXT, kind), os.path.join(folder, kind))
        _point_at(new)
    if with_settings:
        # Right behind the link, because the list in it names the packages of this set.
        os.replace(os.path.join(NEXT, "settings.json"), os.path.join(RUNS_FOLDER, "settings.json"))
    shutil.rmtree(NEXT, ignore_errors=True)
    if changed:
        _delete_unused(new, previous)


def _same(one, other):
    """Whether two folders hold the same. Files of one size and time are not read, and the copy keeps
    both, so only what pi wrote anew is."""
    names = sorted(os.listdir(one))
    if names != sorted(os.listdir(other)):
        return False
    for name in names:
        first, second = os.path.join(one, name), os.path.join(other, name)
        if os.path.islink(first) or os.path.islink(second):
            if not (os.path.islink(first) and os.path.islink(second) and os.readlink(first) == os.readlink(second)):
                return False
        elif os.path.isdir(first) and os.path.isdir(second):
            if not _same(first, second):
                return False
        elif not (os.path.isfile(first) and os.path.isfile(second) and filecmp.cmp(first, second)):
            return False
    return True


def _sets():
    return [name for name in os.listdir(SETS) if name.isdigit()]


def _point_at(name):
    link = IN_USE + ".new"
    if os.path.lexists(link):
        os.unlink(link)
    os.symlink(name, link)
    os.replace(link, IN_USE)


def _delete_unused(in_use, previous):
    """Deletes each replaced set that no Run still going can have loaded.

    Archon is asked after the link moved, so a Run that began just before is in the answer. A set
    without an entry gets the Runs of the next answer, which are at least those of the moment it was
    replaced that still go. `previous`, the set replaced now, loses an older entry first: a failed
    install that was rolled back or killed wrote it, and Runs that started since are not in it.
    """
    try:
        with open(REPLACED, encoding="utf8") as handle:
            replaced = json.load(handle)
    except (OSError, ValueError):
        replaced = {}
    replaced.pop(previous, None)
    going = runs.going()
    if going is not None:
        going = {run.id for run in going}
        for name in _sets():
            if name == in_use:
                continue
            if name not in replaced:
                replaced[name] = sorted(going)
            elif not going.intersection(replaced[name]):
                shutil.rmtree(os.path.join(SETS, name), ignore_errors=True)
                del replaced[name]
    with open(REPLACED + ".new", "w", encoding="utf8") as handle:
        json.dump(replaced, handle, indent=1)
    os.replace(REPLACED + ".new", REPLACED)


if __name__ == "__main__":
    if sys.argv[1:] == ["next"]:
        _make_next()
        print(NEXT)
    elif sys.argv[1:] == ["use"]:
        _use_next(with_settings=True)
    else:
        sys.exit("usage: python3 -m factory_core.run_packages next|use")
