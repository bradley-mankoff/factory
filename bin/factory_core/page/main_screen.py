"""The facts of the main screen: what is going, each active project in the person's order, its Epics,
their Runs and the questions inside them.
"""
import contextlib
import contextvars
import io
import os
from concurrent.futures import ThreadPoolExecutor
from factory_core import managers, plain as plain_module, runs as runs_reader, settings, waking
from factory_core.asks import named_manager_pane
from factory_core.managers import label_for
from factory_core.page.bars import app_pages, bar_snapshot
from factory_core.page.manager_facts import latest_manager_turns, manager_fact, providers_in_use
from factory_core.page.questions import (
    ask_context, bead_asks, fallback_asks, gate_asks_by_repo, gates_reader_covers,
    merged_gates_with_last_shown, remember_shown_asks,
)
from factory_core.page.reading import (
    PARALLEL_LIMIT, archon_timeout_seconds, beads_by_id, beads_folder, earliest_root_bead,
    last_successful_beads, name_order, project_beads_with_signature,
)
from factory_core.page.runs_facts import _epic_named, current_step_logins, run_lines_by_project
from factory_core.projects import listed_repos, ordered_epics, priority_floor, project_name, project_roadmap


def managers_of_epics_up(repos, up):
    """Each listed project's Managers of Epics that run, as {label, epic, role} each, whatever their role,
    from the Managers already read for this build (`up`).

    An Epic Manager and an Epic Owner alike: either running is something going on in its Epic,
    and the page's Epic sections are for Epics, never for the Manager that happens to run there.
    """
    names = {project_name(repo) for repo in repos}
    by_project = {}
    for manager in up:
        if manager.epic and manager.project in names:
            by_project.setdefault(manager.project, []).append(
                {"label": manager.label, "epic": manager.epic, "role": manager.role}
            )
    return by_project


def runs_marked_waiting(runs, asks):
    """The Runs, each `waiting` while one of these open questions waits for it, those first and the other paused ones next.

    A Run also pauses for a used-up login or a resume, where nothing waits for the person. Every
    state the page shows marks its Runs here, from the questions it shows, so that no line is red
    without a question.
    """
    asking = {ask.get("run") for ask in asks if ask.get("run")}
    marked = [{**run, "waiting": bool(run.get("paused")) and run.get("id") in asking} for run in runs]
    return sorted(marked, key=lambda run: (not run["waiting"], not run.get("paused")))


def group_into_epics(beads, asks, runs, held_epics, owners, incomplete_epics=frozenset(), incomplete_all=False):
    """One project's questions and Runs sorted between the project itself and its Epics.

    Which Epic a question or a Run belongs to is the nearest Epic up from its Bead, the Epic
    itself included and the project's root Bead never (`_epic_named`), never the pane that
    asked or started it. An Epic has a section where a Manager of it runs (`held_epics`), a Run
    of it goes, or a question of it is open; an open Epic with none of those has none, and is
    only counted in its project's heading. A Run or a question belonging to no Epic stands at
    the project's own level. Sections stand in the order the Epics page reads them
    (`ordered_epics`: by level, then by place in the root Bead's `epic_order`), each named by
    its short name else its title, with its Epic Owner's facts (`owners`, by Epic id) or nothing
    where no Owner runs. Each section carries `ask_count`, how many open questions it holds:
    the number its heading shows, counted here once so the view counts nothing a second way (a
    project's is its `open_ask_count`, made with its entry, its Epics' questions included), and
    `asks_incomplete`, whether a read that could have found more of its questions did not finish
    (`incomplete_epics` by their Beads — an Epic among them has a section for its unread question
    alone — or every section where `incomplete_all` — an unfinished gates or fallback read, which
    could have found one under any Epic). The Runs are marked and ordered by
    `runs_marked_waiting`. Returns
    (the project's own questions, its own Runs, its Epic sections).
    The full build and the quick re-read of one changed project (freshness.py) both sort through
    this one function, so a question lands in the same place either way.
    """
    by_id = beads_by_id(beads)
    project_asks, asks_by_epic = [], {}
    for ask in asks:
        epic_id, _name = _epic_named(ask.get("bead"), by_id)
        if epic_id:
            asks_by_epic.setdefault(epic_id, []).append(ask)
        else:
            project_asks.append(ask)
    project_runs, runs_by_epic = [], {}
    for run in runs_marked_waiting(runs, asks):
        if run.get("epic_id"):
            runs_by_epic.setdefault(run["epic_id"], []).append(run)
        else:
            project_runs.append(run)

    # The Epics page's order, from the Beads already read: `ordered_epics` holds every open
    # Epic's place, so a section keeps the place its Epic holds there in the full build and in
    # a quick re-read alike. An Epic it does not hold — closed, or no Bead read names it —
    # stands after the ordered ones, by when it was made, so its section is never last by
    # accident of a name.
    places = {bead["id"]: place for place, bead in enumerate(ordered_epics(beads))}

    def order_of(epic_id):
        _id, name = _epic_named(epic_id, by_id)
        name = name or epic_id
        if epic_id in places:
            return (0, places[epic_id], "", epic_id), name
        created = str((by_id.get(epic_id) or {}).get("created_at") or "")
        return (1, 0, created, epic_id), name

    sections = []
    # An Epic whose Bead's question could not be read has a section for the
    # same reason one with a question read does: its labelled question may
    # wait unseen there, and its heading says so beside its number.
    for epic_id in set(held_epics) | set(asks_by_epic) | set(runs_by_epic) | set(incomplete_epics):
        order, name = order_of(epic_id)
        sections.append((order, {
            "id": epic_id,
            "name": name,
            "manager": owners.get(epic_id),
            "run_count": len(runs_by_epic.get(epic_id, [])),
            "ask_count": len(asks_by_epic.get(epic_id, [])),
            "asks_incomplete": bool(incomplete_all or epic_id in incomplete_epics),
            "runs": runs_by_epic.get(epic_id, []),
            "asks": asks_by_epic.get(epic_id, []),
        }))
    sections.sort(key=lambda pair: pair[0])
    return project_asks, project_runs, [section for _order, section in sections]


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


def project_state(repo, gates_read=None, beads_read=None):
    """One project's roadmap entry, open Epics and open Asks.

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
    # Whether the Beads this state stands on were ever read: the read above
    # answered, handed-in Beads were read by the caller, and below a failed
    # read stands in for the last finished one — or for none ever, when
    # there is no last finished read to stand in.
    beads_known = beads is not None
    # How much of this project's questions a read that could have found more of
    # did not finish, kept apart by source: the Beads' questions by the Beads
    # they sit on, the gates by themselves (remembered with the gates below),
    # and a fallback read whole or not as one read.
    bead_unread_epics = set()
    bead_asks_incomplete = False
    gates_whole = None
    gates_unfinished_here = False
    incomplete_all = False
    if beads is None:
        # No Beads read, so no Bead Asks can be named from them: bin/factory
        # reads the project's open Asks whole, gates included, as before.
        # A fallback read that did not finish shows what it printed beside
        # the Asks last shown, or those alone when it printed nothing
        # readable, so a failed read never drops a project's questions.
        asks, fallback_whole = fallback_asks(repo)
        gates_whole = fallback_whole
        incomplete_all = not fallback_whole
        # The last Beads read that finished stands below for everything
        # except which questions are open — the project's priority, due
        # date and open-Epic count, an Epic section's name, and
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
        finished_beads = last_successful_beads(repo)
        beads_known = finished_beads is not None
        beads = finished_beads or []
    else:
        bead_now, unread_beads = bead_asks(repo, beads)
        bead_asks_incomplete = bool(unread_beads)
        by_id = beads_by_id(beads)
        bead_unread_epics = {
            epic_id for bead_id in unread_beads if (epic_id := _epic_named(bead_id, by_id)[0])
        }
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
            gates_unfinished_here = unfinished_readers is not None and any(
                gates_reader_covers(reader, repo) for reader in unfinished_readers
            )
            gates_whole = not (unfinished_readers is None or gates_unfinished_here)
            if not gates_whole:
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
    # None, not 0, where no Beads read ever finished: an answer that never
    # arrived is missing, and the heading says so instead of counting none.
    epics = None if not beads_known else sum(
        1
        for bead in beads
        if isinstance(bead, dict)
        and bead.get("issue_type") == "epic"
        and bead.get("id") != root_id
        and bead.get("status") != "closed"
    )
    asks = ask_context(asks, beads, repo)
    # A gate Archon listed but could not describe is in `unfinished_readers`
    # above whether anything was kept for it or not, so `gates_whole` is False
    # for it here too; a patch (`gates_read` None) reads no gates, and
    # `gates_whole` stays None for the entry it patches to keep (freshness.py).
    asks_incomplete = incomplete_all or bead_asks_incomplete or gates_whole is False
    if beads_read is None:
        # A build's own read of this project: what it shows is now the last
        # shown, gates and all, whether the read finished or was completed
        # from the last shown above, with whether its gates were read whole
        # remembered beside the gates it describes.
        remember_shown_asks(repo, asks, gates_whole)
    return {
        "beads": beads,
        "priority": priority,
        "due": due,
        "open_epics": epics,
        "open_ask_count": len(asks),
        "asks": asks,
        "_read_signature": read_signature,
        "_read_taken_at": read_taken_at,
        "_asks_incomplete": asks_incomplete,
        "_bead_asks_incomplete": bead_asks_incomplete,
        "_bead_asks_incomplete_epics": bead_unread_epics,
        "_gates_whole": gates_whole,
        "_incomplete_all": incomplete_all or gates_whole is False,
    }


# The Beads reads of the build running in this thread: (signature, taken at) by Beads folder, set by
# build_data as it finishes (see _rebuild).
_BUILD_READS = contextvars.ContextVar("hub_build_reads", default=None)


def page_order(priority, name):
    """A project's or an Epic section's place on the page: priority, one with none counting at P2,
    then name A to Z.
    """
    return (priority if priority is not None else 2, *name_order(name))


def counts_of(projects, runs_known=None):
    """The line at the top, counted from the project entries themselves: the projects in motion
    (one with an Epic section or a Run), the Epics that have a section, and the Runs.

    The one counting for the full build and for a quick re-read alike, so a
    patch that gives an Epic a section — or takes one away — is counted the
    same way the build that made the entries counted it. While Archon cannot
    say which Runs are going a project's or an Epic's `run_count` is None in
    the entries, and the Runs count is None with it, never 0 for Runs that
    are not known (fac-as77.24.16).
    """
    if runs_known is None:
        runs_known = all(
            project.get("run_count") is not None
            and all(epic.get("run_count") is not None for epic in project.get("epics") or [])
            for project in projects
        )
    return {
        "projects": sum(1 for project in projects if project.get("epics") or project.get("runs") or project.get("run_count")),
        "epics": sum(len(project.get("epics") or []) for project in projects),
        "runs": sum(project.get("run_count") or 0 for project in projects) if runs_known else None,
    }


def build_data(standing_projects=frozenset()):
    """The page's data: the in-motion counts and one entry per active project.

    `standing_projects` names the projects the last shown build held: a project among them
    whose questions could not be read keeps its place here, and one not among them is not
    put here by such a read (fac-as77.24.16).

    Each project's Beads and Asks are read in parallel — the reads are
    slow commands (bd, factory), not work this server does — so one
    build over every project takes a few seconds, not a few seconds a project.
    The Run lines and the places projects hold come from one read of the Runs going
    (factory_core/runs.py, going()), and how many build now from a second one, building().
    A project is listed when it has an open Epic, an Epic with a section, a Run in motion,
    an open Ask, Beads that were never read (so how many Epics are open is not known), or
    it stood on the page in the build last shown and its questions could not be read —
    by priority then name A to Z (a project with no root Bead
    counts at the P2 default). The data also carries this Mac's priority
    floor for the global section's control, and beside it the plain words switch's standing
    (`plain_words`: the PLAIN_WORDS setting where the layer has ever been shown, and None
    where it never has been on, so the page draws no switch there — plain.py alone knows
    the showing), the Run limit with how many Runs build now, as bin/run-slots counts them,
    and the project limit with how many projects hold a place, as `factory motion` counts
    them. A count Archon could not
    answer is None, shown as nothing. Beside the counts stand the providers in use
    for the panel under them: each account a running Manager last answered on or
    a going Run's current step runs on, with its usage-bar section where the
    snapshot knows it, read without waiting and without telling the app
    somebody looks (`bar_snapshot` with `wanted` false), when that usage was
    taken, and whether the Runs' providers are not known while Archon cannot
    say which Runs are going.
    """
    repos = [repo for repo in listed_repos() if os.path.isdir(repo)]
    up = managers.running()
    managers_by_project = managers_of_epics_up(repos, up)
    # The Runs going, those building now, each Manager section's latest
    # turn, and the gates are read beside the project states below, not
    # before them. Only the gates feed a project state, which waits for
    # them itself. The Run lines take their names from the Beads the project
    # states read, so they are made once both those and the Runs are here.
    # Building now is a read of its own, because going() also lists the dead
    # Runs, which hold no slot.
    with ThreadPoolExecutor(max_workers=5) as side_reads:
        runs_read = side_reads.submit(runs_reader.going, timeout=archon_timeout_seconds())
        building_read = side_reads.submit(runs_reader.building, runs_reader.find_archon(), archon_timeout_seconds())
        turns_read = side_reads.submit(latest_manager_turns, up)
        gates_read = side_reads.submit(gate_asks_by_repo)

        def state_for(repo):
            return project_state(repo, gates_read)

        with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(repos)) or 1) as pool:
            states = list(pool.map(state_for, repos))

        beads_by_project = {project_name(repo): state["beads"] for repo, state in zip(repos, states)}
        going_runs, building_runs = runs_read.result(), building_read.result()
        # places() given no Runs would ask Archon again, so it is not asked without them.
        places_held = waking.places(going=going_runs, up=up) if going_runs is not None else None
        runs_by_project, runs_known = run_lines_by_project(going_runs, beads_by_project)
        turns = turns_read.result()
    # The providers panel's accounts, from the turns and Runs already read for
    # this build: the snapshot is read without waiting, so a slow usage-bar
    # program renews what stands in the background for the next build and
    # holds this one up for nothing. Where Archon cannot say which Runs are
    # going, only the Managers' logins are in use here and the Runs' are not
    # known; a login the snapshot does not know stands with no section.
    usage_page = next(page for page in app_pages() if page["source"] == "usage-bar")
    usage_snapshot, _usage_message = bar_snapshot(usage_page, wanted=False)
    providers = {
        "in_use": providers_in_use(
            [turn.get("login") for turn in turns.values()] + current_step_logins(going_runs),
            usage_snapshot,
        ),
        "runs_not_known": not runs_known,
        "usage_taken_at": usage_snapshot.get("generatedAt") if usage_snapshot else None,
    }

    ordered = []
    bead_reads = {}
    for repo, state in zip(repos, states):
        bead_reads[beads_folder(repo)] = (state.get("_read_signature"), state.get("_read_taken_at"))
        name = project_name(repo)
        runs = runs_by_project.get(name, [])
        # An Epic section's Manager row comes from its Epic Owner alone: an Epic
        # Manager up gives the Epic a section but no row, as the page has no
        # Epic Manager section to put one in any more.
        panes = managers_by_project.get(name, [])
        held_epics = {pane["epic"] for pane in panes if pane["epic"]}
        owners = {
            pane["epic"]: manager_fact(pane["label"], turns)
            for pane in panes
            if pane["role"] == "eo"
        }
        project_asks, project_runs, epics = group_into_epics(
            state["beads"], state["asks"], runs, held_epics, owners,
            state.get("_bead_asks_incomplete_epics") or frozenset(),
            bool(state.get("_incomplete_all")),
        )
        if not runs_known:
            for epic_section in epics:
                epic_section["run_count"] = None
        # A project whose Beads were never read (`open_epics` None) is shown as not
        # known there, never left out as if nothing were open. A project only here
        # because its questions could not be read was already standing in the build
        # last shown — that is what `standing_projects` hands in — and keeps its
        # place with the words beside its number; one that was not there before
        # the failed read is not put there by it, by whichever read failed
        # (fac-as77.24.16).
        if state["open_epics"] is None or state["open_epics"] or epics or runs or state["open_ask_count"] or (name in standing_projects and state.get("_asks_incomplete")):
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
                        "run_count": len(runs) if runs_known else None,
                        "runs": project_runs,
                        "open_epics": state["open_epics"],
                        "open_ask_count": state["open_ask_count"],
                        "asks": project_asks,
                        "asks_incomplete": bool(state.get("_asks_incomplete")),
                        "gates_incomplete": state.get("_gates_whole") is False,
                        "manager": manager_fact(project_manager_pane(repo), turns),
                        "epics": epics,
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
    # The GM's row at the top, from the Managers already read for this build:
    # none running, or none that has answered yet, gives no fact and no line.
    gm_label = next((manager.label for manager in up if manager.role == "gm"), None)
    return {
        "gm": manager_fact(gm_label, turns),
        "providers": providers,
        "counts": counts_of(projects, runs_known),
        "priority_floor": priority_floor(),
        "plain_words": settings.get_value("PLAIN_WORDS") if plain_module.has_been_shown() else None,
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
