"""The facts of the main screen: what is going, each active project in the person's order, its Epics,
their Runs and the questions inside them.
"""
import contextlib
import contextvars
import io
import os
from concurrent.futures import ThreadPoolExecutor
from factory_core import managers, runs as runs_reader, settings, waking
from factory_core.asks import named_manager_pane
from factory_core.managers import label_for
from factory_core.page.manager_facts import latest_manager_turns, manager_fact, manager_usage_snapshot
from factory_core.page.questions import (
    ask_context, bead_asks, fallback_asks, gate_asks_by_repo, gates_reader_covers,
    merged_gates_with_last_shown, remember_shown_asks,
)
from factory_core.page.reading import (
    PARALLEL_LIMIT, archon_timeout_seconds, beads_folder, earliest_root_bead, last_successful_beads,
    name_order, project_beads_with_signature,
)
from factory_core.page.runs_facts import run_lines_by_project
from factory_core.projects import listed_repos, priority_floor, project_name, project_roadmap


def epic_managers_up(repos, up):
    """How many Epic Managers run on this Mac, and each listed project's, as {label, epic},
    from the Managers already read for this build (`up`)."""
    names = {project_name(repo) for repo in repos}
    ems = [manager for manager in up if manager.role == "em"]
    by_project = {}
    for manager in ems:
        if manager.project in names:
            by_project.setdefault(manager.project, []).append({"label": manager.label, "epic": manager.epic})
    return len(ems), by_project


def roadmap_entry(repo):
    """One project's roadmap entry, or None when it cannot be read.

    The entry is project_roadmap's own: the project's root Bead priority
    (P2 when the root names none) and its state — active, paused (deferred root)
    or retired (closed root) — the one reading the roadmap makes, so a go and
    the roadmap cannot disagree about either. The report of unreadable Beads on
    stderr is set aside here, and an entry that cannot be read at all is None.
    """
    try:
        with contextlib.redirect_stderr(io.StringIO()):
            entry = project_roadmap(repo)
    except OSError:
        return None
    return entry if isinstance(entry, dict) else None


def project_state(repo, em_panes, gates_read=None, beads_read=None):
    """One project's roadmap entry, open Epics, open Asks and Epic Managers.

    `em_panes` is the Epic Manager panes up in this project ({label, epic} each).
    `beads_read`, when handed in, is this project's Beads already read by
    the caller, taken instead of a fresh read.
    `gates_read` is the build's one bulk gates read (gate_asks_by_repo),
    shared by every project: this project's Beads and Bead Asks are read
    while it runs, and its gates are taken from it last, so they still
    stand first, as `factory asks` lists them. The bulk read keys gates by
    the reader its group was read through, so a linked checkout listed
    beside its main checkout takes its gates from that reader's group
    through their shared Beads folder, the store both checkouts read.
    `beads_read` stands beside it: handed Beads are read as this project's
    own, never the bin/factory fallback below. Runs are not read here: the
    page takes them from one read for the whole build (build_data).

    The priority is the root Bead's, read the way `factory roadmap` reads it
    (earliest_root_bead, through is_root_bead on the Beads already
    read here): P2 when the root names none, None when the project has no
    root Bead at all. The caller settles the page's order from it: priority,
    then name A to Z.
    """
    if beads_read is None:
        beads, read_signature, read_taken_at = project_beads_with_signature(repo)
    else:
        beads, read_signature, read_taken_at = beads_read, None, None
    if beads is None:
        # No Beads read, so no Bead Asks can be named from them: bin/factory
        # reads the project's open Asks whole, gates included, as before.
        # A fallback read that did not finish shows what it printed beside
        # the Asks last shown, or those alone when it printed nothing
        # readable, so a failed read never drops a project's questions.
        asks = fallback_asks(repo)
        # The last Beads read that finished stands below for everything
        # except which questions are open — the project's priority, due
        # date and open-Epic count, an Epic Manager section's title, and
        # a landing Ask's closed Beads and branch (a spec-review Ask's
        # Spec comes from that read's Epic by a bd show — tried even
        # when that read does not name the Epic — or from the last
        # shown when that read cannot finish; a landing Ask none was
        # ever read for says its closed Beads and branch could not be
        # read) — instead of no
        # Beads at all blanking each of them. Openness above still comes
        # from the fallback read alone: bead_asks is never run on this
        # stale read, so no answered question is kept back by it
        # (fac-as77.24.14).
        beads = last_successful_beads(repo)
    else:
        bead_now = bead_asks(repo, beads)
        gates = []
        if gates_read is not None:
            by_repo, unfinished_readers = gates_read.result()
            gates = by_repo.get(repo)
            if gates is None:
                gates = next(
                    (
                        grouped
                        for reader, grouped in by_repo.items()
                        if gates_reader_covers(reader, repo)
                    ),
                    [],
                )
            if unfinished_readers is None or any(
                gates_reader_covers(reader, repo) for reader in unfinished_readers
            ):
                # Only this project's gates are put back from the last
                # shown, and only when its own reader's gates read did not
                # finish — or the bulk read could not say which readers
                # finished at all — and only on a build's gates read: a
                # patch carries no gates of its own, because the entry it
                # patches keeps the gates it already shows. A project
                # whose gates read finished drops its answered gates even
                # while another project's read is refused or cut off, so
                # one broken project never holds another's answered gate
                # on the page. No Bead Ask is put back on either path —
                # bead_asks already kept the last Ask read for each Bead
                # still carrying its label in these Beads, so a Bead Ask
                # missing here was read as answered, and putting the last
                # shown back beside another Bead's unfinished comments
                # read would keep it on the page (fac-as77.24.14).
                gates = merged_gates_with_last_shown(repo, gates)
        asks = gates + bead_now
    root = earliest_root_bead(beads)
    if root is None:
        priority, due = None, None
    else:
        priority = root.get("priority")
        if isinstance(priority, bool) or not isinstance(priority, int):
            priority = 2
        due = root.get("due_at") if isinstance(root.get("due_at"), str) else None
    root_id = root.get("id") if root else None
    epics = sum(
        1
        for bead in beads
        if isinstance(bead, dict)
        and bead.get("issue_type") == "epic"
        and bead.get("id") != root_id
        and bead.get("status") != "closed"
    )
    asks = ask_context(asks, beads, repo)
    if beads_read is None:
        # A build's own read of this project: what it shows is now the last
        # shown, gates and all, whether the read finished or was completed
        # from the last shown above.
        remember_shown_asks(repo, asks)
    return {
        "beads": beads,
        "priority": priority,
        "due": due,
        "open_epics": epics,
        "open_asks": len(asks),
        "asks": asks,
        "em_panes": em_panes,
        "_read_signature": read_signature,
        "_read_taken_at": read_taken_at,
    }


# The Beads reads of the build running in this thread: (signature, taken at) by Beads folder, set by
# build_data as it finishes (see _rebuild).
_BUILD_READS = contextvars.ContextVar("hub_build_reads", default=None)


def page_order(priority, name):
    """A project's place on the page: priority, a project with none counting at P2, then name A to Z."""
    return (priority if priority is not None else 2, *name_order(name))


def build_data():
    """The page's data: the in-motion counts and one entry per active project.

    Each project's Beads and Asks are read in parallel — the reads are
    slow commands (bd, factory), not work this server does — so one
    build over every project takes a few seconds, not a few seconds a project.
    The Run lines and the places projects hold come from one read of the Runs going
    (factory_core/runs.py, going()), and how many build now from a second one, building().
    A project is listed when it has an open Epic, an EM up, a Run in motion or
    an open Ask, by priority then name A to Z (a project with no root Bead
    counts at the P2 default). The data also carries this Mac's priority
    floor for the global section's control, and beside it the Run limit with how many
    Runs build now, as bin/run-slots counts them, and the project limit with how many
    projects hold a place, as `factory motion` counts them. A count Archon could not
    answer is None, shown as nothing.
    """
    repos = [repo for repo in listed_repos() if os.path.isdir(repo)]
    up = managers.running()
    em_total, em_by_project = epic_managers_up(repos, up)
    # The Runs going, those building now, each Manager section's latest
    # turn and account usage (fac-as77.24.6), and the gates are read beside
    # the project states below, not before them: a stale usage snapshot is
    # refreshed by running its program once, which took longer than every
    # project's Beads together when the build waited on it first
    # (fac-as77.24.14). Only the gates feed a project state, which waits for
    # them itself. The Run lines take their names from the Beads the project
    # states read, so they are made once both those and the Runs are here.
    # Building now is a read of its own, because going() also lists the dead
    # Runs, which hold no slot.
    with ThreadPoolExecutor(max_workers=5) as side_reads:
        runs_read = side_reads.submit(runs_reader.going, timeout=archon_timeout_seconds())
        building_read = side_reads.submit(runs_reader.building, runs_reader.find_archon(), archon_timeout_seconds())
        turns_read = side_reads.submit(latest_manager_turns)
        usage_read = side_reads.submit(manager_usage_snapshot)
        gates_read = side_reads.submit(gate_asks_by_repo)

        def state_for(repo):
            return project_state(repo, em_by_project.get(project_name(repo), []), gates_read)

        with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(repos)) or 1) as pool:
            states = list(pool.map(state_for, repos))

        beads_by_project = {project_name(repo): state["beads"] for repo, state in zip(repos, states)}
        going_runs, building_runs = runs_read.result(), building_read.result()
        # places() given no Runs would ask Archon again, so it is not asked without them.
        places_held = waking.places(going=going_runs, up=up) if going_runs is not None else None
        runs_by_project = run_lines_by_project(going_runs, beads_by_project)
        turns = turns_read.result()
        usage_snapshot = usage_read.result()

    ordered = []
    bead_reads = {}
    run_total = 0
    projects_in_motion = 0
    for repo, state in zip(repos, states):
        bead_reads[beads_folder(repo)] = (state.get("_read_signature"), state.get("_read_taken_at"))
        name = project_name(repo)
        em_panes_up = state["em_panes"]
        ems = len(em_panes_up)
        runs = runs_by_project.get(name, [])
        run_total += len(runs)
        if ems or runs:
            projects_in_motion += 1
        if state["open_epics"] or ems or runs or state["open_asks"]:
            # Each live Run sits under the Epic that holds its Bead, whichever
            # pane started it, when that Epic has a section, whose heading names
            # the Epic. Every other Run stands at the project's own level and
            # names its Epic itself.
            epics_up = {pane["epic"] for pane in em_panes_up if pane["epic"]}
            runs_by_epic = {epic: [{**run, "epic": ""} for run in runs if run["epic_id"] == epic] for epic in epics_up}
            project_runs = [run for run in runs if run["epic_id"] not in epics_up]
            # The Epic a pane leads is headed by that Epic Bead's title, read
            # from this project's Beads by the id its folder names; a folder
            # naming no Bead here leaves the title to fall back to the id.
            titles_by_id = {
                bead.get("id"): bead.get("title")
                for bead in state["beads"]
                if isinstance(bead, dict) and isinstance(bead.get("title"), str) and bead.get("title")
            }
            # An Ask sits under the Epic Manager that asked it when that pane is
            # up, and at the project's level otherwise — a stopped Epic Manager
            # has no section, and its Ask still waits where the person will see it.
            em_asks = {
                pane["label"]: [ask for ask in state["asks"] if ask["asking_pane"] == pane["label"]]
                for pane in em_panes_up
            }
            project_asks = [ask for ask in state["asks"] if ask["asking_pane"] not in em_asks]
            epic_managers = [
                {
                    "epic": pane["epic"],
                    "epic_title": titles_by_id.get(pane["epic"]),
                    "label": pane["label"],
                    "manager": manager_fact(pane["label"], turns, usage_snapshot),
                    "run_count": len(runs_by_epic.get(pane["epic"], [])),
                    "runs": runs_by_epic.get(pane["epic"], []),
                    "asks": em_asks.get(pane["label"], []),
                }
                for pane in sorted(em_panes_up, key=lambda pane: (pane["epic"] or "", pane["label"]))
            ]
            # The page's order (fac-ook.14): priority, then name A to Z, so
            # the sections read the same way every time — no due date and no
            # projects-file place breaks a tie any more. A to Z ignores case:
            # a capitalised name stands by its letter among the lowercase
            # names, not ahead of every one of them. A project with no
            # root Bead counts at the P2 default its header shows as P—.
            ordered.append(
                (
                    page_order(state["priority"], name),
                    {
                        "project": name,
                        "priority": state["priority"],
                        "due": state["due"],
                        "em_count": ems,
                        "run_count": len(runs),
                        "runs": project_runs,
                        "open_epics": state["open_epics"],
                        "open_asks": state["open_asks"],
                        "asks": project_asks,
                        "manager": manager_fact(project_manager_pane(repo), turns, usage_snapshot),
                        "epic_managers": epic_managers,
                    },
                )
            )

    ordered.sort(key=lambda pair: pair[0])
    projects = [project for _order, project in ordered]
    # The signature and taking moment of each project's read in this build,
    # for the rebuild that ran it to compare a patch against (see _rebuild):
    # handed back in a context variable, in the thread that built, so the
    # build's own answer keeps its shape for every other caller.
    _BUILD_READS.set(bead_reads)
    return {
        "counts": {"projects": projects_in_motion, "ems": em_total, "runs": run_total},
        "priority_floor": priority_floor(),
        "run_limit": waking.limit_number(settings.get_value("MAX_RUNS")),
        "runs_building": len(building_runs) if building_runs is not None else None,
        "project_limit": waking.project_limit(),
        "projects_going": len(places_held) if places_held is not None else None,
        "projects": projects,
    }


def project_manager_pane(repo):
    """The pane a project's Project Manager runs in, as everywhere else names it.

    The project's .archon/.env FACTORY_PM_AGENT when it names one, else the
    pane bin/pm-pane names for the project's folder, else pm-<project>.
    """
    return named_manager_pane(repo) or label_for(repo) or f"pm-{project_name(repo)}"
