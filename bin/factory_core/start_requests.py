"""The starts that wait: one written request for each, and the lock every change of them is made under.

A request is one JSON file in ~/.local/share/factory/run-requests, and nothing runs for it. It holds
what `bin/run-slots` needs to make the start later (`arguments`, `folder`, `environment`), who asked
and when (`pane`, `asked_at`), what the screens name it by (`bead`, `workflow`, `description`), and
the levels Beads last gave for it, in the fields `factory_core/build_order.py` reads. `message` is
the words after its Workflow's name, which the Runs page shows for a start that names no Bead; a
resume gets the message and Workflow of its Run once Archon has named them. `resumes` and
`supersedes` name the Run a start continues or replaces, and are empty for any other. `follows` is
the branch a factory-resolver start is told the landing branch follows, and empty for any other. A
look that is handing a request to Archon writes `starting_at`, when it began; a request still carrying that mark
when a look begins was cut off.

Whoever writes, starts or removes a request holds `locked()` meanwhile. Reading needs no lock,
because each file is replaced whole.
"""
import fcntl
import json
import os
import time
from contextlib import contextmanager, suppress

from factory_core import build_order
from factory_core.place import FACTORY_ROOT

FOLDER = os.path.join(FACTORY_ROOT, "run-requests")


@contextmanager
def locked():
    """The one lock over the requests, held from the choice of a start until Archon has answered it."""
    os.makedirs(FOLDER, exist_ok=True)
    # Python closes this file in every program it starts, so no Run ever holds this lock.
    with open(os.path.join(FOLDER, "lock"), "a+", encoding="utf8") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def path_of(request, ending="json"):
    """A file of a request's own: the request itself, or its `log`, what Archon said to it."""
    return os.path.join(FOLDER, f"{request['id']}.{ending}")


def write(request):
    """Writes a request, a new one under an id of its own."""
    request.setdefault("id", f"{time.time_ns()}-{os.getpid()}")
    new = path_of(request, "new")
    with open(new, "w", encoding="utf8") as handle:
        json.dump(request, handle)
    os.replace(new, path_of(request))


def remove(request, keep_log=False):
    """Takes a request off the list, and its log with it, unless the log says why Archon refused it."""
    os.unlink(path_of(request))
    if not keep_log:
        # Only a request that was handed to Archon has one.
        with suppress(FileNotFoundError):
            os.unlink(path_of(request, "log"))


def waiting():
    """Every request, in the build order."""
    try:
        names = os.listdir(FOLDER)
    except OSError:
        return []
    found = []
    for name in names:
        if name.endswith(".json"):
            try:
                with open(os.path.join(FOLDER, name), encoding="utf8") as handle:
                    found.append(json.load(handle))
            except (OSError, ValueError):
                # It was started or taken back since the folder was listed.
                continue
    return sorted(found, key=build_order.queue_key)
