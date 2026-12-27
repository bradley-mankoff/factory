"""The Runs on this Mac: which are going, whose each one is, and what step it is on.

This is the Factory's one reader of Archon's Runs. The live page, the project limit, the
watchdog, `factory update` and the installer all ask here, and so does any program in
another language, through `factory runs --json` (the menu bar app that shows Runs is one).
Two of them reading Archon for themselves is how two screens came to disagree.

`going()` asks Archon once per status for the whole Mac, never once per project, and names
each Run's project from the Run itself: in a folder Archon has not registered it lists every
project's Runs, so the folder asked from decides nothing. A project goes by its name in the
projects file, which the Run's own folder leads to, because the repo Archon names may be called
something else. A Run whose project is on no list of this Mac's keeps the name Archon records for it.

A read Archon could not answer is None and never an empty list, so nothing takes "Archon is
down" for "nothing is building".

    factory runs          one line a Run: its state, Workflow, step, Bead and who started it,
                          then the starts waiting for a slot, and why none may take one now
    factory runs --json   {"runs": [...], "waiting": [...], "held_back": "<why>" or ""}
"""
import json
import os
import shutil
import sys
import tempfile
import time
from dataclasses import asdict, dataclass, field

from factory_core import managers
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.projects import listed_repos, main_checkout, project_name
from factory_core.reads import archon_json, run_bounded, text_or_none

# A Run in one of these states has a project in motion. A paused Run waits on a person or on
# a resume: it holds its project's place, and a new release would change the programs it will
# finish on, though it uses no processor and holds no slot.
GOING = ("running", "paused", "pending")
# Well above what a Mac can hold going at once, so none is crowded out of the answer.
GOING_LIMIT = 200
RECENT_LIMIT = 100


@dataclass
class Run:
    """One Run, as every reader of Runs needs it. A fact Archon did not give is empty."""

    id: str
    status: str
    workflow: str = ""
    project: str = ""
    pane: str = ""
    bead: str = ""
    asked: str = ""
    steps: list = field(default_factory=list)
    step: str = ""
    started_at: str = ""
    ended_at: str = ""
    last_activity_at: str = ""
    folder: str = ""
    transcript: str = ""


def find_archon():
    """The Archon to ask, or None when this Mac has none.

    The wrapper install keeps in ~/.local/bin answers with the Profile's Archon home, so a
    copy on PATH is asked first and that wrapper second.
    """
    found = shutil.which("archon")
    if found:
        return found
    local = os.path.join(os.path.expanduser("~"), ".local", "bin", "archon")
    return local if os.path.isfile(local) and os.access(local, os.X_OK) else None


def _folder_to_ask_from():
    """A git repo to run Archon in, which it needs even to list every project's Runs, and
    whether it was made for this one question."""
    for folder in [os.getcwd(), *listed_repos()]:
        if os.path.exists(os.path.join(folder, ".git")):
            return folder, False
    made = tempfile.mkdtemp(prefix="factory-runs-")
    created = run_bounded(["git", "init", "-q", made])
    if created is None or created.returncode != 0:
        shutil.rmtree(made, ignore_errors=True)
        return None, False
    return made, True


def _rows(*arguments, limits=None):
    """The rows `archon workflow runs --all --json` prints, or None when it does not answer."""
    archon = find_archon()
    if archon is None:
        return None
    folder, made = _folder_to_ask_from()
    if folder is None:
        return None
    try:
        answer = run_bounded([archon, "workflow", "runs", "--all", "--json", *arguments], cwd=folder, limits=limits)
    except OSError:
        return None
    finally:
        if made:
            shutil.rmtree(folder, ignore_errors=True)
    if answer is None or answer.returncode != 0:
        return None
    try:
        rows = json.loads(answer.stdout)["runs"]
    except (ValueError, KeyError, TypeError):
        return None
    return [row for row in rows if isinstance(row, dict) and row.get("id")] if isinstance(rows, list) else None


def pane_and_bead(message):
    """The pane and Bead a Run's message names, "<pane> · <bead id>".

    A Run started by hand has a sentence instead, and a research Run has its question where
    the Bead would stand, so each is empty where the message does not hold it.
    """
    if " · " not in message:
        return "", ""
    pane, last = message.split(" · ", 1)[0].strip(), message.rsplit(" · ", 1)[1].strip()
    is_bead = "-" in last and all(letter.isalnum() or letter in ".-" for letter in last)
    return pane, last if is_bead else ""


def what_was_asked(message):
    """A message without the pane that heads it: a research Run's question, say. No pane's name holds a space."""
    head, separator, rest = message.partition(" · ")
    return (rest if separator and " " not in head.strip() else message).strip()


def _projects_by_folder():
    """The listed projects' names by folder: each listed one's own, and the main checkout it belongs to."""
    listed = {os.path.realpath(repo): project_name(repo) for repo in listed_repos()}
    by_folder = {}
    for repo, name in listed.items():
        by_folder.setdefault(os.path.realpath(main_checkout(repo)), name)
    return {**by_folder, **listed}


def _listed_project(folder, by_folder):
    """The listed project a folder belongs to, through its main checkout or by lying inside one, or ""."""
    if not folder:
        return ""
    main, real = os.path.realpath(main_checkout(folder)), os.path.realpath(folder)
    return by_folder.get(main) or next((name for repo, name in by_folder.items() if real == repo or real.startswith(repo + os.sep)), "")


def _project_of(row, by_folder):
    """Which project a Run belongs to, from what the Run itself records."""
    folder = text_or_none(row.get("working_path"))
    listed = _listed_project(folder, by_folder)
    if listed:
        return listed
    names = by_folder.values()
    codebase = (text_or_none(row.get("codebase_name")) or "").rsplit("/", 1)[-1]
    if codebase in names:
        return codebase
    if folder:
        parts = os.path.realpath(folder).split(os.sep)
        if "workspaces" in parts and len(parts) > parts.index("workspaces") + 2:
            workspace = parts[parts.index("workspaces") + 2]
            return workspace if workspace in names or not codebase else codebase
    return codebase


def _run(row, by_folder):
    message = str(row.get("user_message") or "")
    pane, bead = pane_and_bead(message)
    metadata = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
    graph = metadata.get("terminal_graph") if isinstance(metadata.get("terminal_graph"), dict) else {}
    steps = [step for step in graph.get("node_ids") or [] if isinstance(step, str)]
    active = [step for step in row.get("active_nodes") or [] if isinstance(step, str)]
    return Run(
        id=str(row["id"]),
        status=str(row.get("status") or ""),
        workflow=str(row.get("workflow_name") or ""),
        project=_project_of(row, by_folder),
        pane=pane,
        bead=bead,
        asked=what_was_asked(message),
        steps=steps,
        step=active[0] if active else "",
        started_at=str(row.get("started_at") or ""),
        ended_at=str(row.get("completed_at") or ""),
        last_activity_at=str(row.get("last_activity_at") or ""),
        folder=str(row.get("working_path") or ""),
        transcript=str(row.get("transcript_path") or ""),
    )


def _named(rows):
    by_folder = _projects_by_folder()
    return [_run(row, by_folder) for row in rows]


def going(limits=None, statuses=GOING):
    """Every Run running, paused or about to run on this Mac, or in the `statuses` named alone, or
    None when Archon cannot say."""
    found = []
    for status in statuses:
        rows = _rows("--status", status, "--limit", str(GOING_LIMIT), limits=limits)
        if rows is None:
            return None
        found += [row for row in rows if row.get("status") == status]
    return _named(found)


def recent(limit=RECENT_LIMIT):
    """The newest Runs on this Mac, ended ones included, or None when Archon cannot say."""
    rows = _rows("--limit", str(limit))
    return None if rows is None else _named(rows)


def waiting():
    """The starts waiting for a building slot, best first, as bin/run-slots keeps them."""
    folder = os.path.join(FACTORY_ROOT, "run-queue")
    entries = []
    try:
        names = os.listdir(folder)
    except OSError:
        return []
    for name in names:
        if not (name[:8].isdigit() and "-" in name and not name.endswith(".log")):
            continue
        try:
            with open(os.path.join(folder, name), encoding="utf8") as handle:
                entry = json.load(handle)
            os.kill(int(entry["pid"]), 0)
        except PermissionError:
            pass
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if entry.get("state") == "waiting":
            entries.append(entry)
    entries.sort(key=lambda each: (each.get("bead_priority", 2), each.get("epic_priority", 2), each.get("order", 0)))
    by_folder, by_pane = _projects_by_folder(), {}
    projects = [_listed_project(each.get("folder"), by_folder) for each in entries]
    if not all(projects):
        # An Epic's worktree can go while its start waits; the Manager that asked still knows the project.
        by_pane = {manager.label: manager.project for manager in managers.every()}
    return [
        {
            "project": project or by_pane.get(each.get("pane"), ""), "bead": each.get("bead", ""), "pane": each.get("pane", ""),
            "workflow": each.get("workflow", ""), "asked": what_was_asked(each.get("message", "")), "what": each.get("description", ""),
        }
        for project, each in zip(projects, entries)
    ]


def held_back(folder=FACTORY_ROOT):
    """Why no waiting start may begin to build now, or "" when one may.

    `factory pause` leaves a file that stands until `factory resume`, over a restart of the Mac too.
    Upkeep (factory_core/upkeep.py) names its own process, so a turn that died holds nothing back.
    """
    try:
        with open(os.path.join(folder, "paused"), encoding="utf8") as handle:
            return "the Factory is paused: " + (handle.read().strip() or "the person asked for it")
    except OSError:
        pass
    try:
        with open(os.path.join(folder, "run-queue.held"), encoding="utf8") as handle:
            held = json.load(handle)
        os.kill(int(held["pid"]), 0)
    except PermissionError:
        pass
    except (OSError, ValueError, KeyError, TypeError):
        return ""
    return str(held.get("why") or "upkeep is running")


def run_details(repo, run, hard_deadline=None, limits=None):
    """The Bead a Run's message names, the pane that started it, and whether Archon answered.

    The third answer is False only when Archon could not answer for the Run at all, so a
    caller listing open questions can tell a failed read from a gate with no Bead to name.
    Archon refuses a Run it cannot answer for with `ok` false; a good answer has no `ok`.
    """
    if not run:
        return None, None, True
    row = archon_json(repo, "workflow", "get", run, "--json", hard_deadline=hard_deadline, limits=limits)
    if not isinstance(row, dict) or row.get("ok") is False:
        return None, None, False
    message = row.get("user_message", "")
    if not message:
        return None, None, True
    # bin/bead owns reading a Bead from a Run's message, for the Workflows' shell steps too.
    try:
        answer = run_bounded([os.path.join(BIN, "bead"), "--id", message], hard_deadline=hard_deadline, limits=limits)
    except OSError:
        return None, None, True
    bead = answer.stdout.strip() if answer is not None and answer.returncode == 0 else ""
    if not bead:
        return None, None, True
    pane = pane_and_bead(message)[0]
    return bead, (pane if pane and pane != bead else None), True


def run_message(pane, bead_id):
    """The Run message naming a Manager pane before a Bead, or the Bead alone where no pane is named."""
    return f"{pane} · {bead_id}" if pane else bead_id


def runs(argv):
    """`factory runs [--json]`: see the top of this module."""
    if argv not in ([], ["--json"]):
        sys.exit("usage: factory runs [--json]")
    found = going()
    if found is None:
        sys.exit("factory: Archon could not be read, so which Runs are going is not known")
    queued, why = waiting(), held_back()
    if argv:
        print(json.dumps({"read_at": time.time(), "runs": [asdict(one) for one in found], "waiting": queued, "held_back": why}, indent=2))
        return
    for one in found:
        print(f"{one.status}  {one.project}  {one.workflow}  {one.step or '-'}  {one.bead or '-'}  {one.pane or '-'}  {one.id[:8]}")
    for place, entry in enumerate(queued, start=1):
        print(f"waiting {place}  {entry['what']}")
    if why:
        print(f"nothing that waits may start now: {why}")
    if not found and not queued:
        print("nothing is building and nothing waits")
