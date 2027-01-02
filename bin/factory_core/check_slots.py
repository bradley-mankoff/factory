"""The full-check slots of this Mac: one file each, locked (flock) by the check that holds it."""
import fcntl
import struct
import time
from pathlib import Path

from factory_core.place import FACTORY_ROOT

FOLDER = Path(FACTORY_ROOT) / "check-slots"


def lock_path(slot):
    """The lock file for one slot; slots are numbered from one."""
    return FOLDER / f"slot-{slot}.lock"


def lock_paths():
    return [path for path in FOLDER.glob("slot-*.lock") if path.stem[len("slot-"):].isdigit()]


def _locked(path):
    """Whether somebody holds the lock on a file, asked without taking it: trying the lock would make
    a check that starts at that moment find the slot held. On macOS F_GETLK sees flock locks too."""
    question = struct.pack("qqihh", 0, 0, 0, fcntl.F_WRLCK, 0)  # struct flock: start, len, pid, type, whence
    try:
        with open(path, "rb") as handle:
            answer = fcntl.fcntl(handle, fcntl.F_GETLK, question)
    except OSError:
        return False
    return struct.unpack("qqihh", answer)[3] != fcntl.F_UNLCK


def any_held():
    """Whether any full check holds a slot. One that waits does so only while others hold them all,
    but for the quarter second in which it takes a slot just freed, so none held is asked twice."""
    def held():
        return any(_locked(path) for path in lock_paths())

    if held():
        return True
    time.sleep(0.5)
    return held()
