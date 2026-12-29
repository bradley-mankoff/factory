"""Which herdr spaces nobody uses.

    factory spaces           each space as CLOSE or KEEP, with the reason
    factory spaces --close   closes the CLOSE ones, and prints how to bring each Manager back

A space is CLOSE only when every pane in it was a Manager's and no Manager in it has anything left:
each one is idle or gone, its project has no open Ask and no answer waiting to be acted on, no Run
of the project is going, and an Epic Manager's or Epic Owner's Epic is closed. A pane whose Manager
now runs in another space holds nothing, whatever its project waits for. The space on screen, the
GM's, and any space holding a pane that was never a Manager's are KEEP, and so is one where a read
failed: a check that cannot see never closes. Closing a space ends its Managers' pi sessions, which
stay on disk and resume.
"""
import os
import subprocess
import sys

from factory_core import managers, runs as runs_module
from factory_core.asks import ANSWERED, LABEL, labelled_beads
from factory_core.epics import bead_record
from factory_core.place import verb_usage
from factory_core.projects import main_checkout
from factory_core.reads import find_herdr


def _heading(space):
    space_id = str(space.get("workspace_id") or "")
    label = str(space.get("label") or space_id or "unnamed space")
    return f"{label} ({space_id})" if space_id else label


def _is_plugin(pane):
    """The sidebar and other panes herdr's own plugins draw hold no one's work."""
    return any(str(name).startswith("herdr-sidebar") for name in pane.get("tokens") or {}) or pane.get("label") == "Sidebar"


def _what_waits(repo, project, going, asked):
    """Why a project keeps its Managers' space, or "" when nothing there waits. Read once a project."""
    if repo not in asked:
        if not os.path.isdir(repo):
            asked[repo] = f"could not read {project}'s project folder"
        else:
            opened, answered = labelled_beads(repo, LABEL), labelled_beads(repo, ANSWERED)
            asked[repo] = (
                f"could not read {project}'s Asks" if opened is None or answered is None
                else f"{project} has an open Ask" if opened
                else f"{project} has an answered Ask not yet acted on" if answered
                else f"{project} has a Run going" if any(run.project == project for run in going)
                else ""
            )
    return asked[repo]


def _verdict(space, panes, known, going, asked):
    """(CLOSE or KEEP, the reason, the Managers to say how to bring back)."""
    if space.get("focused") is not False:
        return "KEEP", "this is the focused space", []
    back, elsewhere = [], []
    for pane in panes:
        if _is_plugin(pane):
            continue
        manager = known.get(pane.get("pane_id"))
        if manager is None:
            return "KEEP", f"pane {pane.get('label') or pane.get('pane_id')} is not a Factory Manager's", []
        if manager.role == "gm":
            return "KEEP", "the gm pane is in this space", []
        now = managers.find(manager.label)
        if not manager.running and pane.get("agent"):
            return "KEEP", f"{manager.label}'s pane now runs something else", []
        if not manager.running and now is not None:
            elsewhere.append(manager.label)
            continue
        if manager.running and manager.state not in ("idle", "starting"):
            return "KEEP", f"{manager.label} is {manager.state}", []
        repo = main_checkout(manager.folder) if os.path.isdir(manager.folder) else manager.folder
        waits = _what_waits(repo, manager.project, going, asked)
        if waits:
            return "KEEP", waits, []
        if manager.epic:
            bead = bead_record(repo, manager.epic)
            if bead is None:
                return "KEEP", f"could not read {manager.label}'s Epic", []
            if bead.get("status") != "closed":
                return "KEEP", f"Epic {manager.epic} is still open", []
        back.append(manager)
    if not back and not elsewhere:
        return "KEEP", "no Factory Manager pane is in this space", []
    said = [f"{label} runs in another space" for label in elsewhere]
    if back:
        said.append("its Managers are idle or gone, nothing waits on the person and no Run is going")
    return "CLOSE", "; ".join(said), back


def spaces(argv):
    """`factory spaces [--close]`: see the top of this module."""
    if argv not in ([], ["--close"]):
        sys.exit(verb_usage('spaces'))
    listed, panes = managers.herdr_list("workspaces", "workspace", "list"), managers.herdr_list("panes", "pane", "list")
    if listed is None or panes is None:
        sys.exit("factory: could not read herdr spaces, so nothing was listed or closed")
    going = runs_module.going()
    if going is None:
        sys.exit("factory: Archon could not be read, so no space was called unused")
    known, asked, failed = {}, {}, False
    for manager in managers.every():
        held = known.get(manager.pane)
        if manager.pane and (held is None or held.started_at < manager.started_at):
            known[manager.pane] = manager
    for space in listed:
        here = [pane for pane in panes if isinstance(pane, dict) and pane.get("workspace_id") == space.get("workspace_id")]
        verdict, reason, back = _verdict(space, here, known, going, asked)
        if verdict == "KEEP" or not argv:
            print(f"{verdict}  {_heading(space)}: {reason}")
            continue
        closed = subprocess.run([find_herdr(), "workspace", "close", str(space.get("workspace_id"))], capture_output=True, text=True)
        if closed.returncode != 0:
            failed = True
            print(f"KEEP  {_heading(space)}: herdr did not close it: {(closed.stderr or closed.stdout).strip()}")
            continue
        for manager in back:
            print(f"CLOSED  {_heading(space)}: bring {manager.label} back with: cd {manager.folder} && {managers.command_to_bring_back(manager)}")
        if not back:
            print(f"CLOSED  {_heading(space)}: {reason}")
    if failed:
        sys.exit(1)
