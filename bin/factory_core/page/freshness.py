"""Keeping the main screen fresh without reading everything every few seconds: a finished build is served
for a few seconds, and a project whose Beads changed is read again by itself.
"""
import copy
import os
import threading
import time
from factory_core import managers
from factory_core.page.main_screen import (
    _BUILD_READS, build_data, counts_of, group_into_epics, managers_of_epics_up, page_order, project_manager_pane,
    project_state,
)
from factory_core.page.manager_facts import latest_manager_turns, manager_fact
from factory_core.page.questions import _remember_shown_in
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


_cache = {"at": 0.0, "data": None, "refreshing": False, "generation": 0, "signatures": {}, "patches": {}, "patch_sequence": 0}


_cache_lock = threading.Lock()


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


def invalidate_cache():
    """Forgets the last build, so the next poll rebuilds instead of serving it.

    An action (an answer recorded, a priority changed) is exactly what the
    served build no longer shows, so the page must not keep reading the build
    from before it for the rest of the cache's seconds. It also raises the
    cache's generation, so a background rebuild that started before the action
    throws its result away instead of writing the pre-action build back over
    the fresh one the next poll makes.
    """
    with _cache_lock:
        _cache["data"] = None
        _cache["at"] = 0.0
        _cache["signatures"] = {}
        _cache["patches"] = {}
        _cache["generation"] += 1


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


def _patch_project_entry(projects, repo, state):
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
        if not state["open_epics"] and not state["open_asks"]:
            return
        project_asks, _project_runs, epics = group_into_epics(
            state["beads"], state["asks"], [], set(state.get("manager_epics") or ()), owners
        )
        projects.append(
            {
                "project": name,
                "priority": state["priority"],
                "due": state["due"],
                "run_count": 0,
                "runs": [],
                "open_epics": state["open_epics"],
                "open_asks": state["open_asks"],
                "asks": project_asks,
                "manager": manager_fact(project_manager_pane(repo), latest_manager_turns(), None),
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
    project_asks, project_runs, epics = group_into_epics(
        state["beads"], asks, runs, held_epics, owners
    )
    entry["priority"] = state["priority"]
    entry["due"] = state["due"]
    entry["open_epics"] = state["open_epics"]
    entry["open_asks"] = len(asks)
    entry["asks"] = project_asks
    entry["runs"] = project_runs
    entry["epics"] = epics
    if not entry["open_epics"] and not epics and not entry.get("run_count") and not asks:
        projects.remove(entry)


def _patch_and_remember(projects, repo, folder, state):
    """Patches `repo`'s entry in `projects` to `state` and notes what it now shows as last shown.

    A patch is never a build, so without this an Ask it first showed would
    be missing from the last shown an unfinished fallback read merges
    back. A project with no entry before or after shows nothing either
    way, and its store may be shared with a main checkout whose entry
    stands under another name, so only a showing (or a leaving) is
    remembered.
    """
    stood = _asks_shown_in(projects, repo) is not None
    _patch_project_entry(projects, repo, state)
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
            _patch_and_remember(patched["projects"], repo, folder, state)
            patched["projects"].sort(key=lambda entry: page_order(entry["priority"], entry["project"]))
            patched["counts"] = counts_of(patched["projects"])
            _cache["data"] = patched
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
            # patch holds the sections already standing. The turns failing
            # alone takes no Manager with it: their Epics hold as read, with
            # no Owner facts filled in.
            try:
                panes = managers_of_epics_up([repo], managers.running()).get(project_name(repo), [])
            except Exception:
                panes = None
            if panes is None:
                state["manager_epics"] = None
                state["epic_owners"] = {}
            else:
                state["manager_epics"] = {pane["epic"] for pane in panes if pane["epic"]}
                try:
                    turns = latest_manager_turns()
                except Exception:
                    turns = {}
                state["epic_owners"] = {
                    pane["epic"]: manager_fact(pane["label"], turns, None)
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


def _rebuild(generation, signatures, patch_sequence):
    """Build fresh data in the background and store it for the next poll.

    The build keeps the generation it started at; if an action invalidated
    the cache meanwhile (the generation moved), the build's data predates
    that action, so it is thrown away rather than served. The result is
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
    try:
        data = build_data()
    except Exception:
        data = None
    bead_reads = _BUILD_READS.get() or {}
    with _cache_lock:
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
                        _patch_and_remember(data["projects"], patch["repo"], patch["folder"], copy.deepcopy(patch["state"]))
                        applied = True
                    signatures[patch["folder"]] = patch["signature"]
                if applied:
                    data["projects"].sort(key=lambda entry: page_order(entry["priority"], entry["project"]))
                    data["counts"] = counts_of(data["projects"])
            _cache["data"] = data
            _cache["at"] = time.monotonic()
            _cache["signatures"] = signatures
        _cache["refreshing"] = False


def _build_into_cache_locked():
    """Builds fresh data into the cache and hands it back. The caller holds the cache lock."""
    _cache["signatures"] = _store_signatures()
    _cache["data"] = build_data()
    _cache["patches"] = {}
    _cache["at"] = time.monotonic()
    return _cache["data"]


def page_data():
    """The page's data: the last build, patched in the background for changed Beads, refreshed in the background when stale.

    The first poll builds synchronously, so the page never shows an empty
    answer; after that a poll never waits on a full build — it serves the
    last build and, when that build is older than the cache, starts the one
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
    with _cache_lock:
        if _cache["data"] is None:
            return _build_into_cache_locked()
        data = _cache["data"]
        signatures = dict(_cache["signatures"])
        generation = _cache["generation"]
    changed = _changed_bead_stores(data, signatures)
    if changed:
        _wait_for_bead_refreshes(_start_bead_refreshes(changed, generation))
    with _cache_lock:
        if _cache["data"] is None:
            return _build_into_cache_locked()
        if time.monotonic() - _cache["at"] < cache_seconds():
            return _cache["data"]
        if not _cache["refreshing"]:
            _cache["refreshing"] = True
            threading.Thread(target=_rebuild, args=(_cache["generation"], dict(_cache["signatures"]), _cache["patch_sequence"]), daemon=True).start()
        return _cache["data"]
