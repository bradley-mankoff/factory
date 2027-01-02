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
                          then the starts waiting for a place, why each stands where it does,
                          and why none may take one now
    factory runs --json   {"runs": [...], "waiting": [...], "held_back": "<why>" or ""}
    factory unqueue <bead id>
                          take the waiting start for a Bead out of the queue, and say which it was.
                          A request a cut-off look marked as being started is settled first: when
                          its Run exists this says so and names it, and when Archon cannot say
                          whether it exists the request stays. A waiting resume or supersede holding
                          no Bead is looked up by waiting_bead below, which says which Bead the
                          start is for out of the Run it continues, as factory build --stop asks
                          here too. When Archon cannot say whose such a start is, it is named and
                          stays in the queue, the starts that can be named are still taken back,
                          and the command ends nonzero, so no caller reports the queue clear of a
                          Bead while a resume that might be its still waits. With none waiting
                          it ends nonzero, and names each Run going for the Bead with the
                          command that stops it,
                          because it never stops one itself
"""
import functools
import json
import os
import re
import sys
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import NamedTuple

from factory_core import managers, power, start_requests
from factory_core.build_order import why as build_order_why
from factory_core.place import BIN, FACTORY_ROOT, verb_usage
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
# How long a Run still counts after nothing in it moved, when Archon gives it no live owner:
# a running one whose owner is unreachable may only be slow to answer, and a pending one
# whose process died has no owner at all. After ten minutes neither is taken as building.
DEAD_OLD_SECONDS = 600.0
# How long one question to Archon may take in `factory unqueue`, so that an Archon that hangs does
# not hold the command for ever: one listing of which Runs are going, the lookup waiting_bead makes
# for each resume that holds no Bead of its own, and whether a marked start has begun.
UNQUEUE_ASK_SECONDS = 60.0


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
    # The follows input a factory-resolver Run was started with: the branch the landing
    # branch follows, named only by that kind of start, and "" in every other Run.
    follows: str = ""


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


def _answer(archon, *arguments, limits=None, timeout=None):
    """The object `archon workflow <arguments> --json` prints, or None when it does not answer.
    That it has no such Run is an answer, though Archon ends nonzero with it."""
    import shutil

    folder, made = _folder_to_ask_from()
    if folder is None:
        return None
    try:
        answer = run_bounded([archon, "workflow", *arguments, "--json"], cwd=folder, limits=limits, default_timeout=timeout)
    except OSError:
        return None
    finally:
        if made:
            shutil.rmtree(folder, ignore_errors=True)
    if answer is None:
        return None
    try:
        said = json.loads(answer.stdout)
    except ValueError:
        return None
    if not isinstance(said, dict) or (answer.returncode != 0 and said.get("error") != "not_found"):
        return None
    return said


def _rows(*arguments, limits=None, archon=None, timeout=None):
    """The rows `archon workflow runs --all --json` prints, or None when it does not answer."""
    archon = archon or find_archon()
    if archon is None:
        return None
    answer = _answer(archon, "runs", "--all", *arguments, limits=limits, timeout=timeout)
    rows = answer.get("runs") if answer else None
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
    inputs = metadata.get("inputs") if isinstance(metadata.get("inputs"), dict) else {}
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
        follows=str(inputs.get("follows") or ""),
    )


def _named(rows):
    by_folder = _projects_by_folder()
    return [_run(row, by_folder) for row in rows]


def going(limits=None, statuses=GOING, timeout=None):
    """Every Run running, paused or about to run on this Mac, or in the `statuses` named alone, or
    None when Archon cannot say (within `timeout` seconds for one listing, when a caller names one)."""
    found = {}
    for status in (each for each in ASKED if each in statuses):
        rows = _rows("--verbose", "--status", status, "--limit", str(GOING_LIMIT), limits=limits, timeout=timeout)
        if rows is None:
            return None
        found.update((row["id"], row) for row in rows if row.get("status") == status)
    return _named(sorted(found.values(), key=lambda row: GOING.index(row["status"])))


def epoch_of(value):
    """The seconds since the epoch an Archon timestamp names, or None when it names none: the one
    reading of Archon's moments, for when a Run began or ended alike."""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


def _owners(archon, timeout):
    """What Archon calls the owner of each running or paused Run by the Run's id, reachable or
    unreachable, or None when it cannot say. It names none for a pending Run."""
    answer = _answer(archon, "status", "--all", timeout=timeout)
    rows = answer.get("runs") if answer else None
    return {row["id"]: row.get("owner") for row in rows if isinstance(row, dict) and row.get("id")} if isinstance(rows, list) else None


def _is_dead(row, owner, now):
    """Whether a Run's process was killed, though Archon lists it for ever: a running one whose
    owner is unreachable, or a pending one (which has no owner), in which nothing has moved
    for ten minutes. A Run Archon cannot date is never taken as dead."""
    moved = epoch_of(row.get("last_activity_at"))
    if moved is None or now - moved < DEAD_OLD_SECONDS:
        return False
    return row.get("status") == "pending" or (row.get("status") == "running" and owner == "unreachable")


def building(archon, timeout):
    """The Runs that take one of this Mac's places, or None when the Archon named cannot say within
    `timeout` seconds: those pending or running in any project, without the dead ones (`_is_dead`).
    A paused Run builds nothing.

    It asks for the pending ones first, so a Run that begins to run between the two answers is in both
    of them and never in neither. While Archon names no owners, every Run counts."""
    found = {}
    for status in ("pending", "running"):
        rows = _rows("--status", status, "--limit", str(GOING_LIMIT), archon=archon, timeout=timeout)
        if rows is None:
            return None
        found.update({row["id"]: row for row in rows if row.get("status") == status})
    owners, now = _owners(archon, timeout) or {}, time.time()
    return _named([row for row in found.values() if not _is_dead(row, owners.get(row["id"]), now)])


def dead(found, timeout):
    """Those of the Runs `going()` found that `building` would leave out, because their process was
    killed (`_is_dead`). While Archon names no owners within `timeout` seconds, a running one is none."""
    owners, now = _owners(find_archon(), timeout) or {}, time.time()
    return [run for run in found if _is_dead(vars(run), owners.get(run.id), now)]


def asked_of(archon, run, timeout):
    """What a Run was started with, as a request holds it: its `bead`, "" when its message names none,
    its `message` and its `workflow`. None when the Archon named cannot say within `timeout` seconds."""
    row = _answer(archon, "get", run, timeout=timeout)
    if row is None or row.get("ok") is False:
        return None
    message = str(row.get("user_message") or "")
    return {"bead": pane_and_bead(message)[1], "message": message, "workflow": str(row.get("workflow_name") or "")}


def run_by_id(run_id, timeout):
    """The one Run named, as `_run` reads it, or None where Archon cannot say within `timeout`
    seconds -- an answer that never arrived, or no such Run, either way not a Run to act on."""
    archon = find_archon()
    if archon is None:
        return None
    row = _answer(archon, "get", run_id, timeout=timeout)
    if row is None or row.get("ok") is False or not row.get("id"):
        return None
    return _run(row, _projects_by_folder())


def ask_start(archon, arguments, folder, env, limit):
    """Hands a start to Archon: True where it accepted or queued the start, False with what it refused
    it in (its last word, where a warning may stand before the refusal), or None with why it could
    not be told: no answer within `limit` seconds is unknown, never a refusal."""
    try:
        done = run_bounded([archon, *arguments], cwd=folder, env=env, default_timeout=limit)
    except OSError as failure:
        return None, str(failure)
    if done is None:
        return None, f"Archon did not answer within {limit:g} seconds, so whether the start began is not known"
    if done.returncode == 0:
        return True, ""
    said = [line.strip() for line in (done.stderr or done.stdout).splitlines() if line.strip()]
    return False, said[-1] if said else "Archon refused the start and gave no reason"


class Standing(NamedTuple):
    """Where one Run stands, for whoever paused it and wants it to go on."""

    status: str
    """Archon's, or "" where it has no such Run."""
    paused_by: str = ""
    """The name whoever asked for its pause declared, or "" in a Run not paused on such a request:
    one that waits at a Human gate, say."""
    folder: str = ""
    pane: str = ""


def standing(archon, run, timeout):
    """The Standing of the Run named, or None when Archon cannot say within `timeout` seconds."""
    row = _answer(archon, "get", run, timeout=timeout)
    if row is None:
        return None
    if row.get("ok") is False:
        return Standing("")
    metadata = row.get("metadata") if isinstance(row.get("metadata"), dict) else {}
    paused_by = ""
    # Archon keeps `pause_cause` after a resume and drops `operator_pause`, so both are read.
    if row.get("status") == "paused" and metadata.get("pause_cause") == "operator":
        try:
            paused_by = str(metadata["operator_pause"]["requested"]["by"]["declared"])
        except (KeyError, TypeError):
            pass
    pane = pane_and_bead(str(row.get("user_message") or ""))[0]
    return Standing(str(row.get("status") or ""), paused_by, str(row.get("working_path") or ""), pane)


def pause(archon, run, name, timeout):
    """Asks Archon to pause a running Run before its next step, under the name given. Whether it
    took the request."""
    import shutil

    folder, made = _folder_to_ask_from()
    if folder is None:
        return False
    try:
        answer = run_bounded([archon, "workflow", "pause", run, "--as", name], cwd=folder, default_timeout=timeout)
    except OSError:
        return False
    finally:
        if made:
            shutil.rmtree(folder, ignore_errors=True)
    return answer is not None and answer.returncode == 0


def waiting_bead(request, archon, timeout, known=None):
    """Which Bead a waiting start is for, the one reader of that fact for factory_core/building.py
    and for `factory unqueue` below: the Bead the request holds, or for a resume or supersede that
    holds none yet the Bead of the Run it continues, asked of Archon within `timeout` seconds.

    "" where the start names no Bead and continues no Run, or names a Run whose message names
    none. None is its own answer for Archon could not say whose the start is, distinct from both:
    no caller may read it as another Bead's, as no Bead's, or as a start that may be ignored.
    `known`, where a caller scanning many starts hands one in, holds each Run's answer across the
    scan, so a Run continued twice is asked of Archon once."""
    bead = request.get("bead") or ""
    if bead:
        return bead
    run = request.get("resumes") or request.get("supersedes") or ""
    if not run:
        return ""
    if known is None:
        known = {}
    if run not in known:
        asked = asked_of(archon, run, timeout) if archon else None
        known[run] = asked["bead"] if asked else None
    return known[run]


def _started_after(archon, workflow, since, timeout):
    """The id of a Run of this Workflow that began at or after `since`, "" when there is none, or
    None when the Archon named cannot say within `timeout` seconds. Archon stamps a start to the
    second, so a Run begun in the very second of `since` counts."""
    rows = _rows("--limit", str(GOING_LIMIT), archon=archon, timeout=timeout)
    if rows is None:
        return None
    for row in rows:
        began = epoch_of(row.get("started_at"))
        if (row.get("workflow_name") or "") == workflow and began is not None and int(began) >= int(since):
            return str(row["id"])
    return ""


def _building_again(archon, run, timeout):
    """Whether a Run somebody asked to resume builds already, or None when the Archon named cannot say
    within `timeout` seconds. One listed as running with an unreachable owner does not: its process
    was killed, and the resume is what starts it again. A pending one has no owner yet and does."""
    row = _answer(archon, "get", run, timeout=timeout)
    if row is None:
        return None
    if row.get("status") != "running":
        return row.get("status") == "pending"
    owner = (_owners(archon, timeout) or {}).get(row.get("id"))
    return None if owner is None else owner != "unreachable"


def started_from_mark(archon, request, timeout):
    """The Run a marked request (bin/run-slots) was already started as, "" when Archon says it was
    not, or None when it cannot say within `timeout` seconds for one question."""
    if archon is None:
        return None
    if request["resumes"]:
        again = _building_again(archon, request["resumes"], timeout)
        return None if again is None else request["resumes"] if again else ""
    workflow = request["workflow"]
    if not workflow and request["supersedes"]:
        # With `--supersedes` alone, Archon starts the old Run again under its Workflow.
        old = _answer(archon, "get", request["supersedes"], timeout=timeout)
        if old is None:
            return None
        workflow = str(old.get("workflow_name") or "")
    return _started_after(archon, workflow, request["starting_at"], timeout) if workflow else ""


def recent(limit=RECENT_LIMIT):
    """The newest Runs on this Mac, ended ones included, or None when Archon cannot say."""
    rows = _rows("--limit", str(limit))
    return None if rows is None else _named(rows)


def artifacts_of(run):
    """The artifacts folder of a Run: the `artifacts/runs/<run id>` folder beside the worktrees
    folder its own worktree stands in, or "" where its folder stands in no worktrees folder.

    Archon keeps a Run's worktree at `<workspace>/worktrees/archon/task-...-<run id>` and the
    notes its nodes left at `<workspace>/artifacts/runs/<run id>` beside it, so the folder is
    read off the Run's own folder, as `_project_of` reads its project off the same shape. A Run
    whose folder is elsewhere has no artifacts folder a caller may guess at."""
    if not run.folder:
        return ""
    parts = os.path.realpath(run.folder).split(os.sep)
    if "worktrees" not in parts:
        return ""
    workspace = os.sep.join(parts[: parts.index("worktrees")]) or os.sep
    return os.path.join(workspace, "artifacts", "runs", run.id)


def landed(run):
    """Whether a Run's landing happened, as the `landed` note bin/land leaves in its artifacts
    folder (bin/finish reads the same note for the Run then ending).

    No artifacts folder, or none holding the note, is no landing told: a caller that removes a
    landed build's worktree leaves the worktree standing then."""
    folder = artifacts_of(run)
    return bool(folder) and os.path.isfile(os.path.join(folder, "landed"))


def waiting_checked():
    """(The starts that wait for a free place, best first, why they could not be read or None).

    A folder of waiting starts that cannot be read is named rather than listed as no starts
    waiting, so a caller that reports what is queued never mistakes the one for the other. One
    start that cannot be read is named beside the ones that could: they still come, so a caller
    that lists what is queued loses no readable start to a bad file beside it.
    """
    entries, problem = start_requests.waiting_checked()
    if not entries:
        return [], problem
    by_folder, by_pane = _projects_by_folder(), {}
    projects = [_listed_project(each["folder"], by_folder) for each in entries]
    if not all(projects):
        # An Epic's worktree can go while its start waits; the Manager that asked still knows the project.
        by_pane = {manager.label: manager.project for manager in managers.every()}
    return [
        {
            "project": project or by_pane.get(each["pane"], ""), "bead": each["bead"], "pane": each["pane"],
            "workflow": each["workflow"], "asked": what_was_asked(each["message"]), "what": each["description"],
            "follows": each.get("follows", ""),
            "why": build_order_why(each),
        }
        for project, each in zip(projects, entries)
    ], problem


def waiting():
    """The starts that wait for a free place, best first, as every screen lists them."""
    return waiting_checked()[0]


def held_back():
    """Why no waiting start may begin to build now, or "" when one may.

    `factory pause` leaves a file that stands until `factory resume`, over a restart of the Mac too.
    A low battery (factory_core/power.py) holds starts back until there is power again.
    Upkeep (factory_core/upkeep.py) names its own process, so a turn that died holds nothing back.
    """
    try:
        with open(os.path.join(FACTORY_ROOT, "paused"), encoding="utf8") as handle:
            return "the Factory is paused: " + (handle.read().strip() or "the person asked for it")
    except OSError:
        pass
    if power.battery_low():
        return f"the battery is low: under {power.LOW_PERCENT}% with no power connected"
    try:
        with open(os.path.join(FACTORY_ROOT, "run-queue.held"), encoding="utf8") as handle:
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
        sys.exit(verb_usage('runs'))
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


def tell_pane(pane, line, *options):
    """Leaves a Notice for a Manager pane through bin/tell-pm, best effort: what it is told of
    has already happened either way."""
    if pane:
        managers.leave_line("tell-pm", "--known", *options, pane, line)


def unqueue(argv):
    """`factory unqueue <bead id>`: see the top of this module."""
    if len(argv) != 1:
        sys.exit(verb_usage('unqueue'))
    bead = argv[0]
    # A look still running holds this lock until Archon has answered its start, so no request is
    # taken out from under it. A marked request a cut-off look left behind holds no lock, so it is
    # settled here under it, as a look settles it, before anything is deleted.
    with start_requests.locked():
        archon, begun, taken, unknown, unsettled = find_archon(), [], [], [], []
        # A resume queued while Archon could not say its Bead holds "" until a look fills it in;
        # waiting_bead asks Archon now, so unqueue by that Bead finds it, as factory build --stop
        # does. Every waiting start is read first, so a resume Archon cannot name is collected to
        # be named below even beside a marked start that cannot be settled, and is never passed
        # over as another Bead's.
        known, matching = {}, []
        for each in start_requests.waiting():
            waiting_for = waiting_bead(each, archon, UNQUEUE_ASK_SECONDS, known)
            if waiting_for is None:
                unknown.append(each)
            elif waiting_for == bead:
                matching.append(each)
        for each in matching:
            run_id = started_from_mark(archon, each, UNQUEUE_ASK_SECONDS) if each.get("starting_at") else ""
            if run_id is None:
                said = f"Archon could not be read, so whether the marked start for Bead {bead} has started is not known; it stays in the queue"
                if said not in unsettled:
                    unsettled.append(said)
            elif run_id:
                begun.append((each, run_id))
            else:
                taken.append(each)
        for each in [*taken, *(request for request, _ in begun)]:
            start_requests.remove(each)
    took = "took out of the queue: " + "; ".join(each["description"] for each in taken) if taken else ""
    if taken and not begun and not unsettled and not unknown:
        print(took)
        return
    said = [
        *([took] if taken else []),
        *[f"{each['description']} has started as Run {run_id}; stop it with: archon workflow cancel {run_id}" for each, run_id in begun],
        *unsettled,
        *[f"{each.get('description') or 'a waiting resume'} could not be told whose it is, so whether a start for Bead {bead} is waiting is not known; it stays in the queue" for each in unknown],
    ]
    if said:
        sys.exit("factory: " + "; ".join(said))
    nothing_waits = f"factory: no start for Bead {bead} is waiting in the queue"
    # Asked once the lock is free, so that a slow Archon holds up no look.
    found = going(timeout=UNQUEUE_ASK_SECONDS)
    if found is None:
        sys.exit(f"{nothing_waits}, and Archon could not be read, so whether a Run for the Bead has started is not known")
    started = [
        f"; it has started as Run {run.id} and is {run.status}; stop it with: archon workflow cancel {run.id}"
        for run in found if run.bead == bead
    ]
    sys.exit(nothing_waits + "".join(started))
