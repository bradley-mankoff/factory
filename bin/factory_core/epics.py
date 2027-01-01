"""The one record of an Epic: its branch, its approval, its pieces, and the Epic a Bead sits under.

What an Epic is lives on its Bead as labels, which other programs once each read for themselves in
shell and Python. The names of those labels are this module's alone. A shell step asks the command:

    factory epic <bead or epic id>                    the Epic that holds it, as data
    factory epic <bead or epic id> <field>            one field: id, title, short_name, status, priority,
                                                      branch, approved (heads, one a line), landed (yes or ""),
                                                      building (yes or "")
    factory epic --on <branch>                        the ids of the open Epics whose branch this is; exits 1
                                                      for none, and 2 when the Beads could not be read
    factory epic <epic id> approve <head> --on <base> the final review approved this head against this base
    factory epic <epic id> is-approved <head> --on <base>   exits 0 only for an approval nobody has used
    factory epic <epic id> move-approval <old head> <new head> --on <base>
                                                      the approval follows a settled clash to its new head

An approval names the head it judged and the base it was compared with, so one given for another
head or another base never lands anything. One approval lands once: landing marks it used, and a
fresh approval clears the mark. Moving an approval puts the new one on before the old comes off, and
takes it off again when the caller's next step fails, by moving it back.
"""
import base64
import hashlib
import json
import os
import subprocess
import sys

from factory_core.place import BUILDING_FOLDER, verb_usage
from factory_core.projects import beads_folder, beads_signature
from factory_core.reads import bd_json, run_bd


# The label an Epic carries while `factory build` is building it, put on by that command's start
# and taken off when it starts the final review or is stopped, so whether an Epic is being built
# stands on its Bead and nowhere else.
BUILDING = "building"


# The label a landing that happened leaves on the Bead whose approval it used, so one
# approval lands once: a fresh landing Ask (a promotion's) or a fresh epic review (an
# Epic's) takes it off (fac-as77.1.5, fac-mre8.28).
LANDING_USED = "landing-used"


# The label a Bead carries when its steps follow its landing, so the landing leaves it
# open for the Epic Manager's steps after it (bin/close-bead reads the same label
# for a Bead's own Run; fac-enj). A landing `factory land` reads it on an Epic's
# children: every open child carrying it means the Epic itself stays open for them
# (fac-mre8.49).
AFTER_LANDING = "after-landing"


# The label prefix the epic review's approval carries, naming the Epic branch head its
# review approved: `epic-review-approved:<head sha>` (fac-mre8.28). `factory land`
# lands only the head this label names, so a head that moved after the review landed
# nothing until a fresh review approves it.
EPIC_REVIEW_APPROVED = "epic-review-approved:"


# The second label the same approval node writes beside that one, naming the base branch
# the review compared the Epic with together with the head it approved:
# `epic-review-approved-on:<base branch>:<head sha>` (fac-as77.51.1). `factory land --onto
# <branch>` reads it back: it lands only where a label names both the branch it was asked
# for and the Epic branch's current head, so a verdict for one comparison is never used
# for another. A branch name carries no colon, so the last colon splits base from head.
EPIC_REVIEW_APPROVED_ON = "epic-review-approved-on:"


# The label an Epic carries from landing on develop until a promotion moves it onto
# main, which is how `factory land --promote` lists what develop carries.
CARRIED_ON_DEVELOP = "carried-on-develop"


class BeadRecordUnreadable(Exception):
    """bd could not answer for one Bead record, naming that Bead in its message.

    A parent walk raises it where bd refused or answered other than its JSON, which is
    not the same as bd answering and naming no Bead: the first ends a walk that must
    not guess, the second ends it. factory land refuses on it; factory answer reads
    it as no Epic found and falls back, as it always has (fac-as77.34.2).
    """


def ancestor_records(repo, bead):
    """A Bead's records from the Bead up its parent chain, itself first.

    The walk follows bd's `parent` links and stops at a Bead with no parent, at a Bead
    bd names none for, or where the chain cycles back on itself. A record bd could not
    answer for raises BeadRecordUnreadable naming that Bead, so a caller that must not
    guess refuses where the walk breaks instead of passing the Bead over.
    """
    current = str(bead)
    seen = set()
    while current and current not in seen:
        seen.add(current)
        record, readable = read_bead_record(repo, current)
        if not readable:
            raise BeadRecordUnreadable(f"bd could not read {current}")
        if record is None:
            return
        yield record
        parent = record.get("parent")
        if not isinstance(parent, str) or not parent:
            return
        current = parent


def epic_of_bead(repo, bead):
    """The Epic holding a Bead, walked up the parent chain bd records, or None.

    The Bead itself when bd calls it an Epic, as bin/tell-pm resolves an Epic id: no part
    of the Epic is guessed from a pane name, which bin/pm-pane may have shortened. A
    chain bd could not answer for is no Epic found, so its caller falls back as it did
    before the walk was shared (fac-as77.34.2).
    """
    try:
        for record in ancestor_records(repo, bead):
            if record.get("issue_type") == "epic":
                return record
    except BeadRecordUnreadable:
        return None
    return None


def label_bead(repo, bead, label, verb="add"):
    """Adds or removes one label on a Bead in a repo, or False when bd refused.

    A landing writes these labels in the main checkout it was run from, wherever the
    caller stands, so the repo is named with -C rather than read from the folder. The
    caller decides what a refusal means: after a landing that happened it is one more
    step left for the Manager that started the review, never a reason to stop the steps after it
    (fac-as77.77).
    """
    done = subprocess.run(["bd", "-C", repo, "label", verb, bead, label], cwd=repo, capture_output=True, text=True)
    if done.returncode != 0:
        sys.stderr.write(done.stderr)
        sys.stderr.write(f"factory: could not {verb} the label {label} on {bead}\n")
        return False
    return True


def close_bead(repo, bead, reason):
    """Closes one Bead in a repo with the reason given, or False when bd refused.

    The repo is named with -C, the way label_bead names it, so the caller stands
    wherever it stands. The caller decides what a refusal means: after a landing that
    happened it is one more step left for the Manager that started the review, never a reason to stop
    the steps after it (fac-as77.77).
    """
    done = run_bd("-C", repo, "close", bead, "--reason", reason, track=False)
    if done.returncode != 0:
        sys.stderr.write(done.stderr)
    return done.returncode == 0


def comment_bead(repo, bead, text):
    """Adds one comment to a Bead in a repo, or False when bd refused.

    The repo is named with -C, the way close_bead names it, so the caller stands
    wherever it stands. The caller decides what a refusal means: after a landing that
    happened it is one more step left for the Manager that started the review, never a reason to stop
    the steps after it (fac-as77.77).
    """
    done = run_bd("-C", repo, "comments", "add", bead, text, track=False)
    if done.returncode != 0:
        sys.stderr.write(done.stderr)
    return done.returncode == 0


def after_landing_children(repo, epic):
    """The ids of an Epic's open children when every one waits for its after-landing steps, or None.

    The read is one `bd list --all` of the repo, filtered here to the Epic's direct
    children: a child is open while its status is not closed. The ids answer only
    when at least one open child stands and each carries `after-landing`, the label
    bin/close-bead leaves a landed Bead open under. bd refuses to close a parent
    while a child stands open, so an Epic in that state cannot take its landing as
    a close and its caller leaves it open instead, naming these children
    (fac-mre8.49). No open child, an open child without the label, a child naming
    no id, or a list bd could not answer also answer None, so the caller closes
    the Epic as it always has and lets bd say no where it must.
    """
    listed = bd_json("-C", repo, "list", "--all", "--json", "--limit", "0")
    if not isinstance(listed, list):
        return None
    waiting = []
    for bead in listed:
        if not isinstance(bead, dict) or bead.get("parent") != epic:
            continue
        if bead.get("status") == "closed":
            continue
        labels = bead.get("labels")
        if not isinstance(labels, list) or AFTER_LANDING not in labels:
            return None
        bead_id = bead.get("id")
        if not isinstance(bead_id, str) or not bead_id:
            return None
        waiting.append(bead_id)
    return waiting or None


def epic_review_labels(epic, record):
    """The Epic's labels from its Bead as bd showed it, with a spent approval refused.

    Both epic-review gates read the approval through this one helper, so an approval a
    landing already used refuses in the same words whichever gate lands: one approval
    lands once (fac-mre8.28), however a label still names the head it approved.
    """
    labels = record.get("labels") or []
    if LANDING_USED in labels:
        sys.exit(
            f"factory: {epic}'s epic review approval was already used to land, so nothing was landed. "
            "It lands only on a fresh epic review approving the new head."
        )
    return labels


def require_head_label(epic, head, labels):
    """Ends the command unless `labels` holds the epic review's approval of this head.

    The approval node labels the Epic `epic-review-approved:<head sha>` once its one
    review approves, so a branch head that moved after the review
    carries no such label and refuses, saying the review has not approved this head,
    and lands nothing.
    """
    if f"{EPIC_REVIEW_APPROVED}{head}" not in labels:
        sys.exit(
            f"factory: the epic review has not approved this head ({head}) of {epic}, so nothing was landed. "
            "Start factory-epic-review on the Epic and let its review approve this head first."
        )


def require_epic_review_approved(epic, record, head):
    """Ends the command unless the epic review approved this exact Epic branch head.

    The approval names a head, not a moment, so this gate reads the labels with
    `epic_review_labels` and asks `require_head_label` for that head's label.
    """
    require_head_label(epic, head, epic_review_labels(epic, record))


def require_epic_review_approved_on(epic, record, head, onto):
    """Ends the command unless the recorded approval compared this Epic head with `onto`.

    The approval node labels the Epic `epic-review-approved-on:<base branch>:<head>`
    beside `epic-review-approved:<head>` (fac-as77.51.1), and this gate reads that second
    label back: a label naming both the branch named with --onto and the Epic branch's
    current head lets the landing proceed, and anything else refuses in one plain
    sentence before any branch moves and before the approval is spent, so the same
    approval is still unused afterwards. A head the approval reviewed against this very
    branch is named as the reviewed head, not this head; a branch no approval compared
    against is named with the branch or branches that were compared; an Epic with no
    such label at all is answered by the head-label gate, whose sentence also covers a
    head-only approval that names no base. An approval a landing already used refuses
    too, however it still names the branch and head: one approval lands once.
    """
    labels = epic_review_labels(epic, record)
    compared = []
    for label in labels:
        if not isinstance(label, str) or not label.startswith(EPIC_REVIEW_APPROVED_ON):
            continue
        base, separator, approved_head = label[len(EPIC_REVIEW_APPROVED_ON) :].rpartition(":")
        if separator and base and approved_head:
            compared.append((base, approved_head))
    if (onto, head) in compared:
        return
    for base, approved_head in compared:
        if base == onto:
            sys.exit(
                f"factory: the epic review approved {epic} against {onto} at head {approved_head}, "
                f"not this head ({head}), so nothing was landed."
            )
    if compared:
        bases = ", ".join(dict.fromkeys(base for base, _approved in compared))
        sys.exit(f"factory: the epic review approved {epic} against {bases}, not {onto}, so nothing was landed.")
    # No label names a base: the head-label gate answers an unapproved head in its own
    # words, and a head-only approval that stands leaves a comparison against no
    # recorded base.
    require_head_label(epic, head, labels)
    sys.exit(
        f"factory: the epic review approved {epic}'s head {head} without comparing it with {onto}, "
        "so nothing was landed."
    )


def bead_under_epic(repo, bead_id, epic):
    """True when a Bead is the Epic itself or sits under it, walked up bd's parent chain.

    The walk names no depth in advance: a child task, a sub-Epic and anything under
    either all reach the Epic by following `parent` links, and a chain that ends,
    cycles or breaks at a Bead bd names none for without reaching it is not under it.
    A record bd could not answer for raises BeadRecordUnreadable instead, so the
    caller refuses rather than passing the Bead over (fac-as77.34.2).
    """
    if str(bead_id) == epic:
        return True
    return any(record.get("id") == epic for record in ancestor_records(repo, bead_id))


def read_bead_record(repo, bead, timeout=None):
    """One Bead as bd shows it, and whether bd could answer for it.

    bd answers an absent Bead plainly: exit 1, its not-found line on stderr and an
    error object on stdout naming no issues found, and that answer gives (None,
    True): the Bead is absent, which ends a parent walk. That plain answer prints
    nothing of Beads' own here. A command that looks up another project's Bead, or
    is given an id nobody has, therefore stays quiet about it; where it must tell
    the person, it says so in a line of its own. Any other failure (no Beads
    database, say), or an answer that is not bd's JSON, gives (None, False): the
    record is unreadable, which refuses a walk that must not guess (fac-as77.34.2).
    Given a timeout, a bd that does not answer within it is unreadable the same way.
    """
    result = run_bd("-C", repo, "show", bead, "--json", timeout=timeout)
    parsed = True
    try:
        shown = json.loads(result.stdout)
    except json.JSONDecodeError:
        shown = None
        parsed = False
    error = shown.get("error") if isinstance(shown, dict) else None
    if isinstance(error, str) and "no issues found" in error:
        return None, True
    if result.returncode != 0 and result.stderr:
        sys.stderr.write(result.stderr)
    if result.returncode != 0 or not parsed:
        return None, False
    row = shown[0] if isinstance(shown, list) and shown else shown
    return (row if isinstance(row, dict) else None), True


def bead_record(repo, bead, timeout=None):
    """One Bead as bd shows it, or None when bd names no such Bead or could not answer."""
    record, _readable = read_bead_record(repo, bead, timeout=timeout)
    return record


def epic_branch_of(bead):
    """The branch an Epic's epic-branch label names, or None when it names none."""
    for label in bead.get("labels") or []:
        if isinstance(label, str) and label.startswith("epic-branch:"):
            return label[len("epic-branch:") :]
    return None


def epics_carried(main):
    """The Epics develop carries that main does not, as (id, title) pairs in bd's order.

    The record is the label `factory land` left on an Epic when it landed on develop:
    an Epic branch carries one squash commit per Bead while landing puts one combined
    squash on develop, so no patch comparison against the branch can name it, however
    many commits the Epic holds. A promotion takes the label off, since main then
    carries the Epic and develop no longer carries it onto main (fac-as77.1.5).
    """
    listed = bd_json("-C", main, "list", "--all", "--label", CARRIED_ON_DEVELOP, "--json", "--limit", "0")
    if not isinstance(listed, list):
        return []
    carried = []
    for bead in listed:
        if isinstance(bead, dict):
            carried.append((str(bead.get("id", "")), str(bead.get("title", ""))))
    return carried


def _epic_branches(repo, arguments):
    """Every Epic bd lists with `arguments`, by the branch each one's label names, as
    (id, status) pairs in bd's order. Raises BeadRecordUnreadable when bd could not list
    them, so that no caller takes an unread list for no Epics."""
    listed = bd_json("-C", repo, "list", "--type", "epic", *arguments, "--json", "--limit", "0")
    if not isinstance(listed, list):
        raise BeadRecordUnreadable("bd could not list this project's Epics")
    branches = {}
    for bead in listed:
        if not isinstance(bead, dict) or not bead.get("id"):
            continue
        branch = epic_branch_of(bead)
        if branch:
            branches.setdefault(branch, []).append((str(bead["id"]), str(bead.get("status") or "")))
    return branches


def open_epic_branches(repo):
    """The open Epics by the branch each one's label names, in bd's order.

    Raises BeadRecordUnreadable when bd could not list them, as `_epic_branches` does.
    """
    held = _epic_branches(repo, ("--status", "open,in_progress,blocked,deferred"))
    return {branch: [epic for epic, _status in epics] for branch, epics in held.items()}


def epic_branches(repo):
    """Every Epic by the branch each one's label names, open ones and closed ones alike, as
    (id, status) pairs in bd's order, so a caller can tell an Epic that is closed from one
    that never stood on a branch. Raises BeadRecordUnreadable when bd could not list them."""
    return _epic_branches(repo, ("--all",))


def open_epics_on(repo, branch):
    """The ids of the open Epics whose branch this is. main and develop are never an Epic's.

    Raises BeadRecordUnreadable when bd could not list them, so that no caller takes an
    unread list for a branch without an Epic.
    """
    if branch in ("main", "develop"):
        return []
    return open_epic_branches(repo).get(branch, [])


def why_not_on(repo, bead, branch):
    """Why a Bead may not be built onto this branch, or "" when an open Epic that holds the Bead has it.

    The Epic has to hold the Bead too: on another Epic's branch the Bead would be judged
    against a Spec it is no part of.
    """
    try:
        holders = [record.get("id") for record in ancestor_records(repo, bead)]
        if not holders:
            return f"this project has no Bead {bead}: start the Run again with the id of one it has"
        if any(epic in holders for epic in open_epics_on(repo, branch)):
            return ""
    except (BeadRecordUnreadable, OSError) as failure:
        return (
            f"the Beads could not be read ({failure}), so whether {bead} belongs to an Epic is not known: "
            f"start it again once `bd show {bead}` answers"
        )
    return (
        f"{branch}, the branch this Run lands on, is not the branch of an open Epic that holds {bead}: "
        f"put {bead} under an Epic and start it from that Epic's branch"
    )


def approved_heads(labels):
    """Every head an approval stands for, with the base it was compared with ("" where none is named)."""
    found = {}
    for label in labels:
        if isinstance(label, str) and label.startswith(EPIC_REVIEW_APPROVED_ON):
            base, _colon, head = label[len(EPIC_REVIEW_APPROVED_ON):].rpartition(":")
            found.setdefault(head, set()).add(base)
        elif isinstance(label, str) and label.startswith(EPIC_REVIEW_APPROVED):
            found.setdefault(label[len(EPIC_REVIEW_APPROVED):], set())
    return found


def is_building(bead):
    """Whether an Epic's Bead carries the building label. The one reading of that label, for
    `factory epic`'s field and for factory_core/building.py alike."""
    return BUILDING in (bead.get("labels") or [])


def _kept_building_epics_path(folder):
    """The kept answer for one project's Beads folder, in the building folder, named for that folder.

    The name is a digest of the folder's own path, so two projects whose folders share a name
    keep separate answers, and a kept file can be found in the building folder by its ending.
    """
    digest = hashlib.sha256(os.path.realpath(folder).encode()).hexdigest()
    return os.path.join(BUILDING_FOLDER, f"{digest}.building-epics.json")


def _kept_building_epics(folder, signature):
    """The kept marked Epics read from a folder at `signature`, or None where none stands for it.

    A kept file that is missing, cut off, unreadable, written for another folder, or holding
    another shape or another state answers None, so the caller asks bd: a kept answer that
    cannot be read is never a failed look.
    """
    try:
        with open(_kept_building_epics_path(folder), encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(held, dict) or held.get("beads_folder") != os.path.realpath(folder):
        return None
    manifests, epics = held.get("manifests"), held.get("epics")
    if not isinstance(manifests, list) or not isinstance(epics, list) or not all(isinstance(each, str) for each in epics):
        return None
    if not all(isinstance(each, list) and len(each) == 2 and all(isinstance(word, str) for word in each) for each in manifests):
        return None
    try:
        kept_signature = tuple(sorted((each[0], base64.b64decode(each[1], validate=True)) for each in manifests))
    except ValueError:
        return None
    return epics if kept_signature == signature else None


def _keep_building_epics(folder, signature, epics):
    """Keeps one answer bd gave, beside the state it was read from, for the next look.

    Written whole under a name of this process's own and moved into place, so a look reading
    it never sees half of it, and two looks writing at once leave one whole answer or the
    other. Best effort: a kept file that cannot be written loses only the saving, never the
    answer this look has just read.
    """
    path = _kept_building_epics_path(folder)
    temporary = f"{path}.{os.getpid()}.new"
    try:
        os.makedirs(BUILDING_FOLDER, exist_ok=True)
        with open(temporary, "w", encoding="utf8") as handle:
            json.dump(
                {
                    "beads_folder": os.path.realpath(folder),
                    "manifests": [[where, base64.b64encode(bytes_held).decode()] for where, bytes_held in signature],
                    "epics": epics,
                },
                handle,
            )
            handle.write("\n")
        os.replace(temporary, path)
    except OSError:
        try:
            os.unlink(temporary)
        except OSError:
            pass


def building_epics(repo, hard_deadline=None):
    """The ids of a project's Epics marked as being built, or None where Beads could not answer.

    One listing by the building label, as `root_beads` lists by the root label: the look of
    bin/run-slots asks it for each project on this Mac, so an Epic being built goes on after a
    missed ending or a restart, whatever the watchdog's setting. So does the watchdog's own
    look, every two minutes, so the last answer stands in a file in the building folder beside
    the state of the project's Beads it was read from (`beads_signature`), and a look whose
    state is that same answers from there without asking bd. The state is taken before bd is
    asked, so a write during the read changes it after it was taken and the next look reads
    the project again. An answer bd did not give is never kept, and a project whose state
    cannot be named is asked every time."""
    folder = beads_folder(repo)
    signature = beads_signature(folder)
    if signature is not None:
        kept = _kept_building_epics(folder, signature)
        if kept is not None:
            return list(kept)
    listed = bd_json("-C", repo, "list", "--all", "--label", BUILDING, "--json", "--limit", "0", hard_deadline=hard_deadline)
    if not isinstance(listed, list):
        return None
    found = [
        str(each["id"])
        for each in listed
        if isinstance(each, dict) and each.get("id") and each.get("issue_type") in (None, "epic") and is_building(each)
    ]
    if signature is not None:
        _keep_building_epics(folder, signature, found)
    return found


def as_data(bead):
    """An Epic's facts, from its Bead."""
    labels = bead.get("labels") or []
    metadata = bead.get("metadata") if isinstance(bead.get("metadata"), dict) else {}
    return {
        "id": bead.get("id", ""), "title": bead.get("title", ""), "short_name": metadata.get("short_name", ""),
        "status": bead.get("status", ""), "priority": bead.get("priority", 2), "branch": epic_branch_of(bead) or "",
        "approved": [{"head": head, "on": sorted(bases)} for head, bases in approved_heads(labels).items()],
        "landed": "yes" if LANDING_USED in labels else "", "building": "yes" if is_building(bead) else "",
    }


def _marks(head, base):
    return [f"{EPIC_REVIEW_APPROVED}{head}", f"{EPIC_REVIEW_APPROVED_ON}{base}:{head}"]


def _put(repo, epic, labels):
    """Puts labels on an Epic, all or none."""
    for place, label in enumerate(labels):
        if not label_bead(repo, epic, label):
            for done in labels[:place]:
                label_bead(repo, epic, done, "remove")
            return False
    return True


def epic(argv):
    """`factory epic`: see the top of this module."""
    usage = verb_usage('epic')
    if len(argv) == 2 and argv[0] == "--on":
        try:
            found = open_epics_on(os.getcwd(), argv[1])
        except (BeadRecordUnreadable, OSError) as failure:
            sys.stderr.write(f"factory: {failure}\n")
            sys.exit(2)
        if not found:
            sys.exit(1)
        print("\n".join(found))
        return
    if not argv or argv[0].startswith("-"):
        sys.exit(usage)
    repo, asked, rest = os.getcwd(), argv[0], argv[1:]
    held = epic_of_bead(repo, asked)
    if held is None:
        sys.exit(f"factory: no Epic holds {asked}, or its Beads could not be read")
    facts = as_data(held)
    verb = rest[0] if rest else ""
    if verb in ("approve", "is-approved", "move-approval"):
        heads = 2 if verb == "move-approval" else 1
        if len(rest) != heads + 3 or rest[-2] != "--on":
            sys.exit(usage)
        base, name = rest[-1], str(facts["id"])
        if verb == "is-approved":
            sys.exit(0 if not facts["landed"] and any(one["head"] == rest[1] and base in one["on"] for one in facts["approved"]) else 1)
        if not _put(repo, name, _marks(rest[heads], base)):
            sys.exit(f"factory: the approval of {rest[heads]} could not be written on {name}")
        if facts["landed"]:
            label_bead(repo, name, LANDING_USED, "remove")
        if verb == "move-approval":
            for label in _marks(rest[1], base):
                label_bead(repo, name, label, "remove")
        print(f"approved {name} at {rest[heads]} against {base}")
        return
    if len(rest) > 1 or (verb and verb not in facts):
        sys.exit(usage)
    if not verb:
        print(json.dumps(facts, indent=2))
    elif verb == "approved":
        print("\n".join(one["head"] for one in facts["approved"]))
    else:
        print(facts[verb])
