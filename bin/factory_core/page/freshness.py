"""Keeping the main screen fresh without reading everything every few seconds: a finished build is served
for a few seconds, and a project whose Beads changed is read again by itself.
"""
import copy
import os
import threading
import time
from datetime import datetime
from factory_core import managers
from factory_core.page.main_screen import (
    _BUILD_READS, build_data, counts_of, group_into_epics, managers_of_epics_up, page_order, project_manager_pane,
    project_state, runs_marked_waiting,
)
from factory_core.page.manager_facts import latest_manager_turns, manager_fact
from factory_core.page.questions import _remember_shown_in, last_gates_whole
from factory_core.page.reading import beads_folder, beads_signature, project_beads_with_signature
from factory_core.projects import listed_repos, project_name


def cache_seconds():
    """How long a build is served again, from HUB_CACHE_SECONDS or 5 seconds.

    Five, because the page polls every few seconds and a build now reads
    each project's Asks from the Beads it already read: that length paces
    the full rebuilds (the gates and Run reads a build waits on), while the
    background re-reads a poll starts for changed projects are what put a
    new question on the page within seconds instead of waiting out a
    minute (fac-as77.24.14).
    """
    try:
        return max(0.0, float(os.environ.get("HUB_CACHE_SECONDS", "5")))
    except ValueError:
        return 5.0


def _env_seconds(name, default):
    """The seconds the environment names under `name`, or `default` where it names none or nonsense."""
    try:
        seconds = float(os.environ.get(name, str(default)))
    except ValueError:
        return default
    return seconds if seconds >= 0 else default


def stale_after_seconds():
    """How long nobody need ask the page before the next poll waits for a fresh build instead of
    serving the last one at once, from HUB_STALE_AFTER_SECONDS or a minute (fac-as77.24.16)."""
    return _env_seconds("HUB_STALE_AFTER_SECONDS", 60.0)


def fresh_wait_seconds():
    """How long that first poll after a quiet minute waits for its build, from
    HUB_FRESH_WAIT_SECONDS or fifteen seconds, before the last build is served said to be as of
    the time it was taken (fac-as77.24.16)."""
    return _env_seconds("HUB_FRESH_WAIT_SECONDS", 15.0)


_cache = {
    "at": 0.0, "wall_at": 0.0, "data": None, "refreshing": False, "generation": 0, "signatures": {}, "patches": {},
    "patch_sequence": 0, "asked_at": 0.0, "asked_wall_at": 0.0,
    # The last stored build kept after an action invalidates the cache, with the moment it was
    # stored: the next poll waits a bounded time for a fresh build and, failing or timing out
    # on one, serves this said to be as of its taken time instead of erroring (fac-as77.24.16).
    "fallback": None, "fallback_at": 0.0, "fallback_wall_at": 0.0,
    # The generation of the last build to end and whether it stored: a poll waiting after an
    # action tells a build discarded for that action (start another) from one that failed
    # at the action's own generation (serve the fallback, do not spin) (fac-as77.24.16).
    "finished_generation": 0, "finished_ok": False,
}


_cache_lock = threading.Lock()


# The builds now running, signalled on this condition (over the cache lock) as each ends,
# however it ends: a poll that must wait for a build waits here, and never holds the lock
# across the build itself, so an answer recorded meanwhile is neither held behind it nor
# put back by it (generation, below) (fac-as77.24.16).
_build_condition = threading.Condition(_cache_lock)


# How long a poll waits for the background re-reads it started before
# serving the last build anyway: long enough for a quick project's read
# to land on that same poll, short enough that one project's slow reads
# hold a poll for at most this long (fac-as77.24.14).
_PATCH_WAIT_SECONDS = 2.0


# The changed-project re-reads now running, by (repo, Beads folder), and
# the condition signalled as each finishes. A poll that finds its project
# already re-reading waits on this condition for at most the bounded
# wait above instead of queueing behind the re-read or starting a second
# one beside it; no lock here is held across a Beads read.
_patch_condition = threading.Condition()


_patch_inflight = set()


def _without_answered(data, answered):
    """`data` with the answered Ask (project, Bead, Run) taken out, its counts and its Runs' waiting marks remade.

    The fallback an action leaves behind must not put the answered question back while the
    next poll waits for its fresh build (fac-as77.24.16). A round answered by number is
    answered whole — every question of it is recorded, the unanswered ones as left open —
    so it leaves like any other Ask, with no remainder said to wait."""
    project, bead, run = answered
    for entry in data.get("projects") or []:
        if entry.get("project") != project:
            continue
        entry["asks"] = [ask for ask in entry.get("asks") or [] if not (ask.get("bead") == bead and ask.get("run") == run)]
        for epic in entry.get("epics") or []:
            epic["asks"] = [ask for ask in epic.get("asks") or [] if not (ask.get("bead") == bead and ask.get("run") == run)]
            epic["ask_count"] = len(epic["asks"])
        left = [ask for section in [entry, *(entry.get("epics") or [])] for ask in section["asks"]]
        for section in [entry, *(entry.get("epics") or [])]:
            section["runs"] = runs_marked_waiting(section.get("runs") or [], left)
        entry["open_asks"] = len(left)
    previous_counts = data.get("counts") if isinstance(data.get("counts"), dict) else {}
    data["counts"] = counts_of(data.get("projects") or [], previous_counts.get("runs") is not None if "runs" in previous_counts else None)
    return data


def invalidate_cache(answered=None):
    """Drops the served build, so the next poll rebuilds instead of serving it.

    An action (an answer recorded, a priority changed) is exactly what the
    served build no longer shows, so the page must not keep reading the build
    from before it for the rest of the cache's seconds. It also raises the
    cache's generation, so a background rebuild that started before the action
    throws its result away instead of writing the pre-action build back over
    the fresh one the next poll makes.

    The last stored build is kept apart as the fallback: with `answered`, the
    (project, Bead, Run) whose Ask the action recorded, it is kept with that
    Ask taken out, so a poll that times out on — or fails — its fresh build
    serves the last state without putting the answered question back, said to
    be as of the time it was taken, instead of standing behind a whole build
    with no limit (fac-as77.24.16). Callers pass `answered` only where the
    action recorded its answer — a refused one recorded nothing and takes
    nothing out."""
    with _build_condition:
        if _cache["data"] is not None:
            _cache["fallback"] = copy.deepcopy(_cache["data"])
            _cache["fallback_at"] = _cache["at"]
            _cache["fallback_wall_at"] = _cache["wall_at"]
        if answered is not None and _cache["fallback"] is not None:
            _cache["fallback"] = _without_answered(copy.deepcopy(_cache["fallback"]), answered)
        _cache["data"] = None
        _cache["at"] = 0.0
        _cache["wall_at"] = 0.0
        _cache["signatures"] = {}
        _cache["patches"] = {}
        _cache["generation"] += 1


def _taken_at_words():
    """The moment a finished build was taken, as an ISO timestamp the page formats as `as of 21:55`."""
    return datetime.now().replace(microsecond=0).isoformat(timespec="seconds")


def _age_since(at, wall_at):
    """How long ago a build stored at monotonic `at` and wall `wall_at` was taken, by whichever
    clock has moved more: the monotonic clock stands still while the Mac sleeps, so a build
    from before a sleep would otherwise look newly made to the first poll after waking."""
    ages = [time.monotonic() - at if at else 0.0, time.time() - wall_at if wall_at else 0.0]
    return max(ages)


def _served(data, at, wall_at=0.0):
    """`data` as one poll hands it over: a copy carrying whether its build (stored at the
    moments `at`/`wall_at`, read under the cache lock by the caller) is older than the stale
    limit, so the screen says `as of` its taken time until a newer build comes, while the
    build stored in the cache itself is never marked for another poll."""
    served = dict(data)
    served["stale"] = bool(at or wall_at) and _age_since(at, wall_at) > stale_after_seconds()
    return served


def _store_signatures():
    """Each listed project's Beads signature as it stands now, by store folder.

    Taken before a build reads the stores: a write during the build changes
    a store's signature from the one taken, so the next poll can tell the
    built data from a store it raced — and re-read only that project. A
    store with no manifest signs None and is never told apart this way.
    """
    signatures = {}
    for repo in listed_repos():
        if os.path.isdir(repo):
            folder = beads_folder(repo)
            signatures[folder] = beads_signature(folder)
    return signatures


def _asks_shown_in(projects, repo):
    """Every Ask `projects` shows for `repo`, its Epics' sections included, or None when no entry stands for it."""
    entry = next((each for each in projects if each.get("project") == project_name(repo)), None)
    if entry is None:
        return None
    shown = list(entry.get("asks") or [])
    for epic in entry.get("epics") or []:
        shown += list(epic.get("asks") or [])
    return shown


def _patch_project_entry(projects, repo, state, runs_known=None):
    """One project's entry in `projects` brought to `state`, its gates and Runs kept.

    An entry that stands keeps its Run lines from the build that made it
    and takes the re-read project's priority, due, open Epics and Bead
    Asks under the Human gates it already showed, with its questions
    and Runs re-sorted between the project and its Epics by the
    Epic that holds each Bead — the same sorting the full build makes
    (`group_into_epics`), so a new question on an Epic with no section yet
    gives it one here, before the next full build reads its Runs and its
    Owner's facts whole; a project left with nothing open, up or running
    leaves the page. A project the re-read puts in motion for the first
    time joins it, with no Run lines until the next full build reads them.
    """
    name = project_name(repo)
    owners = dict(state.get("epic_owners") or {})
    entry = next((each for each in projects if each.get("project") == name), None)
    if entry is None:
        # `open_epics` None (no Beads read ever finished) joins as not known,
        # never left out as if no Epic were open; the Managers' Epics are the
        # empty set only here, where no entry stood to hold a section beyond
        # the questions this re-read itself shows.
        # A project joining only because a read of its questions could not finish does
        # not join: it was not on the page before that read, the served build this patch
        # applies to is what stood there, and only an entry already standing keeps its
        # place through an unfinished read (fac-as77.24.16).
        if state["open_epics"] is not None and not state["open_epics"] and not state["open_asks"]:
            return
        # The gates this entry shows are the ones the last build read; whether
        # that read was whole is remembered with them, apart from this
        # re-read's own Bead questions.
        # A joining entry shows no gates yet, so whether the last build's gates read
        # for this project finished describes them; `runs_known` is handed in by the
        # publisher from the served build's counts, where an empty page would else
        # derive "known" from no entries at all (fac-as77.24.16).
        gates_incomplete = last_gates_whole(repo) is False
        project_asks, _project_runs, epics = group_into_epics(
            state["beads"], state["asks"], [], set(state.get("manager_epics") or ()), owners,
            state.get("_bead_asks_incomplete_epics") or frozenset(), gates_incomplete,
        )
        if runs_known is None:
            runs_known = all(each.get("run_count") is not None for each in projects)
        if not runs_known:
            for epic_section in epics:
                epic_section["run_count"] = None
        projects.append(
            {
                "project": name,
                "priority": state["priority"],
                "due": state["due"],
                "run_count": 0 if runs_known else None,
                "runs": [],
                "open_epics": state["open_epics"],
                "open_asks": state["open_asks"],
                "asks": project_asks,
                "asks_incomplete": bool(state.get("_bead_asks_incomplete") or gates_incomplete),
                "gates_incomplete": gates_incomplete,
                "manager": manager_fact(project_manager_pane(repo), state.get("_manager_turns") or {}),
                "epics": epics,
            }
        )
        return
    shown = list(entry.get("asks") or [])
    for epic in entry.get("epics") or []:
        shown += list(epic.get("asks") or [])
    asks = [ask for ask in shown if ask.get("kind") == "gate"] + state["asks"]
    # The Runs the build sorted stand where it put them until the next full
    # build reads them again; held over whole, so re-sorting the questions
    # through `group_into_epics` puts each back under its Epic. Which Epics
    # have a section beyond those its Runs and questions hold is the Managers
    # running now (`manager_epics`, read with this re-read), exactly as the
    # full build decides it: a section a question alone made goes when the
    # question is answered, and one a Manager alone makes stands. Where the
    # record could not be read those Managers are not known — never read as
    # none running — so the sections already standing stay held, as a full
    # build that cannot read the record is thrown away and the last one
    # served instead.
    managers_known = state.get("manager_epics") is not None
    held_epics = (
        set(state["manager_epics"])
        if managers_known
        else {epic.get("id") for epic in entry.get("epics") or [] if epic.get("id")}
    )
    # A section the build made keeps the Owner facts it was made with, usage
    # bars and all — where its Owner still runs among the Managers just read,
    # so a row whose Owner has ended goes at this re-read, not the next full
    # build; and where the Managers are not known, as the section itself
    # stays. The re-read's fresher facts fill every other section.
    for epic in entry.get("epics") or []:
        if epic.get("id") and epic.get("manager") and (not managers_known or epic["id"] in owners):
            owners[epic["id"]] = epic["manager"]
    runs = list(entry.get("runs") or [])
    for epic in entry.get("epics") or []:
        runs += list(epic.get("runs") or [])
    runs_known = entry.get("run_count") is not None and all(
        epic.get("run_count") is not None for epic in entry.get("epics") or []
    )
    # The gates kept here are this entry's own, so whether their read finished is the
    # flag the entry was made with, apart from the merged asks_incomplete: a newer
    # build still running may already have read gates whole without landing them.
    gates_incomplete = bool(entry.get("gates_incomplete"))
    project_asks, project_runs, epics = group_into_epics(
        state["beads"], asks, runs, held_epics, owners,
        state.get("_bead_asks_incomplete_epics") or frozenset(), gates_incomplete,
    )
    if not runs_known:
        for epic_section in epics:
            epic_section["run_count"] = None
    entry["priority"] = state["priority"]
    entry["due"] = state["due"]
    entry["open_epics"] = state["open_epics"]
    entry["open_asks"] = len(asks)
    entry["asks"] = project_asks
    entry["asks_incomplete"] = bool(state.get("_bead_asks_incomplete") or gates_incomplete)
    entry["gates_incomplete"] = gates_incomplete
    entry["runs"] = project_runs
    entry["epics"] = epics
    if (
        entry["open_epics"] is not None
        and not entry["open_epics"]
        and not epics
        and not entry.get("runs")
        and entry.get("run_count") is not None
        and not entry.get("run_count")
        and not asks
        and not entry.get("asks_incomplete")
    ):
        projects.remove(entry)


def _patch_and_remember(projects, repo, folder, state, runs_known=None):
    """Patches `repo`'s entry in `projects` to `state` and notes what it now shows as last shown.

    A patch is never a build, so without this an Ask it first showed would
    be missing from the last shown an unfinished fallback read merges
    back. A project with no entry before or after shows nothing either
    way, and its store may be shared with a main checkout whose entry
    stands under another name, so only a showing (or a leaving) is
    remembered.
    """
    stood = _asks_shown_in(projects, repo) is not None
    _patch_project_entry(projects, repo, state, runs_known)
    shown = _asks_shown_in(projects, repo)
    if shown is not None or stood:
        _remember_shown_in(folder, shown or [])


def _changed_bead_stores(data, signatures):
    """Each listed project whose Beads changed since `signatures`, as (repo, folder, signature).

    The signature is the store's Dolt manifest contents as they stand at
    the check, taken before any re-read of that store: a write during the
    re-read moves the manifest past it, so the next poll tells the patched
    data from the store it raced and re-reads the project again. A store
    with no manifest signs None and is never told apart this way, so it
    is read only by full builds, as before.
    """
    if not isinstance(data, dict) or not isinstance(data.get("projects"), list):
        return []
    changed = []
    for repo in listed_repos():
        if not os.path.isdir(repo):
            continue
        folder = beads_folder(repo)
        signature = beads_signature(folder)
        if signature is not None and signatures.get(folder) != signature:
            changed.append((repo, folder, signature))
    return changed


def _publish_bead_patch(repo, folder, signature, generation, state, read_taken_at):
    """One re-read project's patch published into the served build, its gates kept.

    The patch is applied to a copy of the build served now, so a patch
    another project published meanwhile rides along, and the copy replaces
    it under the cache lock. Two refusals keep a stale read from standing
    in for fresher data: the cache's generation must still be the one the
    re-read started at (an action invalidated the cache since, so the
    fresh build the next poll makes already shows that action whole), and
    the store's signature must still be the one taken before the read (a
    write landed during it, so this read predates that write and the next
    poll re-reads the project instead). A project whose Beads could not be
    read (`state` None) takes only the signature: it is left as the served
    build shows it and is not retried until its store changes again.

    The patch is also kept, numbered, beside the build it patched: a
    background rebuild that started before the patch publishes a build
    whose read of this project may predate the patch, and it reapplies
    every patch numbered since it started (see _rebuild) instead of
    overwriting an Ask the page already showed.
    """
    if signature is not None and beads_signature(folder) != signature:
        return
    with _cache_lock:
        if _cache["generation"] != generation or _cache["data"] is None:
            return
        if state is not None:
            data = _cache["data"]
            if not isinstance(data, dict) or not isinstance(data.get("projects"), list):
                return
            patched = copy.deepcopy(data)
            previous_counts = data.get("counts") if isinstance(data.get("counts"), dict) else None
            runs_known = previous_counts.get("runs") is not None if previous_counts and "runs" in previous_counts else None
            _patch_and_remember(patched["projects"], repo, folder, state, runs_known)
            patched["projects"].sort(key=lambda entry: page_order(entry["priority"], entry["project"]))
            patched["counts"] = counts_of(patched["projects"], runs_known)
            _cache["data"] = patched
            _cache["fallback"] = patched
            _cache["fallback_at"] = _cache["at"]
            _cache["fallback_wall_at"] = _cache["wall_at"]
        _cache["patch_sequence"] += 1
        _cache["patches"][(repo, folder)] = {
            "repo": repo,
            "folder": folder,
            "signature": signature,
            "taken_at": read_taken_at,
            "state": copy.deepcopy(state) if state is not None else None,
            "sequence": _cache["patch_sequence"],
        }
        figured = dict(_cache["signatures"])
        figured[folder] = signature
        _cache["signatures"] = figured


def _refresh_changed_project(repo, folder, signature, generation):
    """Re-reads one changed project's Beads in the background and publishes the patch.

    Its Bead Asks, priority, due and open Epics are read fresh; the Human
    gates the project already shows ride along untouched in
    _patch_project_entry, because they come from Archon's queue, not its
    Beads, and the next full build reads them again. What
    this buys is the page's lag: a new Bead Ask reaches the page by
    re-reading its one project, instead of waiting out the cache, a build
    racing it, and the poll after that (fac-as77.24.14). Finishing removes
    the project from the in-flight set and wakes any poll waiting the
    bounded wait for it, whether the read landed or not.
    """
    read_signature, read_taken_at = signature, None
    try:
        beads, read_signature, read_taken_at = project_beads_with_signature(repo)
        state = None if beads is None else project_state(repo, None, beads)
        if state is not None:
            # This project's Managers of Epics now: their Epics hold a section
            # in this re-read as in a build, and an Owner among them gives a
            # section this re-read is the first to show its facts — the build's
            # sections keep the facts they were made with
            # (`_patch_project_entry`), and the next full build reads every
            # section's whole. Where the record cannot be read the Managers
            # are not known: `manager_epics` stays None, apart from the empty
            # set a readable record answering "none running" gives, and the
            # patch holds the sections already standing. One read of the
            # running Managers gives both their Epics and their latest turns:
            # a second read of the record could fail where the first
            # answered, and drop a patch the first had already made (fac-as77.24.16).
            try:
                running = managers.running()
                panes = managers_of_epics_up([repo], running).get(project_name(repo), [])
            except Exception:
                running, panes = None, None
            if panes is None:
                state["manager_epics"] = None
                state["epic_owners"] = {}
                state["_manager_turns"] = {}
            else:
                state["manager_epics"] = {pane["epic"] for pane in panes if pane["epic"]}
                turns = latest_manager_turns(running)
                state["_manager_turns"] = turns
                state["epic_owners"] = {
                    pane["epic"]: manager_fact(pane["label"], turns)
                    for pane in panes
                    if pane["role"] == "eo"
                }
    except Exception:
        state = None
    try:
        _publish_bead_patch(repo, folder, read_signature, generation, state, read_taken_at)
    except Exception:
        pass
    finally:
        with _patch_condition:
            _patch_inflight.discard((repo, folder))
            _patch_condition.notify_all()


def _start_bead_refreshes(changed, generation):
    """A background re-read started for each changed project not already re-reading.

    Returns the (repo, folder) keys the poll waits the bounded wait on:
    the ones it started and any it found already running from an earlier
    poll, whose patch lands the same way when it finishes.
    """
    keys = []
    to_start = []
    with _patch_condition:
        for repo, folder, signature in changed:
            key = (repo, folder)
            keys.append(key)
            if key not in _patch_inflight:
                _patch_inflight.add(key)
                to_start.append((repo, folder, signature))
    for repo, folder, signature in to_start:
        try:
            threading.Thread(target=_refresh_changed_project, args=(repo, folder, signature, generation), daemon=True).start()
        except RuntimeError:
            with _patch_condition:
                _patch_inflight.discard((repo, folder))
                _patch_condition.notify_all()
    return keys


def _wait_for_bead_refreshes(keys):
    """Waits for the named re-reads, at most _PATCH_WAIT_SECONDS however slow they run.

    A re-read still running when the wait ends keeps running and publishes
    its patch when it finishes, so the next poll shows it; nothing here
    holds a lock across a Beads read, so later polls answer within the
    same bound instead of queueing behind the slowest project.
    """
    deadline = time.monotonic() + _PATCH_WAIT_SECONDS
    with _patch_condition:
        while any(key in _patch_inflight for key in keys):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            _patch_condition.wait(timeout=remaining)


def _standing_projects():
    """The names of the projects the last shown build held (the caller holds the cache
    condition): the served build where one stands, else the kept fallback behind an
    action (fac-as77.24.16)."""
    shown = _cache["data"] if _cache["data"] is not None else _cache["fallback"]
    if not isinstance(shown, dict):
        return frozenset()
    return frozenset(e.get("project") for e in shown.get("projects") or [] if isinstance(e, dict) and e.get("project"))


def _rebuild(generation, signatures, patch_sequence, standing_projects):
    """Build fresh data in the background and store it for the next poll.

    The build keeps the generation it started at; if an action invalidated
    the cache meanwhile (the generation moved), the build's data predates
    that action, so it is thrown away rather than served. However the build
    ends — stored, thrown away, or raised — the claim to be rebuilding is
    cleared and every waiter woken as it goes, so the next build may start.
    The result is
    stored with the signature each project was read at in this build,
    except for what a background patch published since the build started:
    a patch numbered after `patch_sequence` is reapplied to the fresh
    build, gates and Runs kept from it, and the store takes the patch's
    signature, so the next poll re-reads that project as before. The build
    may have read that project before the Ask the patch shows landed, so
    storing the build whole would take a shown Ask off the page until a
    re-read put it back — and a half-typed answer under it would go with
    it. A patch is set aside only when this build read its project after
    the patch did — at the patch's own signature, or with a signature
    taken later than the patch's read, so the build's read already holds
    the patch's write or a later one — and then the build's signature
    stands. A further write after the patch's read does not by itself set
    the patch aside: the build may hold only its earlier read, and keeping
    the patch's signature leaves the next poll to re-read the project
    either way. A write that landed while the build read its projects and
    no patch has shown yet still differs from the stored signatures, so
    the next poll starts its background re-read as before.
    """
    _BUILD_READS.set(None)
    # The taken time is when this build's reads began, not when a slow one ends:
    # Managers and Beads are read at its start, however long its slowest listing runs.
    taken_at = _taken_at_words()
    try:
        data = build_data(standing_projects)
    except Exception:
        data = None
    bead_reads = _BUILD_READS.get() or {}
    stored = False
    with _build_condition:
        try:
            if data is not None and _cache["generation"] == generation:
                if isinstance(data, dict) and isinstance(data.get("projects"), list):
                    signatures = dict(signatures)
                    for folder, (read_signature, _taken_at) in bead_reads.items():
                        if read_signature is not None:
                            signatures[folder] = read_signature
                    fresh = [patch for patch in _cache["patches"].values() if patch["sequence"] > patch_sequence]
                    fresh.sort(key=lambda patch: patch["sequence"])
                    applied = False
                    for patch in fresh:
                        build_signature, build_taken_at = bead_reads.get(patch["folder"], (None, None))
                        patch_taken_at = patch.get("taken_at")
                        read_at_patch_state = (
                            patch["signature"] is not None
                            and build_signature is not None
                            and build_signature == patch["signature"]
                        )
                        read_after_patch = (
                            build_taken_at is not None
                            and patch_taken_at is not None
                            and build_taken_at > patch_taken_at
                        )
                        if read_at_patch_state or read_after_patch:
                            if build_signature is not None:
                                signatures[patch["folder"]] = build_signature
                            continue
                        if patch["state"] is not None:
                            _patch_and_remember(data["projects"], patch["repo"], patch["folder"], copy.deepcopy(patch["state"]), data["counts"]["runs"] is not None)
                            applied = True
                        signatures[patch["folder"]] = patch["signature"]
                    if applied:
                        data["projects"].sort(key=lambda entry: page_order(entry["priority"], entry["project"]))
                        data["counts"] = counts_of(data["projects"], data["counts"]["runs"] is not None)
                if isinstance(data, dict):
                    data["built_at"] = taken_at
                _cache["data"] = data
                _cache["at"] = time.monotonic()
                _cache["wall_at"] = time.time()
                _cache["fallback"] = data
                _cache["fallback_at"] = _cache["at"]
                _cache["fallback_wall_at"] = _cache["wall_at"]
                _cache["signatures"] = signatures
                stored = True
        finally:
            _cache["finished_generation"] = generation
            _cache["finished_ok"] = stored
            _cache["refreshing"] = False
            _build_condition.notify_all()


def _start_rebuild_locked():
    """Starts the one background rebuild, the caller holding the cache condition and claiming
    `refreshing` for it, and returns whether it started. A start that cannot be made clears
    the claim and wakes anyone waiting on it, so the next poll may start one instead."""
    _cache["refreshing"] = True
    try:
        threading.Thread(
            target=_rebuild,
            args=(_cache["generation"], dict(_cache["signatures"]), _cache["patch_sequence"], _standing_projects()),
            daemon=True,
        ).start()
    except RuntimeError:
        _cache["refreshing"] = False
        _build_condition.notify_all()
        return False
    return True


def _build_sync():
    """Builds fresh data in this thread and stores it, the caller holding the `refreshing`
    claim (see `_ensure_data`), and hands the stored build back.

    The build runs holding no lock, so an answer recorded while it runs neither waits
    behind it nor is put back by it: the generation it started at is checked as it
    stores, and an action that invalidated the cache meanwhile makes it build again
    rather than serve what predates that action. A build that raises clears the claim
    and wakes the polls waiting for it, so the next one may try in its place."""
    _BUILD_READS.set(None)
    attempted_generation, stored = None, False
    try:
        while True:
            with _build_condition:
                generation = _cache["generation"]
                standing_projects = _standing_projects()
            attempted_generation = generation
            signatures = _store_signatures()
            taken_at = _taken_at_words()
            data = build_data(standing_projects)
            with _build_condition:
                if _cache["generation"] != generation:
                    continue
                if isinstance(data, dict):
                    data["built_at"] = taken_at
                _cache["data"] = data
                _cache["signatures"] = signatures
                _cache["patches"] = {}
                _cache["at"] = time.monotonic()
                _cache["wall_at"] = time.time()
                _cache["fallback"] = data
                _cache["fallback_at"] = _cache["at"]
                _cache["fallback_wall_at"] = _cache["wall_at"]
                stored = True
                return data
    finally:
        # Every way out — stored, raised at any point including taking the
        # signatures before the build, or thrown away for a newer generation
        # and rebuilt — clears the claim and wakes the polls waiting on it,
        # so no failure can leave them waiting for ever (fac-as77.24.16).
        with _build_condition:
            if attempted_generation is not None:
                _cache["finished_generation"] = attempted_generation
                _cache["finished_ok"] = stored
            _cache["refreshing"] = False
            _build_condition.notify_all()


def _ensure_data():
    """The stored build, making one outside the lock where none stands.

    One poll builds while the rest wait on the condition for it; a build that ends in
    failure wakes them, and one of them becomes the next builder."""
    while True:
        with _build_condition:
            if _cache["data"] is not None:
                return _cache["data"]
            if not _cache["refreshing"]:
                _cache["refreshing"] = True
                break
            _build_condition.wait()
    return _build_sync()


def _await_fresh_data(deadline, newer_than=None):
    """A fresh build waited for until `deadline` (monotonic), or None.

    One background rebuild is started (or the one already running awaited) and this poll
    waits on the condition for it, holding no lock across the wait: a build that lands is
    handed back, and one still running at the deadline (or failed at the current
    generation, below) answers None, for the caller to serve the fallback said to be as
    of its taken time. Where `newer_than` is given (the first poll after a quiet minute),
    a build stored by then does not count, however fresh it looks: the poll waits for a
    newer one though the old stands.
    A build thrown away because an action moved the generation on while it ran is
    followed by a fresh one inside the same wait; a build that failed at the current
    generation ends the wait at once, so a failing build is not restarted in a spin
    inside the same poll (fac-as77.24.16)."""
    with _build_condition:
        awaited_a_finish = False
        while True:
            if _cache["data"] is not None and (newer_than is None or _cache["at"] > newer_than):
                return _cache["data"]
            if not _cache["refreshing"]:
                # A finish this wait itself awaited that failed at the current
                # generation ends it; a failure recorded before this wait began
                # (an earlier poll's) does not: this poll tries once itself.
                if awaited_a_finish and _cache["finished_generation"] >= _cache["generation"] and not _cache["finished_ok"]:
                    return None
                if deadline - time.monotonic() <= 0:
                    return None
                if not _start_rebuild_locked():
                    return None
                awaited_a_finish = False
            while _cache["refreshing"]:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                _build_condition.wait(timeout=remaining)
            awaited_a_finish = True


def _fallback_served():
    """The fallback build as one poll hands it over, or None where no build was ever stored.
    The caller holds the cache condition. Always stale: the kept state is known out of date
    whatever its age, because an action has just replaced it and this poll has already waited
    its full time for the newer one (fac-as77.24.16)."""
    if _cache["fallback"] is None:
        return None
    served = _served(_cache["fallback"], _cache["fallback_at"], _cache["fallback_wall_at"])
    served["stale"] = True
    return served


def _waited_served(deadline, newer_than=None):
    """The one bounded wait a poll makes for a fresh build, as it hands the answer over.

    Shared by the poll an action dropped the served build from under while its patches ran
    and by the first poll after a quiet minute (`newer_than` its start): the fresh build
    where one lands by the deadline, otherwise the kept last state, always said to be as
    of its taken time whatever its age, and None only where no build was ever stored —
    the first poll, which then builds synchronously as it always did. A build that fails
    or hangs therefore ends the same way on every path (fac-as77.24.16)."""
    data = _await_fresh_data(deadline, newer_than)
    with _build_condition:
        if data is not None and _cache["data"] is data:
            return _served(data, _cache["at"], _cache["wall_at"])
        if _cache["data"] is not None and (newer_than is None or _cache["at"] > newer_than):
            return _served(_cache["data"], _cache["at"], _cache["wall_at"])
        return _fallback_served()


def page_data():
    """The page's data: the last build, patched in the background for changed Beads, refreshed in the background when stale.

    The first poll builds synchronously, so the page never shows an empty
    answer. After that a poll serves the last build at once and refreshes
    it in the background — except the first poll after nobody asked for
    longer than the stale limit (a minute): that one waits for the new
    build, for at most the fresh wait (fifteen seconds), because the
    state it would serve at once may be minutes old. If the build is not
    ready by then, the last build is served said to be as of the time it
    was taken, until a poll brings the new one; a build that keeps
    failing or hanging shows its age the same way, while a poll that
    follows one within seconds never waits beyond the patch wait below.
    After an action drops the served build, the next poll waits that same
    bounded fresh wait for its replacement and otherwise serves the last
    state kept behind it (an answered Ask taken out), said to be as of its
    taken time whatever its age, so no poll waits on a whole build without
    limit and none errors where that build fails (fac-as77.24.16).
    When that build is older than the cache a poll starts the one
    background rebuild every later poll then also serves from. Before
    serving, a poll compares each listed store's signature against the
    served build's and, where one moved — a question asked, an answer
    recorded — starts a background re-read of only that project, each
    changed project in its own thread. The poll waits at most
    _PATCH_WAIT_SECONDS for those re-reads, then serves the last build
    with whatever patches landed in the wait: a re-read still running at
    the end of the wait publishes its patch when it finishes, so the next
    poll shows it, however far the background rebuild still has to go —
    and when that rebuild does finish, it reapplies the patches
    published since it started instead of overwriting them (see
    _rebuild), so a question a patch showed stays shown.
    One project's slow reads therefore delay a poll by at most that wait
    and never delay another project's patch, which publishes as soon as
    its own read finishes (fac-as77.24.14).
    """
    with _build_condition:
        now = time.monotonic()
        wall_now = time.time()
        quiet_for = _age_since(_cache["asked_at"], _cache["asked_wall_at"]) if _cache["asked_at"] else 0.0
        _cache["asked_at"] = now
        _cache["asked_wall_at"] = wall_now
    poll_started_at = now
    idle_stale = quiet_for > stale_after_seconds()
    with _build_condition:
        has_fallback = _cache["data"] is None and _cache["fallback"] is not None
    if has_fallback:
        # An action dropped the served build: wait, bounded by the fresh wait
        # for this poll whole, for the build that must remake it; a timeout or
        # a failure serves the last state (the answered Ask taken out) said to
        # be as of its taken time whatever its age, instead of waiting on a
        # whole build without limit or erroring where it fails (fac-as77.24.16).
        data = _await_fresh_data(poll_started_at + fresh_wait_seconds())
        if data is None:
            with _build_condition:
                served = _fallback_served()
            if served is not None:
                return served
            data = _ensure_data()
    else:
        data = _ensure_data()
    with _build_condition:
        signatures = dict(_cache["signatures"])
        generation = _cache["generation"]
    changed = _changed_bead_stores(data, signatures)
    if changed:
        _wait_for_bead_refreshes(_start_bead_refreshes(changed, generation))
    with _build_condition:
        if _cache["data"] is not None:
            # A build that landed during this poll (stored after it began, as the
            # post-action wait above may just have awaited) is the fresh one asked
            # for: starting another here would build twice in one poll. Nobody
            # asked for over a minute, though, and the build standing is from
            # before this poll began: fall through to the shared bounded wait for
            # a newer one, which also serves the kept state where it times out,
            # fails, or an action dropped the build while the patches ran.
            if not (idle_stale and _cache["at"] <= poll_started_at):
                if time.monotonic() - _cache["at"] >= cache_seconds() and not _cache["refreshing"]:
                    _start_rebuild_locked()
                return _served(_cache["data"], _cache["at"], _cache["wall_at"])
    served = _waited_served(poll_started_at + fresh_wait_seconds(), poll_started_at if idle_stale else None)
    if served is not None:
        return served
    data = _ensure_data()
    with _build_condition:
        return _served(data, _cache["at"], _cache["wall_at"])
