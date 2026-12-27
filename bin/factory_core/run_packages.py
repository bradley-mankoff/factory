"""The pi packages Runs load, and refreshing them while Runs are going.

pi refreshes a package in place: it takes its node_modules away and puts it back, and a step of a
Run that starts in between loads half of it. So the packages live in numbered sets, and one link
names the set in use:

    run-packages/<number>/npm, git    a set, as pi lays out the two folders
    run-packages/in-use               the link
    run-packages/replaced.json        for each replaced set, the Runs that were going at that moment
    pi-agent/npm, pi-agent/git        lead through that link

A refresh works on a copy of the set in use and moves the link by a rename, so no moment has none.
A step that has begun keeps what it loaded, because pi loads a package by its real path, and the
next step loads the new set. scripts/install.sh makes this layout and writes to the set in use.
"""
import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile

from factory_core import runs
from factory_core.place import FACTORY_ROOT

RUNS_FOLDER = os.path.join(FACTORY_ROOT, "pi-agent")
SETS = os.path.join(FACTORY_ROOT, "run-packages")
IN_USE = os.path.join(SETS, "in-use")
REPLACED = os.path.join(SETS, "replaced.json")


def refresh(update):
    """Puts a refreshed copy of the set in use in its place. `update` is given a pi folder that leads
    to the copy, and ends the command when it fails; the set in use then stays as it is."""
    if not os.path.islink(IN_USE):
        sys.exit(f"update: no set of the Runs' packages at {IN_USE}; run scripts/install.sh")
    # One at a time. scripts/install.sh takes the same lock while it writes to the set in use, because
    # what it adds after the copy is made would be lost.
    with open(os.path.join(SETS, "lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        new = str(max(map(int, _sets())) + 1)
        folder = os.path.join(SETS, new)
        try:
            # -c shares the disk blocks of the files, so a copy takes seconds and almost no space.
            if subprocess.run(["/bin/cp", "-cRp", os.path.realpath(IN_USE), folder]).returncode != 0:
                sys.exit("update: the Runs' packages could not be copied, so they stay as they are")
            with tempfile.TemporaryDirectory(prefix="factory-extensions-") as pi_folder:
                for kind in ("npm", "git"):
                    os.symlink(os.path.join(folder, kind), os.path.join(pi_folder, kind))
                shutil.copy(os.path.join(RUNS_FOLDER, "settings.json"), pi_folder)
                update(pi_folder)
            _use(new)
        except BaseException:
            if os.readlink(IN_USE) != new:
                shutil.rmtree(folder, ignore_errors=True)
            raise
        _delete_unused(new)


def _sets():
    return [name for name in os.listdir(SETS) if name.isdigit()]


def _use(name):
    link = IN_USE + ".new"
    if os.path.lexists(link):
        os.unlink(link)
    os.symlink(name, link)
    os.replace(link, IN_USE)


def _delete_unused(in_use):
    """Deletes each replaced set that no Run still going can have loaded.

    Archon is asked after the link moved, so a Run that began just before is in the answer. A set
    replaced while Archon could not say gets the Runs of the next answer, which are at least those
    of the earlier moment that still go.
    """
    going = runs.going()
    if going is None:
        return
    going = {run.id for run in going}
    try:
        with open(REPLACED, encoding="utf8") as handle:
            replaced = json.load(handle)
    except (OSError, ValueError):
        replaced = {}
    kept = {}
    for name in _sets():
        if name == in_use:
            continue
        loaded_by = replaced.get(name)
        if loaded_by is None:
            kept[name] = sorted(going)
        elif going.intersection(loaded_by):
            kept[name] = loaded_by
        else:
            shutil.rmtree(os.path.join(SETS, name), ignore_errors=True)
    with open(REPLACED + ".new", "w", encoding="utf8") as handle:
        json.dump(kept, handle, indent=1)
    os.replace(REPLACED + ".new", REPLACED)
