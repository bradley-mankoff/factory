"""Whether an Epic is ready to land, answered in seconds with no model call.

bin/epic-ready asks `ready_to_land` for an Epic Manager and `factory land` asks it in
its own process. It answers True, and says nothing, only when every child Bead of the
Epic is closed or carries the `after-landing` label, the label `factory land` already
leaves open on purpose for steps that follow the landing (fac-mre8.49), and -- where the
Epic names an Epic branch in its `epic-branch:` label -- that branch's local tip and
origin's tip name the same commit, fetched fresh from origin: an Epic Manager never
reports an Epic ready that origin does
not hold, nor one whose local copy stands behind what origin holds (fac-as77.75).
Otherwise it answers False and prints each blocking child on its own line
on stderr, by id, title and status, so the caller can name what to settle, or,
when origin could not be fetched, one plain sentence saying origin could not be
fetched, or, when the two tips differ, one plain sentence naming the branch and
both tips and saying to push or pull it until they match. A Beads read that
cannot answer fails too, naming the Epic: a check that cannot see does not pass
by guessing.

The Epic Manager runs this before its ready-to-land Notice and sends that Notice
only on a pass, and `factory land` runs the same check before it moves any branch,
so a landing never half happens when a child still blocks closing the Epic
(fac-as77.70.1). Deleting it would put the ready rule back into both callers.
"""
import json
import os
import subprocess
import sys

from factory_core.epics import AFTER_LANDING, epic_branch_of
from factory_core.place import BIN
from factory_core.reads import git_at, run_bd


def status_words(status):
    """One Bead status as a person reads it: underscores read as spaces, so `in_progress` is "in progress"."""
    return status.replace("_", " ")


def git_tip(repo, ref):
    """The commit a ref names in this repo, or nothing when git names none there."""
    status, tip = git_at(repo, "rev-parse", "--verify", "-q", ref)
    return tip if status == 0 else ""


def epic_branch_name(epic_bead):
    """The Epic's branch, or nothing when it has none."""
    return epic_branch_of(epic_bead) or "" if isinstance(epic_bead, dict) else ""


def fetch_epic_branch_from_origin(repo, branch):
    """Fetches the Epic branch from origin through bin/epic-branch-fetch.

    Returns whether the fetch stands: origin fetched fresh, origin holding no
    such branch, or no origin remote at all each stand, so the caller compares
    the two tips as they stand. Origin that could not be fetched does not stand,
    and no remote-tracking tip left behind by an earlier fetch may then be
    compared as if it were fresh. This is the one fetch this check,
    factory-epic-review's epic-target node and factory-resolver's
    resolver-target node share, so the three cannot disagree about it
    (fac-as77.75.2).
    """
    try:
        done = subprocess.run(
            [os.path.join(BIN, "epic-branch-fetch"), branch],
            cwd=repo,
            capture_output=True,
            text=True,
        )
    except OSError:
        return False
    return done.returncode == 0


def report_epic_branch_not_ready(repo, epic, branch):
    """Prints the one sentence and returns whether the Epic branch is not ready,
    because origin could not be fetched or because its local and origin tips
    differ, after a fetch from origin.

    An Epic naming no Epic branch has no two tips to compare and never differs
    here, exactly as it held no branch for this check before the comparison
    existed. A branch named but held by neither side, or by one side only,
    differs: printing the sentence is the failure, and the caller settles the
    push or pull by hand (fac-as77.75).
    """
    if not branch:
        return False
    if not fetch_epic_branch_from_origin(repo, branch):
        sys.stderr.write(
            f"epic-ready: origin could not be fetched, so whether {epic} is ready to land could not be checked\n"
        )
        return True
    local = git_tip(repo, f"refs/heads/{branch}")
    origin = git_tip(repo, f"refs/remotes/origin/{branch}")
    if local and local == origin:
        return False
    local_tip_words = local or "no commit git can name"
    origin_tip_words = origin or "no commit git can name"
    sys.stderr.write(
        f"epic-ready: the Epic branch {branch} stands at {local_tip_words} in this repo "
        f"and at {origin_tip_words} on origin, so push or pull {branch} until both name "
        f"the same commit before {epic} is reported ready to land\n"
    )
    return True


def could_not_read(epic, detail=""):
    """The one refusal for a Beads read that cannot answer whether the Epic is ready to land."""
    suffix = f" ({detail})" if detail else ""
    sys.stderr.write(
        f"epic-ready: {epic}'s Beads could not be read{suffix}, "
        "so whether it is ready to land could not be checked\n"
    )
    return False


def ready_to_land(repo, epic):
    """True when nothing under the Epic blocks its landing; otherwise False, with what blocks it said on stderr."""
    try:
        done = run_bd("-C", repo, "list", "--all", "--json", "--limit", "0")
    except OSError as failure:
        return could_not_read(epic, failure)
    if done.returncode != 0:
        sys.stderr.write(done.stderr)
        return could_not_read(epic)
    try:
        listed = json.loads(done.stdout)
    except json.JSONDecodeError:
        listed = None
    if not isinstance(listed, list):
        return could_not_read(epic)
    epic_bead = next(
        (bead for bead in listed if isinstance(bead, dict) and bead.get("id") == epic),
        None,
    )
    if epic_bead is None:
        sys.stderr.write(
            f"epic-ready: {epic} is not a Bead bd can show here, "
            "so whether it is ready to land could not be checked\n"
        )
        return False
    # A stale or unpushed Epic branch is caught first, in its one sentence, so an
    # Epic Manager never has to read a blocking-child list to learn the copy it
    # reports ready is not the copy origin holds (fac-as77.75).
    if report_epic_branch_not_ready(repo, epic, epic_branch_name(epic_bead)):
        return False
    blocking = []
    for bead in listed:
        if not isinstance(bead, dict) or bead.get("parent") != epic:
            continue
        if bead.get("status") == "closed":
            continue
        labels = bead.get("labels")
        if isinstance(labels, list) and AFTER_LANDING in labels:
            continue
        # A blocking child bd names no id for cannot be named by id, title and
        # status as this check promises: the read is treated as one that could
        # not answer, rather than guessed at with a placeholder.
        bead_id = bead.get("id")
        if not isinstance(bead_id, str) or not bead_id:
            return could_not_read(epic)
        blocking.append(bead)
    if blocking:
        sys.stderr.write(f"epic-ready: {epic} is not ready to land:\n")
        for bead in blocking:
            bead_id = bead["id"]
            title = bead.get("title") or ""
            status = status_words(str(bead.get("status") or "open"))
            sys.stderr.write(f"{bead_id} {title} ({status})\n" if title else f"{bead_id} ({status})\n")
        return False
    return True
