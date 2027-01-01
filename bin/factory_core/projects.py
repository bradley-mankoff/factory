"""The projects on this Mac: which they are, where each one's main checkout is, its root Bead, its place on the roadmap and the priority floor.

`factory roadmap` reads every project on the Mac's project list from its root Bead: the
active ones in priority order and then by due date, with overdue ones marked OVERDUE,
then the paused and retired ones set apart under their own headings, then any listed
project that has no roadmap entry, with its reason. --json prints the same entries as
data, in the same order, for the GM to read. A listed folder that is missing, a
project whose Beads cannot be read, or one with no root Bead is named with its reason
and does not fail the command, so one broken project never hides the rest; a listed
folder with no Beads carries the reason that it is not a Factory project yet (it has
no Beads), in place of bd's error (fac-as77.78). When this
Mac's Profile names a priority floor, the text form draws a line above the first
project below it in each group, and the JSON form says for each project, as
`at_or_above_floor`, whether it is at or above the floor: a project's priority is its
root Bead's, P2 when the root Bead names none, and a project with no root Bead counts
as at or above the floor. With no floor, or the key missing or empty, no line is drawn and
no entry carries `at_or_above_floor`.

`factory floor` shows this Mac's priority floor: the lowest project priority the
Factory wakes, kept as the PRIORITY_FLOOR line of the Profile (fac-as77.22.1). With
no argument it prints the floor the Profile names, or that there is none. With a
priority, `factory floor P2`, it sets the floor to that priority (P0 to P4); with
`factory floor none` it returns the floor to its default, removing its line. Each
change prints the old and new value and goes through the settings list below,
changing only the PRIORITY_FLOOR line and leaving every other Profile line byte for
byte as it was, adding the line at the end of a Profile written before the key
existed. A value that is not a priority or none is refused and changes nothing,
as a change to a Profile holding anything besides blank lines, comments and
plain assignments is refused the same way `factory settings` refuses it, below.
Missing or empty means no floor, so every project is woken, as on a new install.

`factory place <epic id> <P0-P4> [--first | --after <epic id>]` puts an Epic in its place in a
level, on the Human's word only: at the end of the level, at its start with `--first`, or
directly after another Epic with `--after`. An Epic's level is its priority in Beads, and its
place among the Epics at that level is its place in the one order on its project's root Bead,
the metadata key `epic_order`, Epic ids separated by commas, first to last over all levels.
`ordered_epics` below reads that order from Beads already read; `place_epic` changes it, writes
the list first and the Epic's priority second, and drops closed Epics from the list. A refusal
changes nothing: a closed Epic, the root Bead, a project with no root Bead, and a named
neighbour that is closed or no longer in the level named. The command prints the old and new
place. Instructions name this command, never `bd update`, for an Epic's level.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import json
import os
import re
import subprocess
import sys
import threading
import time

from factory_core.build_order import place_name, priority_level
from factory_core.reads import bd_json, has_branch, run_bd, run_bounded
from factory_core import settings
from factory_core.place import BIN, FACTORY_ROOT, file_value, verb_usage


# The label naming a project's root Bead, the Epic standing for the project itself.
ROOT_LABEL = "project-root"


# The reason a listed folder with no Beads carries, in place of bd's error, in both
# `factory asks` and the roadmap entry (fac-as77.78).
NO_BEADS_NOTE = "is not a Factory project yet (it has no Beads)"


# How many of the slow outside reads run at once: enough to overlap the waits, few enough not to
# crowd the Mac. Sixteen because a build's reads are process waits, and at sixteen a warm build
# under load measured seconds faster than at eight (fac-as77.24.14). The status page and the
# assistant door both read a Mac's projects beside one another at this many.
PARALLEL_LIMIT = 16


def project_name(repo):
    """The project a folder is, as its Asks name it: the folder's own name.

    A project is named the same way whether the path comes from the projects file, with a
    link or a trailing slash, or from the folder the command runs in.
    """
    return os.path.basename(os.path.realpath(repo))


def epic_worktree(repo, epic):
    """An Epic's own worktree: where its Manager and its builds stand, one composition for them all."""
    return os.path.join(FACTORY_ROOT, "epics", project_name(repo), epic)


def listed_repos():
    """Every repo on the Mac's project list, in the order the projects file names them.

    The projects file may be missing, and either way the caller gets a list: asks and
    roadmap both read it, so one helper holds the reading rather than two copies.
    """
    projects_file = os.path.join(os.path.expanduser("~"), ".config", "factory", "projects")
    if not os.path.isfile(projects_file):
        return []
    with open(projects_file) as handle:
        return [line.strip() for line in handle if line.strip()]


def same_repo(one, other):
    """True when two paths name the same folder, with ~, a relative path and a link resolved.

    A session's working directory comes back as /private/var/... on a Mac where the projects
    file names /var/..., and --project . names whatever folder the caller stands in, so the
    two spellings must be resolved before they are compared.
    """
    return os.path.realpath(os.path.expanduser(one)) == os.path.realpath(os.path.expanduser(other))


def main_checkout(folder):
    """The main checkout of the repo a folder lies in, which for a linked worktree is another
    folder, or the folder itself when it is gone or in no repo git could read.

    Everything in factory_core asks here, and it starts no program: the status page asks for every
    folder a Manager has ever run in, and one `git worktree list` for each of them took seconds
    (fac-as77.24.17). git itself keeps the answer in files. A linked worktree's .git file names its
    own git folder, and the `commondir` file there names the repo's. A submodule has a .git file
    too, but no `commondir`, and is its own main checkout.
    """
    folder = os.path.expanduser(folder)
    if not os.path.isdir(folder):
        return folder
    top = os.path.realpath(folder)
    while not os.path.exists(os.path.join(top, ".git")):
        if top == os.path.dirname(top):
            return folder
        top = os.path.dirname(top)
    git_folder = os.path.join(top, ".git")
    try:
        if os.path.isfile(git_folder):
            with open(git_folder, encoding="utf8") as handle:
                git_folder = os.path.join(top, handle.read().removeprefix("gitdir:").strip())
        if not os.path.isfile(os.path.join(git_folder, "HEAD")):
            return folder
        with open(os.path.join(git_folder, "commondir"), encoding="utf8") as handle:
            shared = os.path.realpath(os.path.join(git_folder, handle.read().strip()))
    except FileNotFoundError:
        return top
    except (OSError, ValueError):
        return folder
    # A repo without a checkout of its own, a bare one, stands for itself, as `git worktree list` has it.
    return os.path.dirname(shared) if os.path.basename(shared) == ".git" else shared


def repo_groups(repos, limits=None):
    """Listed repos grouped by the Beads database each one reads, in listed order.

    Checkouts sharing one git common dir are one database and form one group, so a
    caller reading Beads reads each database once rather than once per checkout
    (fac-uf8d.1). Which checkouts those are, and which listed checkout of a group
    its database is read through (the main checkout when listed, else the first
    listed), is bin/beads-groups' one rule, shared with bin/board (fac-uf8d.3):
    each group comes back as the reader and its member checkouts in listed order.
    A helper that cannot be run, or that `limits` cuts off, groups every repo on its own,
    read through itself, so a broken helper lists Asks twice rather than not at all.
    """
    try:
        grouped = run_bounded([os.path.join(BIN, "beads-groups"), *repos], limits=limits)
    except OSError:
        grouped = None
    if grouped is None or grouped.returncode != 0:
        return [(repo, [repo]) for repo in repos]
    groups = {}
    for line in grouped.stdout.splitlines():
        fields = line.split("\t")
        if len(fields) != 4:
            continue
        checkout, key, reader, _kind = fields
        groups.setdefault(key, (reader, []))[1].append(checkout)
    return list(groups.values())


def exported_beads(repo, limits=None):
    """Every Bead in the project as the rows of one `bd export`, or None when bd could not answer.

    The export's lines are JSON, one Bead per line, carrying its labels, status and comments
    in the order the comments were written, so this one read supplies everything `factory asks`
    lists for a project's Bead Asks, however many questions there are (fac-as77.141.4). A read
    cut off at `limits` answers None and marks the limits, as every bounded read does. A
    refusal, a line that is not JSON, a row naming no Bead, or labels or comments of another
    shape likewise answers None: a project that could not be read, never a partial list to
    read as nothing waiting. A Bead with no labels or no comments exports with neither field,
    which reads here as an empty list of each.
    """
    result = run_bounded(["bd", "-C", repo, "export"], limits=limits)
    if result is None:
        return None
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        return None
    beads = []
    # Split on the newline only: splitlines also breaks at characters such as U+0085 (NEL),
    # which bd writes raw inside JSON strings, cutting a Bead's line in two (fac-as77.141.4).
    for line in result.stdout.split("\n"):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            return None
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row.get("id"):
            return None
        if not isinstance(row.get("labels") or [], list) or not isinstance(row.get("comments") or [], list):
            return None
        beads.append(row)
    return beads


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
    read changes the manifest after it was taken, so the next caller
    reads the project again rather than serving the read it raced.
    A folder with no manifest — a store this reader does not know how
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


# The last finished Beads reads, by store folder and by what the read was: a long-lived
# server (the status page, the assistant door) re-reads only the projects whose store changed
# since their last finished read of that kind. Holds finished reads only, each with the
# signature it was read at, the moment that signature was taken — the start of the reading,
# which an answer standing on it must not claim to be later than — and the moment it stops
# being kept where it carries one (a ready answer kept only until a deferral it rests on
# passes, when bd ready may answer differently with no write in the store).
_BEADS_CACHE = {}


_BEADS_CACHE_LOCK = threading.Lock()


def beads_read_with_signature(repo, key, read, valid_until=None):
    """One Beads read of a project, kept until its store changes.

    Answers (rows or None, signature, taken at, taken at as a time).

    `read` makes the read and answers its rows as a list, or None where bd could not answer;
    `key` names which read it is, so reads of different shapes of the same store are kept
    apart. The one keep-until-the-store-changes rule both long-lived servers share: the
    signature is taken before the read, a store unchanged since its last finished read of
    this kind answers that read again with that reading's signature and moments, and a
    write during the read changes the signature after it was taken, so the next caller
    reads the project again rather than serving the read it raced. A kept read past
    `valid_until` (an ISO moment) is read again even where the store stands unchanged.
    A store with no signature this reader can name is read every time, and a failed read
    is never kept. Callers read the rows but never change them.
    """
    folder = beads_folder(repo)
    signature = beads_signature(folder)
    taken_at = time.monotonic()
    taken_iso = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if signature is not None:
        with _BEADS_CACHE_LOCK:
            cached = _BEADS_CACHE.get((folder, key))
        if cached is not None and cached[0] == signature and (cached[4] is None or taken_iso < cached[4]):
            return cached[3], cached[0], cached[1], cached[2]
    rows = read()
    if rows is None:
        return None, signature, taken_at, taken_iso
    if signature is not None:
        with _BEADS_CACHE_LOCK:
            _BEADS_CACHE[(folder, key)] = (signature, taken_at, taken_iso, rows, valid_until)
    return rows, signature, taken_at, taken_iso


def last_cached_beads(repo, key):
    """The rows of a project's last finished read of this kind, or None when none ever finished.

    None, not [], is no finished read: a store a finished read answered with no Beads holds [].

    A finished read is never replaced by a failed one, so this is the last successful read
    however old its signature now is, for a caller standing what it can on it while its own
    read could not finish.
    """
    with _BEADS_CACHE_LOCK:
        cached = _BEADS_CACHE.get((beads_folder(repo), key))
    return cached[3] if cached is not None else None


def exported_beads_with_signature(repo, limits=None):
    """A project's exported Beads with the moment their reading started: (Beads or None, taken at).

    None, not [], is the unreadable project, exactly as exported_beads answers. The reading is
    `exported_beads` itself — the one read that carries labels, comments, statuses and
    dependencies whole — so a caller that needs several facts from one project reads its Beads
    once and takes them all from this, kept by beads_read_with_signature until its store changes.
    """
    rows, _signature, _taken_at, taken_iso = beads_read_with_signature(
        repo, "export", lambda: exported_beads(repo, limits=limits)
    )
    return rows, taken_iso


def has_beads_project(repo):
    """True when the folder, or its main checkout for a linked worktree, holds a Beads folder.

    A folder with no Beads project — the GM's projects folder — cannot tie the quiet check
    to one project, so the caller holds there without reading anything.
    """
    if os.path.isdir(os.path.join(repo, ".beads")):
        return True
    main = main_checkout(repo)
    return main != repo and os.path.isdir(os.path.join(main, ".beads"))


def not_a_project(repo):
    """True when the folder exists and holds no Beads project (fac-as77.78).

    A folder outside every project has no Asks and no work, so the readers that name one
    project answer for it themselves — silently for the per-turn checks, in one plain
    sentence for the others — instead of letting bd print its no-Beads error. A linked
    worktree resolves to its main checkout's Beads through has_beads_project, so a
    worktree of a project is never one. A folder that is gone is not answered for here:
    its readers keep the refusals they already give.
    """
    return os.path.isdir(repo) and not has_beads_project(repo)


def due_moment(stamp):
    """The moment a root Bead's due date names, or None when it names none or no date.

    A due date bd cannot parse is not overdue: the command still lists the project,
    with the raw value as its due date, rather than failing on one odd Bead.
    """
    if not stamp or not isinstance(stamp, str):
        return None
    try:
        moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment


def is_root_bead(bead):
    """True when a Bead is a project's root Bead: the Epic labelled `project-root` with no parent.

    The label alone does not name the root. A Bead made under the root by hand, without
    `--no-inherit-labels`, inherits the root's labels, this one included (fac-mre8.31),
    so a labelled child Epic is never taken for the root: its `parent` field, which bd
    sets on a Bead with a parent and leaves unset on the root, is what tells them apart.
    A Bead with no type named reads as an Epic, as bd's older answers may not name one.
    """
    if not isinstance(bead, dict):
        return False
    if ROOT_LABEL not in (bead.get("labels") or []):
        return False
    if bead.get("issue_type") not in (None, "epic"):
        return False
    return not bead.get("parent")


def root_beads(repo, hard_deadline=None):
    """A project's root Beads, earliest first: the labelled Epics bd lists that have no parent.

    None when bd could not answer, so a caller can tell an unreadable project from one
    holding no root Bead; a read still running at `hard_deadline` is one bd could not
    answer. One project holds one root; where a project somehow holds
    more, the earliest is the one setup made, and callers take it as they always did.
    """
    listed = bd_json("-C", repo, "list", "--all", "--label", ROOT_LABEL, "--json", "--limit", "0", hard_deadline=hard_deadline)
    if not isinstance(listed, list):
        return None
    return roots_among(listed)


def roots_among(beads):
    """The root Beads among Beads already read, earliest first."""
    return sorted((bead for bead in beads if is_root_bead(bead)), key=lambda root: str(root.get("created_at", "")))


def state_among(beads):
    """A project's state from Beads already read, as `project_roadmap` names it.

    Retired when the earliest root Bead is closed, paused when it is deferred, and active
    otherwise; None when no root Bead stands among them.
    """
    roots = roots_among(beads)
    if not roots:
        return None
    status = roots[0].get("status")
    if status == "closed":
        return "retired"
    if status == "deferred":
        return "paused"
    return "active"


# The metadata key on a project's root Bead holding the order of its Epics: Epic ids separated
# by commas, first to last, over all levels. Nothing else holds an order.
EPIC_ORDER_KEY = "epic_order"


# How long one bd call of `factory place` may run, read or write, while the order's lock is
# held: a bd that hangs there holds the lock with it, so no call waits without an end.
PLACE_BD_SECONDS = 20.0


class PlaceRefused(Exception):
    """An Epic was not placed: the message says why, and whether anything changed.

    It names no Bead by its id, because the Epics page shows it to the person as it stands.
    """


def _is_epic_bead(bead):
    return isinstance(bead, dict) and bead.get("issue_type") in (None, "epic")


def _order_on(root):
    """The Epic ids a root Bead's `epic_order` names, in the order it names them."""
    metadata = root.get("metadata") if isinstance(root, dict) else None
    written = metadata.get(EPIC_ORDER_KEY) if isinstance(metadata, dict) else None
    if not isinstance(written, str):
        return []
    return [each.strip() for each in written.split(",") if each.strip()]


def ordered_epics(beads):
    """A project's Epics, given Beads already read, in the order they are built.

    The Epics that are not closed, without the root Bead, by level, then by place in the
    `epic_order` on the root Bead, and those not in that list after the placed ones by when
    they were made. A status of deferred makes no difference: a deferred Epic stands as an
    open one does. The Epics page, the main page's Epic sections, the Run queue and
    `factory place` take the order from here, so they cannot drift apart.
    """
    rows = [bead for bead in beads if isinstance(bead, dict) and isinstance(bead.get("id"), str) and bead["id"]]
    roots = roots_among(rows)
    placed = {epic_id: place for place, epic_id in enumerate(_order_on(roots[0]))} if roots else {}
    epics = [bead for bead in rows if _is_epic_bead(bead) and not is_root_bead(bead) and bead.get("status") != "closed"]

    def key(bead):
        level = priority_level(bead.get("priority"))
        if bead["id"] in placed:
            return (level, 0, placed[bead["id"]], "")
        return (level, 1, 0, str(bead.get("created_at") or ""))

    return sorted(epics, key=key)


def epic_places(beads):
    """Each ordered Epic's place in its level: its id to (its level, how many of its level stand before it)."""
    places, seen = {}, {}
    for bead in ordered_epics(beads):
        level = priority_level(bead.get("priority"))
        places[bead["id"]] = (level, seen.get(level, 0))
        seen[level] = seen.get(level, 0) + 1
    return places


def _describe_place(level, place):
    return f"P{level}, {place_name(place)} in its level"


@contextmanager
def _order_lock(repo):
    """The lock over one project's Epic order, held while it is read and rewritten.

    As `factory_core/start_requests.py` holds its lock: an exclusive flock on a lock file in
    the project's .beads folder, so two moves of an order made at the same moment cannot each
    read the order the other has not yet written.
    """
    folder = os.path.join(main_checkout(repo), ".beads")
    with open(os.path.join(folder, "epic-order.lock"), "a+", encoding="utf8") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def place_epic(repo, epic_id, level, after=None, first=False):
    """Moves one Epic to a level: to its start with `first`, directly after `after`, or to its end.

    Reads Beads afresh under the order's lock, writes the list on the root Bead first and the
    Epic's priority second (only where it differs), and drops closed Epics from the list. The
    list written is the order as `ordered_epics` reads it after the move, so Epics that were
    never placed take the places that reading already gave them and every other Epic keeps
    the place it stood at. Answers (old place, new place) as the words `factory place` prints.

    Raises PlaceRefused, changing nothing, for an Epic that is closed, the root Bead, a
    project without a root Bead, a Bead that is no Epic, and a named neighbour that is
    closed, no Epic, or no longer in the level named.
    """
    if not isinstance(level, int) or isinstance(level, bool) or not 0 <= level <= 4:
        raise PlaceRefused(f"P{level} is not a level (P0 to P4), so nothing changed")
    if not has_beads_project(repo):
        raise PlaceRefused("this project has no root Bead, so nothing changed")
    with _order_lock(repo):
        listed = bd_json("-C", repo, "list", "--all", "--json", "--limit", "0", hard_deadline=time.monotonic() + PLACE_BD_SECONDS)
        if not isinstance(listed, list):
            raise PlaceRefused("this project's Beads could not be read, so nothing changed")
        roots = roots_among(listed)
        if not roots:
            raise PlaceRefused("this project has no root Bead, so nothing changed")
        root = roots[0]
        by_id = {bead["id"]: bead for bead in listed if isinstance(bead, dict) and isinstance(bead.get("id"), str)}

        def refuse(why):
            raise PlaceRefused(f"{why}, so nothing changed")

        target = by_id.get(epic_id)
        if target is None:
            refuse("this project has no such Epic")
        if is_root_bead(target):
            refuse("it is its project's root Bead")
        if not _is_epic_bead(target):
            refuse("it is not an Epic")
        if target.get("status") == "closed":
            refuse("the Epic is closed")
        neighbour = None
        if after is not None:
            if after == epic_id:
                refuse("an Epic cannot be placed after itself")
            neighbour = by_id.get(after)
            if neighbour is None:
                refuse("the Epic to place it after is not in this project")
            if is_root_bead(neighbour):
                refuse("the Epic to place it after is its project's root Bead")
            if not _is_epic_bead(neighbour):
                refuse("what it was to be placed after is not an Epic")
            if neighbour.get("status") == "closed":
                refuse("the Epic to place it after is closed")
            if priority_level(neighbour.get("priority")) != level:
                refuse(f"the Epic to place it after stands at P{priority_level(neighbour.get('priority'))}, not P{level}")

        places = epic_places(listed)
        old_level, old_place = places[epic_id]
        others = [bead for bead in ordered_epics(listed) if bead["id"] != epic_id]

        def boundary(predicate):
            return next((index for index, bead in enumerate(others) if predicate(priority_level(bead.get("priority")))), len(others))

        # `others` stands by level then place, so the first of a level is the first at or above
        # it and the end of a level is just before the first above it, level by level alike.
        if after is not None:
            at = next(index for index, bead in enumerate(others) if bead["id"] == after) + 1
        elif first:
            at = boundary(lambda here: here >= level)
        else:
            at = boundary(lambda here: here > level)
        new_place = sum(1 for bead in others[:at] if priority_level(bead.get("priority")) == level)
        new_order = [bead["id"] for bead in others]
        new_order.insert(at, epic_id)

        def write_failed(done, what):
            # A call cut off at its limit answers with nothing on stderr (reads.run_bd), so an
            # empty stderr is bd not answering, and whether the write happened is not known:
            # the words say so rather than ending in the bare colon a refusal would leave.
            said = done.stderr.strip()
            if said:
                return f"{what}: {said}"
            return f"{what}: bd did not answer within {int(PLACE_BD_SECONDS)} seconds, so whether it happened is not known"

        written = run_bd("-C", repo, "update", root["id"], "--set-metadata", f"{EPIC_ORDER_KEY}={','.join(new_order)}", track=False, timeout=PLACE_BD_SECONDS)
        if written.returncode != 0:
            raise PlaceRefused(write_failed(written, "the order could not be written"))
        if old_level != level:
            written = run_bd("-C", repo, "update", epic_id, "--priority", str(level), track=False, timeout=PLACE_BD_SECONDS)
            if written.returncode != 0:
                raise PlaceRefused(write_failed(written, f"its level could not be set to P{level} after the order was written"))
        return _describe_place(old_level, old_place), _describe_place(level, new_place)


def place(argv):
    """`factory place <epic id> <P0-P4> [--first | --after <epic id>]`: see `place_epic`.

    Puts the Epic at the end of the level named, at its start with `--first`, or directly
    after the Epic named with `--after`, and prints the old and new place. A level that is
    not P0 to P4, and every refusal of `place_epic`, changes nothing.
    """
    epic_id, level_text, after, first = None, None, None, False
    words = iter(argv)
    for word in words:
        if (word == "--first" and after is not None) or (word == "--after" and first) or (word.startswith("--after=") and first):
            sys.exit(f"factory: place takes --first or --after, not both\n{verb_usage('place')}")
        elif word == "--first" and after is None:
            first = True
        elif word == "--after" and not first and after is None:
            after = next(words, None)
            if after is None:
                sys.exit(verb_usage('place'))
        elif word.startswith("--after=") and not first and after is None:
            after = word.split("=", 1)[1] or None
            if after is None:
                sys.exit(verb_usage('place'))
        elif word.startswith("-"):
            sys.exit(f"factory: place does not take '{word}'\n{verb_usage('place')}")
        elif epic_id is None:
            epic_id = word
        elif level_text is None:
            level_text = word
        else:
            sys.exit(verb_usage('place'))
    if epic_id is None or level_text is None:
        sys.exit(verb_usage('place'))
    level = priority_number(level_text)
    if level is None:
        sys.exit(f"factory: '{level_text}' is not a level (P0 to P4), so {epic_id} was not placed")
    try:
        old, new = place_epic(os.getcwd(), epic_id, level, after=after, first=first)
    except PlaceRefused as refusal:
        sys.exit(f"factory: {epic_id}: {refusal}")
    print(f"factory: placed {epic_id} from {old} to {new}")


def project_roadmap(repo, limits=None):
    """One project's roadmap entry, read from its root Bead, or the reason it has none.

    One read of the project's Beads (`bd list --all`) finds the root Bead, the Epic
    labelled as the project's root that has no parent (a child
    that inherited the label is never taken for it, fac-mre8.31); the earliest one wins
    when a project holds more than one, the way the first one kept is the one setup made.
    Its priority orders the project, its due date breaks
    ties, its other labels are the person's tags, and its status says whether the
    project is active, paused (deferred) or retired (closed). A Beads bd cannot read is
    reported on stderr and named as having no entry, so one broken project never hides
    the rest. It only reads: setting priorities and dates stays with Beads and the GM.
    """
    project = project_name(repo)
    if not_a_project(repo):
        # One plain sentence instead of bd's error, as the note this entry carries.
        return {
            "project": project,
            "state": "unreadable",
            "note": NO_BEADS_NOTE,
        }
    listed = bd_json("-C", repo, "list", "--all", "--json", "--limit", "0", limits=limits)
    if not isinstance(listed, list):
        print(f"factory: skipped {project}: bd could not read its Beads", file=sys.stderr)
        return {"project": project, "state": "unreadable", "note": "bd could not read its Beads"}
    roots = roots_among(listed)
    if not roots:
        return {"project": project, "state": "no-root", "note": "has no root Bead"}
    bead = roots[0]
    priority = bead.get("priority")
    if isinstance(priority, bool) or not isinstance(priority, int):
        priority = 2
    due = bead.get("due_at")
    if not isinstance(due, str) or not due:
        due = None
    tags = sorted(
        label for label in (bead.get("labels") or []) if isinstance(label, str) and label != ROOT_LABEL
    )
    state = state_among(listed)
    moment = due_moment(due)
    overdue = state != "retired" and moment is not None and moment < datetime.now(timezone.utc)
    entry = {
        "project": project,
        "state": state,
        "bead": bead.get("id"),
        "priority": priority,
        "due": due,
        "tags": tags,
        "overdue": overdue,
    }
    return entry


def roadmap_row(entry):
    """One roadmap entry as a text row: the project, its priority, due date and marks."""
    parts = [entry["project"], f"P{entry['priority']}"]
    if entry.get("due"):
        parts.append(f"due {entry['due'][:10]}")
    if entry.get("overdue"):
        parts.append("OVERDUE")
    if entry["state"] in ("paused", "retired"):
        parts.append(entry["state"])
    if entry.get("tags"):
        parts.append("tags: " + ", ".join(entry["tags"]))
    return "  ".join(parts)


def below_priority_floor(entry, floor_value):
    """Whether one roadmap entry stands below a priority floor: the one question every caller asks.

    Waking, the watchdog, a report to another project's Manager, the status page's button
    and the line `factory roadmap` draws all ask here, so a project one of them treats as
    above the floor is above it for the next. No floor means nothing stands below it. An
    entry naming no priority — no root Bead, or Beads bd could not read — counts as at or
    above the floor, so the floor never hides a project nobody could place.
    """
    if floor_value is None or not isinstance(entry, dict):
        return False
    priority = entry.get("priority")
    if isinstance(priority, bool) or not isinstance(priority, int):
        return False
    return priority_level(priority) > floor_value


def priority_floor():
    """This Mac's priority floor from its Profile, as a priority number, or None for no floor.

    The PRIORITY_FLOOR line names it (P0 to P4); the key missing or empty means
    no floor, so every project is woken, as on a new install (fac-as77.22.1).
    Read through the settings list (fac-as77.145.1), as a shell sourcing the
    Profile would leave it, so the roadmap and `factory floor` read the same
    value `factory settings` shows. A mistyped floor, and a Profile that
    cannot be read at all, keep the last good floor while there is one and
    count as no floor when there is none, so showing the roadmap never breaks
    on a Profile it cannot read (fac-as77.145.2).
    """
    try:
        value = settings.get_value("PRIORITY_FLOOR")
    except settings.Refused:
        return None
    return priority_number(value.strip()) if value else None


def priority_number(text):
    """A priority named P0 to P4, in either case, as its number, or None for any other words.

    The one place that reads a priority's spelling, so the floor the roadmap draws
    and the floor `factory floor` accepts cannot drift apart (fac-as77.22.1).
    """
    match = re.fullmatch(r"[Pp]([0-4])", text)
    return int(match.group(1)) if match else None


def floor_name(floor_value):
    """A priority floor as the words a person reads: P2, or no floor when there is none."""
    return f"P{floor_value}" if floor_value is not None else "no floor"


def floor(argv):
    """Shows, sets or removes this Mac's priority floor, printing the old and new value.

    With no argument it prints the floor the Profile names, or that there is none.
    `factory floor P2` sets it to the priority named (P0 to P4, in either case);
    `factory floor none` returns it to its default, removing its line. The words
    and output are this command's own; the reading and writing go through the
    settings list (fac-as77.145.1), so a change writes only the PRIORITY_FLOOR line
    of the Profile, leaves every other line as it was, and a Profile that cannot be
    read or written is refused as a plain `factory:` line saying the floor was not
    changed instead of a traceback. Any other value is refused, naming what a floor
    may be, and changes nothing (fac-as77.22.1).
    """
    if len(argv) > 1:
        sys.exit(f"factory: floor takes a priority (P0 to P4) or none, or no argument to show the floor\n{verb_usage('floor')}")
    old = priority_floor()
    if not argv:
        if old is None:
            print("factory: no priority floor (every project is woken)")
        else:
            print(f"factory: priority floor is P{old} (only projects at or above P{old} are woken)")
        return
    number = priority_number(argv[0])
    if argv[0].lower() == "none":
        new = None
    elif number is not None:
        new = number
    else:
        try:
            shown = argv[0]
            shown.encode("utf-8")
        except UnicodeEncodeError:
            shown = "a value that is not UTF-8 text"
        sys.exit(f"factory: '{shown}' is not a priority (P0 to P4) or none, so the priority floor was not changed")
    try:
        if new is None:
            settings.reset_value("PRIORITY_FLOOR")
        else:
            settings.set_value("PRIORITY_FLOOR", f"P{new}")
    except settings.Refused as error:
        sys.exit(f"factory: {error}, so the priority floor was not changed")
    print(f"factory: priority floor changed from {floor_name(old)} to {floor_name(new)}")


def roadmap(argv):
    """Prints every project on the Mac's project list from its root Bead.

    Active projects come first, in priority order (P0 first) and then by due date, with
    projects carrying no due date after the dated ones; a past due date on anything but
    a retired project marks it OVERDUE. Paused and retired projects follow under their
    own headings, in the same order. Listed folders with no roadmap entry, a folder that
    is missing, Beads bd cannot read, or Beads with no root Bead, close the list with
    their reasons, in the order the projects file names them. --json prints the same
    entries as data, in the same order, for the GM to read. When the Profile names a
    priority floor, the text form draws a line above the first project below it in
    each group (or above the whole group when none sits above it) and the JSON form
    carries `at_or_above_floor` for each project. It only reads Beads and the projects file,
    never writes, and never reaches the network: the GM's first look across projects stays
    cheap and the same every time.
    """
    as_json = False
    while argv:
        if argv[0] == "--json":
            as_json = True
            argv = argv[1:]
        else:
            sys.exit(f"factory: roadmap does not take '{argv[0]}'\n{verb_usage('roadmap')}")
    repos = listed_repos()
    entries = []
    for repo, _group in repo_groups(repos):
        # Checkouts sharing one Beads database are read once, through the group's
        # reader (fac-uf8d.1): a linked worktree beside its main checkout would
        # otherwise list the same root Bead a second time, under the worktree's name.
        if not os.path.isdir(repo):
            entries.append(
                {"project": project_name(repo), "state": "missing", "note": "listed folder is missing"}
            )
            continue
        entries.append(project_roadmap(repo))

    def order_key(entry):
        moment = due_moment(entry.get("due"))
        return (entry["priority"], moment is None, moment or datetime.max.replace(tzinfo=timezone.utc))

    active = sorted((e for e in entries if e["state"] == "active"), key=order_key)
    paused = sorted((e for e in entries if e["state"] == "paused"), key=order_key)
    retired = sorted((e for e in entries if e["state"] == "retired"), key=order_key)
    problems = [e for e in entries if e["state"] not in ("active", "paused", "retired")]
    ordered = active + paused + retired + problems
    floor_value = priority_floor()

    if as_json:
        if floor_value is not None:
            for entry in ordered:
                entry["at_or_above_floor"] = not below_priority_floor(entry, floor_value)
        print(json.dumps(ordered, indent=2))
        return
    if not ordered:
        print("factory: no projects on the Mac's project list")
        return
    sections = []
    if active:
        sections.append(("Active:", active))
    if paused:
        sections.append(("Paused:", paused))
    if retired:
        sections.append(("Retired:", retired))
    for index, (heading, group) in enumerate(sections):
        if index:
            print()
        print(heading)
        floor_drawn = False
        for entry in group:
            # The line goes above the first project below the floor, even when no
            # project in the group sits above it, so a group set entirely aside
            # still shows the floor (fac-as77.22.1, spec review 2026-12-12).
            if not floor_drawn and below_priority_floor(entry, floor_value):
                print(f"--- priority floor P{floor_value}: projects below this line wait ---")
                floor_drawn = True
            print(roadmap_row(entry))
    if problems:
        if sections:
            print()
        print("No roadmap entry:")
        for entry in problems:
            print(f"{entry['project']}: {entry['note']}")


def named_landing_branch(repo):
    """The landing branch the project's own settings name, or "" where they name none.

    A caller that fetches origin can read this part of `landing_branch` first: the rest
    reads origin's refs, which may be stale until the fetch.
    """
    return file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_LANDING_BRANCH") or ""


def landing_branch(repo):
    """The project's landing branch, by the choice the top of bin/landing-branch states."""
    named = named_landing_branch(repo)
    if named:
        return named
    return "develop" if has_branch(repo, "develop") else "main"


def followed_branch(repo):
    """The branch the landing branch follows, or "" when the project names none.

    A project that names no landing branch follows none: the followed branch would
    otherwise merge into develop or main by fallback, which no setting asked for.
    """
    if not named_landing_branch(repo):
        return ""
    return file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_LANDING_BRANCH_FOLLOWS") or ""


def landing_branch_protection(repo, branch):
    """Whether the Profile protects `branch` for `repo`: (status, sentence).

    Status 0 with no sentence when bin/protected-target does not protect it, 1
    with the sentence naming the branch, the repo and PROTECTED_TARGETS when it
    does, and 2 with the sentence naming why the check could not run when
    protected-target cannot run or answers other than yes or no. The one place
    bin/landing-branch and `factory land` ask it, so their refusals read alike.
    """
    project = os.path.basename(os.path.realpath(repo))
    try:
        done = subprocess.run(
            [os.path.join(BIN, "protected-target"), project, branch], capture_output=True, text=True
        )
    except OSError as failure:
        return 2, (
            f"landing-branch: could not ask bin/protected-target whether {project}'s {branch} "
            f"is protected: {failure}"
        )
    if done.returncode == 0:
        return 1, (
            f"the Profile protects {project}'s {branch} in PROTECTED_TARGETS, "
            f"so {branch} cannot be {project}'s landing branch"
        )
    if done.returncode != 1:
        return 2, f"landing-branch: could not check PROTECTED_TARGETS: {done.stderr.strip()}"
    return 0, ""


def project_landing_branch(repo):
    """The project's landing branch, refusing one the Profile protects.

    The branch `landing_branch` names, refused by name where PROTECTED_TARGETS
    protects it for this repo: a landing refused that way ends this command with
    the protection sentence, before any branch moves and before the epic review's
    approval is spent, exactly as em refuses it when it cuts a new Epic branch
    from that branch (fac-as77.51.4).
    """
    branch = landing_branch(repo)
    status, sentence = landing_branch_protection(repo, branch)
    if status:
        sys.exit(f"factory: {sentence}")
    return branch
