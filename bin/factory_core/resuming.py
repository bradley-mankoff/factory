"""Resumes a failed Run once its process has ended, or tells why it could not.

    python3 -m factory_core.resuming <run id> <archon> <pane> <epic id> <notice line> <main checkout>

bin/finish starts this detached, in a session of its own as bin/run-slots starts Archon, because
Archon refuses to resume a Run that is still running -- its owner answers on this host, and a
second executor would start beside it -- and bin/finish runs inside the Run it would resume. This
program asks Archon, through factory_core/reads.py's run_bounded, what the Run's state is until
it is no longer running, or its owner is unreachable in `workflow status` (a killed Run Archon
still lists as running), and then asks once for the resume. An answer that never arrived is
missing, never an ending: only a state Archon actually named ends the wait.

The one resume is asked for once, and its three answers stay apart: accepted, refused, and not
known, where Archon never answered within the limit (FACTORY_FINISH_RESUME_SECONDS names its
limit, three minutes by default; FACTORY_FINISH_RESUME_WAIT_SECONDS names the wait, an hour by
default). If Archon refuses the resume of the ended Run, never answers it, or the
wait runs out while Archon still calls the Run running, today's Notice for the failure is told
to the pane that started the Run -- this is a fixed program bin/finish started, so it tells with
`--allow-in-run` -- saying so where the answer is missing, and the Epic's next piece is handed to
Archon with `factory build <epic> --next` from the project's main checkout, the folder
bin/finish names as the last argument because the Run's own worktree, this program's folder,
may be gone by then. No `--ignore-run` is passed: after a resume was asked for, a Run that did
begin again must be seen, so nothing starts beside it, and one that has ended needs no ignoring
-- and where the wait ran out on a Run Archon still calls running, the same look sees it going
and starts nothing, for an Epic never has two builds going. Between the Run's ending and a
successful resume a few seconds pass in which the Epic looks idle: nothing here stops a by-hand
`factory build` in that gap from starting another piece beside the resumed build, and `--stop`
does not take a resume already asked for back.
"""
import json
import os
import sys
import time
from contextlib import suppress

from factory_core.place import BIN
from factory_core.reads import run_bounded
from factory_core.runs import _owners, tell_pane

GET_SECONDS = 30.0
RESUME_SECONDS = 180.0
NEXT_SECONDS = 600.0
POLL_SECONDS = 2.0
DEFAULT_WAIT_SECONDS = 3600.0


def _status(archon, run):
    """The state Archon names for a Run, or "" where Archon could not answer for it."""
    try:
        done = run_bounded([archon, "workflow", "get", run, "--json"], default_timeout=GET_SECONDS)
    except OSError:
        return ""
    if done is None or done.returncode != 0:
        return ""
    try:
        row = json.loads(done.stdout)
    except ValueError:
        return ""
    return str(row.get("status") or "") if isinstance(row, dict) and row.get("ok") is not False else ""


def _ended(archon, run):
    """Whether a Run is ended for resuming: Archon no longer calls it running, or calls its owner
    unreachable, which `workflow get` does not name -- only `workflow status` does."""
    status = _status(archon, run)
    if not status:
        return False
    if status != "running":
        return True
    return (_owners(archon, GET_SECONDS) or {}).get(run) == "unreachable"


def _resume_seconds():
    """How long a resume may take Archon to answer, or FACTORY_FINISH_RESUME_SECONDS where a test
    names a shorter one, as FACTORY_FINISH_RESUME_WAIT_SECONDS names the wait."""
    try:
        return float(os.environ.get("FACTORY_FINISH_RESUME_SECONDS") or RESUME_SECONDS)
    except ValueError:
        return RESUME_SECONDS


def _resumed(archon, run):
    """Asks once for a resume, with the sentence to tell where it is not known to have begun:
    (True, "") where Archon accepted it, (False, "") where it refused it, and (None, sentence)
    where the answer is not known. The three stay apart: an answer that never arrived is
    missing, never a refusal, and Archon that could not be run at all is missing in another
    way -- no time passed, and the resume certainly did not begin."""
    limit = _resume_seconds()
    try:
        done = run_bounded([archon, "workflow", "resume", run, "--detach"], default_timeout=limit)
    except OSError as failure:
        return None, f"Archon could not be run for its resume ({failure}), so the resume did not begin"
    if done is None:
        return None, f"Archon did not answer within {limit:g} seconds for its resume, so whether the resume began is not known"
    return done.returncode == 0, ""


def _told(pane, epic, notice, folder):
    """Tells today's Notice for the failure, then goes on with the Epic's next piece.

    The next piece is asked for with no `--ignore-run`, running from the project's main
    checkout: a Run a resume may have begun again must be seen going, so nothing starts beside
    it, and a Run that has ended needs no ignoring."""
    if pane:
        with suppress(Exception):
            tell_pane(pane, notice, "--allow-in-run")
    if epic:
        with suppress(OSError):
            run_bounded([os.path.join(BIN, "factory"), "build", epic, "--next"], cwd=folder, default_timeout=NEXT_SECONDS)


def main(argv):
    """`python3 -m factory_core.resuming <run id> <archon> <pane> <epic id> <notice line> <main checkout>`: see the top."""
    if len(argv) != 6:
        print("usage: python3 -m factory_core.resuming <run id> <archon> <pane> <epic id> <notice line> <main checkout>", file=sys.stderr)
        return 2
    run, archon, pane, epic, notice, folder = argv
    try:
        wait = float(os.environ.get("FACTORY_FINISH_RESUME_WAIT_SECONDS") or DEFAULT_WAIT_SECONDS)
    except ValueError:
        wait = DEFAULT_WAIT_SECONDS
    told = notice
    try:
        deadline = time.monotonic() + wait
        while time.monotonic() < deadline:
            if _ended(archon, run):
                asked, missing = _resumed(archon, run)
                if asked is True:
                    return 0
                if asked is None:
                    told = f"{notice} {missing}"
                break
            time.sleep(POLL_SECONDS)
    except Exception:
        pass
    _told(pane, epic, told, folder)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
