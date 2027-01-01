"""The rules for starting a Run, before it asks for a place (bin/run-slots).

An Epic Manager starts Runs only for its own Epic: a Bead named at the end of the Run's message must
be that Epic or sit under it, at any depth, or nothing starts, because another Epic's Manager plans the rest.
A bd that cannot answer refuses too, rather than guess. A Run an Epic Manager starts
lands on its Epic's branch: `--base` is added to a fresh Run unless the caller chose where it starts
or lands.

A call for help, a dry run and the short Run that registers a repo start no build, so they go
straight to Archon and never wait.
"""
import os
import sys

from factory_core.epics import BeadRecordUnreadable, ancestor_records
from factory_core.runs import pane_and_bead

HELP = ("-h", "--help")
CHOOSES_ITS_BASE = (
    "--base", "--adopt", "--resume", "--branch", "-b", "--from", "--from-branch", "--no-worktree", "--folder",
    "--container", "--supersedes",
)


def goes_straight_through(arguments):
    """Whether this call builds nothing. After a bare `--` a word is the Run's message, never a flag."""
    arguments = arguments[:arguments.index("--")] if "--" in arguments else arguments
    return (
        any(word in HELP for word in arguments)
        or any(word == "--dry-run" or word.startswith("--dry-run=") for word in arguments)
        or arguments[:3] == ["workflow", "run", "factory-register"]
        or len(arguments) < 3
    )


def refuse_outside_epic(arguments, epic):
    """Ends the call when the Bead its message names is not this Epic's."""
    bead = next((pane_and_bead(word)[1] for word in arguments if " · " in word), "")
    if not bead:
        return
    try:
        if any(record.get("id") == epic for record in ancestor_records(os.getcwd(), bead)):
            return
    except BeadRecordUnreadable:
        sys.exit(f"archon: bd could not answer whether Bead {bead} is under Epic {epic}, so this Run is refused rather than guessed.")
    sys.exit(f"archon: Bead {bead} is outside Epic {epic}, so this Run is refused; its Epic Manager plans other work.")


def prepared(arguments):
    """The call as Archon gets it, or the end of it with the reason."""
    if arguments[:2] != ["workflow", "run"]:
        return arguments
    # FACTORY_EM_EPIC now; FACTORY_EO_EPIC in a start the queue held from before the rename,
    # whose request was written with the old name (fac-as77.189.9).
    epic = os.environ.get("FACTORY_EM_EPIC", "") or os.environ.get("FACTORY_EO_EPIC", "")
    branch = os.environ.get("FACTORY_PM_BRANCH", "")
    if epic:
        refuse_outside_epic(arguments, epic)
    chosen = any(word.split("=", 1)[0] in CHOOSES_ITS_BASE for word in arguments)
    return arguments if not branch or chosen else [*arguments[:3], "--base", branch, *arguments[3:]]
