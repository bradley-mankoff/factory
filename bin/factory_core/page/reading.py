"""What the page reads for itself: a project's Beads, once for as long as its store stands unchanged,
and the small readings every part of the page shares.
"""
import json
import os
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor, wait
from factory_core import settings
from factory_core.projects import is_root_bead, listed_repos, main_checkout, project_name
from factory_core.reads import _deadline_seconds_from_env, bd_folder, run_bounded, text_or_none


# How many of the slow outside reads, and of a global go's Notice-leavings, run
# at once: enough to overlap the waits, few enough not to crowd the Mac. Sixteen
# because a build's reads are process waits, and at sixteen a warm build under
# load measured seconds faster than at eight (fac-as77.24.14).
PARALLEL_LIMIT = 16


BD_TIMEOUT_DEFAULT_SECONDS = 30.0


def bd_timeout_seconds():
    """How long one bd call this server makes itself may run, from HUB_BD_TIMEOUT_SECONDS or 30 seconds.

    Thirty seconds for one read: a bd list under contention has been seen
    running for minutes, and a read that long holds a build, a patch or
    the action that sent it with nothing answering. The limit is cut
    short in tests through the environment, as the cache length is.
    This server bounds only the bd calls it makes itself through run_json. The reads
    bin/factory makes for it carry bin/factory's own asks limits — one
    read at most 120 seconds, the whole command at most 120 seconds
    naming one project or 300 seconds over every project — and this
    server adds no limit of its own to them (fac-as77.141, fac-as77.24.14).
    """
    try:
        seconds = float(os.environ.get("HUB_BD_TIMEOUT_SECONDS", str(BD_TIMEOUT_DEFAULT_SECONDS)))
    except ValueError:
        return BD_TIMEOUT_DEFAULT_SECONDS
    return seconds if seconds > 0 else BD_TIMEOUT_DEFAULT_SECONDS


ARCHON_TIMEOUT_DEFAULT_SECONDS = 60.0


def archon_timeout_seconds():
    """How long one Archon listing for how many Runs build now, and for which Runs are going, may run, from
    HUB_ARCHON_TIMEOUT_SECONDS or 60 seconds.

    Sixty, as bin/run-slots gives the same listing (factory_core/runs.py, building()): a listing that has not
    answered in that time would hold the build it rides on, so what that listing would have said is not
    known, shown as nothing, rather than late. The limit is cut short in tests through the environment, as
    the bd timeout above is.
    """
    return _deadline_seconds_from_env("HUB_ARCHON_TIMEOUT_SECONDS", ARCHON_TIMEOUT_DEFAULT_SECONDS)


def run_json(argv, cwd=None):
    """A command's JSON answer, or None when it could not answer.

    A read that fails — herdr not answering, bd refusing a project — is no
    answer, never an empty list the caller mistakes for one: a broken
    project contributes nothing and hides nothing else. A bd read of this
    server's own is cut off at bd_timeout_seconds(): the bounded runner ends
    the bd process it started when the limit passes, and the cut-off read
    answers None, a read that could not answer, like any other failure.
    """
    answer, complete, _stderr = run_json_partial(argv, cwd)
    return answer if complete else None


def run_json_partial(argv, cwd=None, timeout=None, env=None):
    """A command's JSON answer with whether it finished: (answer or None, complete, stderr).

    `factory asks --project` can fail a read inside it and still print every
    question it did read, exiting nonzero with that list on its standard
    output (fac-as77.141.6): throwing the output away for the exit code would
    turn a partial read into no questions at all, so the printed answer is
    handed back beside the truth that the read did not finish, and the caller
    keeps the last Asks it showed beside what was printed. An answer that
    cannot be read at all — the command would not run, was cut off, or
    printed no JSON — hands back (None, False, stderr): nothing was read.
    The command's standard error rides along for the one caller that reads
    it: the bulk gates read names each reader repo whose gates read did not
    finish there (fac-as77.24.14). `timeout`, where a caller names the page's
    own limit for a read that reaches Archon (the gates and fallback reads
    through bin/factory, fac-as77.24.16), cuts the command off at it through
    the one bounded runner; the limits inside bin/factory asks themselves
    stand as they are for everybody else who calls it. `env` overrides stand
    in the environment the command runs under, whole values for the names
    given: the gates and fallback reads hand bin/factory asks the page's
    limit through the FACTORY_ASKS_* names it already reads, so the command
    ends its own Archon reads at that limit — reaping them itself — ahead
    of this runner's backstop, which would kill it outright and orphan
    the Archon read under it with no limit at all (fac-as77.24.16).
    """
    if timeout is None and argv and argv[0] == "bd":
        timeout = bd_timeout_seconds()
    try:
        result = run_bounded(
            argv, cwd=cwd or bd_folder(argv), default_timeout=timeout,
            env={**os.environ, **env} if env else None,
        )
    except OSError:
        return None, False, ""
    if result is None:
        return None, False, ""
    try:
        answer = json.loads(result.stdout)
    except json.JSONDecodeError:
        return None, False, result.stderr or ""
    return answer, result.returncode == 0, result.stderr or ""


def name_order(name):
    """A project name's place A to Z, ignoring case, for the page's order.

    The folded name stands first, so a capitalised name stands by its
    letter among the lowercase names rather than ahead of every one of
    them; the name as it stands breaks a folding tie, so two names that
    fold alike still order the same way on every build.
    """
    return (name.casefold(), name)


def repo_named(project):
    """The repo on this Mac's project list with this project's name, or None when no folder there has it."""
    return next((each for each in listed_repos() if project_name(each) == project), None)


def beads_folder(repo):
    """The .beads folder holding this repo's Beads store.

    A linked worktree's own .beads holds no store — bd reads and writes
    the main checkout's — so a folder whose .git is a file resolves to its
    main checkout's. Anything else is the repo's own folder.
    """
    main = main_checkout(repo) if os.path.isfile(os.path.join(repo, ".git")) else repo
    return os.path.join(main, ".beads")


def beads_signature(folder):
    """What names the state of a Beads store: its Dolt manifests' contents.

    Embedded Dolt keeps one noms manifest per store under .beads, naming
    the store's root. Reading the store leaves a manifest's bytes
    untouched (bd rewrites its journal on open, which is why file times
    and sizes cannot name the state), while every write — a comment, a
    label, a priority — lands a new root and new manifest bytes. The
    signature is those bytes, taken before a read: a write during the
    read changes the manifest after it was taken, so the next build
    reads the project again rather than serving the read it raced.
    A folder with no manifest — a store this server does not know how
    to name — answers None, and the caller simply reads every time.
    """
    found = []
    for root, _dirs, files in os.walk(folder):
        if "manifest" in files and os.path.basename(root) == "noms":
            try:
                with open(os.path.join(root, "manifest"), "rb") as handle:
                    found.append((os.path.relpath(root, folder), handle.read()))
            except OSError:
                return None
    return tuple(sorted(found)) if found else None


# The last Beads read per store folder, by the signature taken before it:
# a build re-reads only the projects whose store changed since their last
# read, which is what lets a build under load finish in seconds — the
# reads that remain are the changed projects' and the gates'
# (fac-as77.24.14). Holds brief Beads rows only, never a failed read, each
# with the signature it was read at and the moment that signature was
# taken — the two facts a finishing rebuild compares a patch
# against to tell whether its own read of the project came before or after
# the patch's read (see _rebuild).
_BEADS_CACHE = {}


_BEADS_CACHE_LOCK = threading.Lock()


def project_beads_with_signature(repo):
    """A project's Beads as data with the signature they were read at: (Beads or None, signature, taken at).

    None, not [], is the unreadable project: with no Beads read this build
    cannot name the project's open Asks from them, so its caller falls back
    to asking bin/factory for the Asks the way the page always did, rather
    than showing a project with no Asks because one read failed. The read
    is the flat, brief one: it keeps every field the page reads — identity,
    labels, parent, priority, due, status, title — and leaves the long
    free-form text behind, which only a spec-review Ask's Spec needs and
    ask_context fetches for that one Bead alone (fac-as77.24.14).

    A store whose signature is unchanged since its last read in this
    server answers that read again, with that read's signature and taking
    moment: no write landed in it, so it holds the same Beads. Callers read
    the rows but never change them.
    """
    folder = beads_folder(repo)
    signature = beads_signature(folder)
    taken_at = time.monotonic()
    if signature is not None:
        with _BEADS_CACHE_LOCK:
            cached = _BEADS_CACHE.get(folder)
        if cached is not None and cached[0] == signature:
            return cached[2], cached[0], cached[1]
    beads = run_json(["bd", "-C", repo, "list", "--all", "--json", "--limit", "0", "--flat", "--brief"])
    if not isinstance(beads, list):
        return None, signature, taken_at
    if signature is not None:
        with _BEADS_CACHE_LOCK:
            _BEADS_CACHE[folder] = (signature, taken_at, beads)
    return beads, signature, taken_at


# The reads of one Bead, running or done, by store folder: the signature they were asked at, and each by its
# words. A changed store starts its folder's reads anew, so none outlives the Beads it was read from. A read
# is put here as it starts, not when it ends: a full build and a changed project's patch often ask the same
# at once, and a read of the old store that ends late then has nowhere to push a newer one out.
_BEAD_READS = {}


def read_of_a_bead(repo, *args):
    """What `bd <args> --json` lists about one Bead, or None when bd could not answer.

    It is read again only once the store's signature moved, because a picture of the page asks for every
    open question's comments and every Spec to review, and nearly always nothing changed. Whoever asks while
    that read runs waits for its answer, or its failure. A failed read is not kept. Callers never change
    what they are given: bd's own answer, each comment's id included.
    """
    folder = beads_folder(repo)
    signature = beads_signature(folder)
    own = Future()
    with _BEADS_CACHE_LOCK:
        read_at, reads = _BEAD_READS.get(folder, (None, {}))
        if signature is None or read_at != signature:
            reads = {}
            if signature is not None:
                _BEAD_READS[folder] = (signature, reads)
        read = reads.setdefault(args, own)
    if read is not own:
        return read.result()
    answer = None
    try:
        listed = run_json(["bd", "-C", repo, *args, "--json"])
        answer = listed if isinstance(listed, list) else None
    finally:
        if answer is None:
            with _BEADS_CACHE_LOCK:
                del reads[args]
        own.set_result(answer)
    return answer


def project_beads(repo):
    """A project's Beads as data, or None when bd cannot read them (project_beads_with_signature)."""
    beads, _signature, _taken_at = project_beads_with_signature(repo)
    return beads


def last_successful_beads(repo):
    """The Beads of a project's last read that finished, or None when none ever did.

    None, not [], is no read finished: a store a finished read answered
    with no Beads holds [], and the two must not be read as one another.

    The cache above holds only finished reads, signature and all, and a
    failed read never replaces the entry it could not match, so this is
    the last successful read however old its signature now is. A build
    whose own read of the project could not finish stands its priority,
    due date, open-Epic count, an Epic section's name and a
    landing Ask's closed Beads and branch from this read, instead of
    from no Beads at all (fac-as77.24.14). Which questions are open is
    never taken from it: that still comes from the fallback read alone.
    """
    with _BEADS_CACHE_LOCK:
        cached = _BEADS_CACHE.get(beads_folder(repo))
    return cached[2] if cached is not None else None


# Kept for as long as the server runs, because a read outlives the answer that stopped waiting for it.
_READERS = ThreadPoolExecutor(max_workers=PARALLEL_LIMIT)


# The read last started for each project by beads_of_projects, by the project's folder.
# _BEADS_CACHE_LOCK guards it too.
_READS_STARTED = {}


def beads_of_projects(projects, wait_seconds=2.0):
    """Each listed project's Beads by its name, waiting so long at most, for a screen that must open while bd hangs.

    A read that takes longer goes on, and later calls wait on that one instead of starting another. Until
    it ends, as after one that failed, the project has the Beads of its last read that finished, or none.
    """
    repos = {project: repo for project in projects if (repo := repo_named(project))}
    with _BEADS_CACHE_LOCK:
        for repo in repos.values():
            if repo not in _READS_STARTED or _READS_STARTED[repo].done():
                _READS_STARTED[repo] = _READERS.submit(project_beads, repo)
        reads = {project: _READS_STARTED[repo] for project, repo in repos.items()}
    wait(reads.values(), timeout=wait_seconds)
    found = {project: read.result() if read.done() else None for project, read in reads.items()}
    return {project: (last_successful_beads(repos[project]) or []) if beads is None else beads for project, beads in found.items()}


def earliest_root_bead(beads):
    """A project's root Bead among Beads already read, or None when none is the root.

    The pick is bin/factory's own: is_root_bead — the Epic carrying the
    `project-root` label with no parent, never a labelled Bead hanging under
    another one or a labelled Bead of another type — and the earliest such
    Bead wins, the sort root_beads makes, so the page's order and
    shown priority, the priority write below and `factory roadmap` (through
    project_roadmap, which a go reads) all name the one root Bead.
    Filtering the Beads this build already read keeps the pick to that one
    read instead of asking bd again for every project.
    """
    roots = [bead for bead in beads if is_root_bead(bead)]
    if not roots:
        return None
    roots.sort(key=lambda bead: str(bead.get("created_at", "")))
    return roots[0]


def closed_beads_under(beads, epic_id):
    """An Epic's closed Beads, one {id, title} each, earliest made first (fac-ook.13).

    The Beads made from an Epic's Spec hang directly under it, so a closed Bead
    counts here exactly when its parent is the Epic the Ask sits on: an open
    sibling is work not done, a closed Bead elsewhere is another Epic's work,
    and a Bead under one of these Beads is that Bead's own work, not the Epic's.
    A Bead with no title rides along under its id, the way an Epic section
    whose Epic cannot be read is headed by its id. Earliest made first — the order
    the Beads were built in — rather than bd's list order, which closing a
    Bead can shuffle between builds.
    """
    closed = []
    for bead in beads:
        if not isinstance(bead, dict) or bead.get("parent") != epic_id:
            continue
        if bead.get("status") != "closed" or bead.get("id") == epic_id:
            continue
        bead_id = text_or_none(bead.get("id"))
        if bead_id is None:
            continue
        created = bead.get("created_at")
        entry = {"id": bead_id, "title": text_or_none(bead.get("title")) or bead_id}
        closed.append((created if isinstance(created, str) else "", bead_id, entry))
    closed.sort(key=lambda item: (item[0], item[1]))
    return [entry for _created, _id, entry in closed]


def profile_value(key):
    """One value from the Factory Profile, through the settings list.

    FACTORY_SETTINGS is the one module that reads the Profile
    (fac-as77.145.2): the value it returns is what a shell sourcing the file
    would leave — the last line naming the key wins, as `factory floor` and
    the roadmap have always read it — and a mistyped value, or a Profile the
    shell cannot read, gives the setting's last good value instead. None
    stands for no value of the key's own: a key the list does not hold, and
    a value standing at the setting's default because no line names a
    different one, so each caller's own default stands as it did (the
    library under a moved Archon home included). $HOME in a quoted value,
    which a shell would not expand, is still read as this home.
    """
    home = os.path.expanduser("~")
    try:
        setting = settings.entry(key)
    except settings.Refused:
        return None
    value = settings.get_value(key)
    if value == os.path.expanduser(setting["default"]):
        return None
    return value.strip().replace("${HOME}", home).replace("$HOME", home)


def beads_by_id(beads):
    """The project's Beads by id: only a Bead recorded as a dict with a text id can be found."""
    return {bead.get("id"): bead for bead in beads if isinstance(bead, dict) and isinstance(bead.get("id"), str)}
