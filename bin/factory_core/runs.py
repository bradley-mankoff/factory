"""The Runs on this Mac: which are going, whose each one is, and what step it is on.

This is the Factory's one reader of Archon's Runs. The live page, the project limit, the
watchdog, `factory update` and the installer all ask here, and so does any program in
another language, through `factory runs --json` (the menu bar app that shows Runs is one).
Two of them reading Archon for themselves is how two screens came to disagree.

`going()` asks Archon once per status for the whole Mac, never once per project. It asks in the
order a Run goes through them -- pending, running, paused, and running once more -- so one that
moves on between two questions is found under the later one, and is named once, as it was seen
last. The second running question catches a paused Run that an answer at its gate set going, which
takes no place in the queue, after the paused one.
It names each Run's project from the Run itself: in a folder Archon has not registered it lists
every project's Runs, so the folder asked from decides nothing. A project goes by its name in the
projects file, which the Run's own folder leads to, because the repo Archon names may be called
something else. A Run whose project is on no list of this Mac's keeps the name Archon records for it.

Inside a loop Archon names the group as one step, so the steps in it are read from the
Workflow file Archon captured for the Run: every one is listed from the first moment of the
first round, and where that file cannot be read, those that have started. The round and the
step's start come with each node's state, which `--verbose` adds to `going()`'s own answer, so
Archon is not asked again for each Run. `recent()` asks without it: sixty Runs came to 6.3 MB
with it, and the watchdog asks every two minutes for only the step each names.

A read Archon could not answer is None and never an empty list, so nothing takes "Archon is
down" for "nothing is building".

    factory runs          one line a Run: its state, Workflow, step, Bead and who started it,
                          then the starts waiting for a slot, why each stands where it does,
                          and why none may take one now
    factory runs --json   {"runs": [...], "waiting": [...], "held_back": "<why>" or ""}
"""
import fcntl
import functools
import json
import os
import re
import sys
import time
from dataclasses import asdict, dataclass, field

from factory_core import managers
from factory_core.build_order import queue_key, why as build_order_why
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.projects import listed_repos, main_checkout, project_name
from factory_core.reads import archon_json, run_bounded, text_or_none

# A Run in one of these states has a project in motion. A paused Run waits on a person or on
# a resume: it holds its project's place, though it uses no processor and holds no slot.
GOING = ("running", "paused", "pending")
# The order Archon is asked in, for the reason at the top.
ASKED = ("pending", "running", "paused", "running")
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
    # 1 too in a Run with no loop. Only `going()` reads past 1, and only it reads the start
    # below, which is the current step's in this round.
    round: int = 1
    step_started_at: str = ""
    started_at: str = ""
    ended_at: str = ""
    last_activity_at: str = ""
    folder: str = ""
    transcript: str = ""
    # Archon's own copy of the Workflow library, made when the Run started.
    workflow_source: str = ""


def find_archon():
    """The Archon to ask, or None when this Mac has none.

    The wrapper install keeps in ~/.local/bin answers with the Profile's Archon home, so a
    copy on PATH is asked first and that wrapper second.
    """
    import shutil  # loaded where it is used, because every factory command would pay for it

    found = shutil.which("archon")
    if found:
        return found
    local = os.path.join(os.path.expanduser("~"), ".local", "bin", "archon")
    return local if os.path.isfile(local) and os.access(local, os.X_OK) else None


def _folder_to_ask_from():
    """A git repo to run Archon in, which it needs even to list every project's Runs, and
    whether it was made for this one question."""
    import shutil
    import tempfile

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
    import shutil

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


def step_name(node_id):
    """A node's name as a Run's steps carry it: without the loop group it is inside."""
    return node_id.rsplit(".", 1)[-1]


def _loops_in(text):
    """{loop group: [its steps in order]}, read from a Workflow file by indentation, as
    `bin/node-prompts` reads its ids: the system Python on a Mac has no YAML module."""
    loops, step, loop_indent = {}, "", None
    for line in text.splitlines():
        words = line.strip()
        if not words or words.startswith("#"):
            continue
        indent = len(line) - len(line.lstrip())
        if loop_indent is not None and indent <= loop_indent:
            loop_indent = None
        named = re.match(r"-\s+id:\s*([^\s#]+)", words)
        if named and loop_indent is not None:
            loops.setdefault(step, []).append(named[1].strip("\"'"))
        elif named:
            step = named[1].strip("\"'")
        elif re.match(r"loop_group:\s*(#.*)?$", words):
            loop_indent = indent
    return loops


# Archon's captured copy of a Workflow never changes, so each is read once.
@functools.cache
def _loops_at(path):
    try:
        with open(path, encoding="utf8") as handle:
            return _loops_in(handle.read())
    except OSError:
        return {}


def _captured_loops(metadata):
    """The loops of the Workflow Archon captured for a Run, or {} where it cannot be read."""
    source = metadata.get("workflow_source") if isinstance(metadata.get("workflow_source"), dict) else {}
    dispatch = metadata.get("dispatch") if isinstance(metadata.get("dispatch"), dict) else {}
    named = (source.get("root"), dispatch.get("source"), dispatch.get("pack"), dispatch.get("pack_workflow"))
    if not all(isinstance(each, str) and each for each in named):
        return {}
    root, origin, pack, workflow = named
    return _loops_at(os.path.join(root, origin, "workflows", pack, workflow, f"{workflow}.yaml"))


def _steps_of(graph_ids, nodes, loops):
    """A Run's steps, each loop group opened into the steps the captured Workflow names, or
    where it names none, into those Archon has started."""
    started = {}
    for node_id in nodes:
        group, inside, step = node_id.partition(".")
        if inside:
            started.setdefault(group, []).append(step)
    return [step for name in graph_ids for step in loops.get(name) or started.get(name) or [name]]


def _step_now(active, nodes):
    """The step a Run is on, its round, and when it started in that round."""
    if not active:
        return "", 1, ""
    # Inside a loop Archon lists the group and then the step, `<group>.<step>`. Of steps
    # that run side by side outside one, the first stands.
    node_id = active[-1] if "." in active[-1] else active[0]
    execution = nodes.get(node_id, {}).get("execution")
    invocation = execution.get("invocation") if isinstance(execution, dict) else None
    invocation = invocation if isinstance(invocation, dict) else {}
    group = node_id.split(".", 1)[0]
    round_number = next((entry.get("iteration") for entry in invocation.get("loopPath") or [] if isinstance(entry, dict) and entry.get("groupId") == group), None)
    return step_name(node_id), round_number or 1, str(invocation.get("startedAt") or "")


def step_label(run):
    """How a Run's step is read: the step itself, and its round when past the first, such as "work, round 2"."""
    return f"{run.step}, round {run.round}" if run.step and run.round > 1 else run.step


def _run(row, by_folder):
    message = str(row.get("user_message") or "")
    pane, bead = pane_and_bead(message)
    metadata = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
    graph = metadata.get("terminal_graph") if isinstance(metadata.get("terminal_graph"), dict) else {}
    source = metadata.get("workflow_source") if isinstance(metadata.get("workflow_source"), dict) else {}
    graph_ids = [step for step in graph.get("node_ids") or [] if isinstance(step, str)]
    active = [step for step in row.get("active_nodes") or [] if isinstance(step, str)]
    nodes = {node["nodeId"]: node for node in row.get("nodes") or [] if isinstance(node, dict) and isinstance(node.get("nodeId"), str)}
    step, round_number, step_started = _step_now(active, nodes)
    return Run(
        id=str(row["id"]),
        status=str(row.get("status") or ""),
        workflow=str(row.get("workflow_name") or ""),
        project=_project_of(row, by_folder),
        pane=pane,
        bead=bead,
        asked=what_was_asked(message),
        steps=_steps_of(graph_ids, nodes, _captured_loops(metadata)),
        step=step,
        round=round_number,
        step_started_at=step_started,
        started_at=str(row.get("started_at") or ""),
        ended_at=str(row.get("completed_at") or ""),
        last_activity_at=str(row.get("last_activity_at") or ""),
        folder=str(row.get("working_path") or ""),
        transcript=str(row.get("transcript_path") or ""),
        workflow_source=str(source.get("root") or ""),
    )


def _named(rows):
    by_folder = _projects_by_folder()
    return [_run(row, by_folder) for row in rows]


def going(limits=None, statuses=GOING):
    """Every Run running, paused or about to run on this Mac, or in the `statuses` named alone, or
    None when Archon cannot say."""
    found = {}
    for status in (each for each in ASKED if each in statuses):
        rows = _rows("--verbose", "--status", status, "--limit", str(GOING_LIMIT), limits=limits)
        if rows is None:
            return None
        found.update((row["id"], row) for row in rows if row.get("status") == status)
    return _named(sorted(found.values(), key=lambda row: GOING.index(row["status"])))


def recent(limit=RECENT_LIMIT):
    """The newest Runs on this Mac, ended ones included, or None when Archon cannot say."""
    rows = _rows("--limit", str(limit))
    return None if rows is None else _named(rows)


def _starts(state):
    """The starts in the Run queue that are in one state, as bin/run-slots keeps them, without those
    whose holder has died."""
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
        if entry.get("state") == state:
            entries.append(entry)
    return entries


def being_started():
    """How many starts have their place and are not yet accepted by Archon, which so does not list them.

    Asked under the queue's lock: a start that looked for a hold just before one was written has
    then written down that it has its place.
    """
    try:
        lock = open(os.path.join(FACTORY_ROOT, "run-queue", "lock"), "a")
    except OSError:
        return 0
    with lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return len(_starts("running"))


def waiting():
    """The starts waiting for a building slot, best first."""
    entries = _starts("waiting")
    entries.sort(key=queue_key)
    by_folder, by_pane = _projects_by_folder(), {}
    projects = [_listed_project(each.get("folder"), by_folder) for each in entries]
    if not all(projects):
        # An Epic's worktree can go while its start waits; the Manager that asked still knows the project.
        by_pane = {manager.label: manager.project for manager in managers.every()}
    return [
        {
            "project": project or by_pane.get(each.get("pane"), ""), "bead": each.get("bead", ""), "pane": each.get("pane", ""),
            "workflow": each.get("workflow", ""), "asked": what_was_asked(each.get("message", "")), "what": each.get("description", ""),
            "why": build_order_why(each),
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
        print(f"{one.status}  {one.project}  {one.workflow}  {step_label(one) or '-'}  {one.bead or '-'}  {one.pane or '-'}  {one.id[:8]}")
    for place, entry in enumerate(queued, start=1):
        print(f"waiting {place}  {entry['what']}: {entry['why']}")
    if why:
        print(f"nothing that waits may start now: {why}")
    if not found and not queued:
        print("nothing is building and nothing waits")
