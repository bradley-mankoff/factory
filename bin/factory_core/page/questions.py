"""The questions waiting on the person, as the page shows them: each in full with what it needs to be
judged by. A read that fails keeps the question last shown rather than dropping it.
"""
import copy
import json
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from factory_core.asks import LABEL, beside_question, comment_text, normalize_round, parse_ask
from factory_core.epics import epic_branch_of
from factory_core.page.reading import (
    PARALLEL_LIMIT, beads_by_id, beads_folder, closed_beads_under, project_beads, read_of_a_bead, run_json_partial,
)
from factory_core.place import BIN, FACTORY_DEMOS, file_value
from factory_core.projects import is_root_bead, same_repo
from factory_core.reads import text_or_none
from typing import NamedTuple


def shaped_asks(asks):
    """Asks as `factory asks` gives them, in the page's own shape.

    Each Ask rides along as factory asks gives it: its Bead, its Run when it is a
    gate, its kind, its question word for word, its demo video link when it has
    one, when it was asked and the pane that asked it, and — a grilling round's
    parts as `round`, a landing's change as `change` — beside its readable
    question. An Ask list that cannot be read is no Asks here, never a guess at one.
    """
    if not isinstance(asks, list):
        return []
    found = []
    for ask in asks:
        if not isinstance(ask, dict):
            continue
        bead = text_or_none(ask.get("bead"))
        if bead is None:
            continue
        entry = {
            "bead": bead,
            "run": text_or_none(ask.get("run")),
            "kind": ask.get("kind") if isinstance(ask.get("kind"), str) else "",
            "question": ask.get("question") if isinstance(ask.get("question"), str) else "",
            "video": text_or_none(ask.get("video")),
            "asking_pane": text_or_none(ask.get("asking_pane")),
            "asked": text_or_none(ask.get("asked")),
        }
        round_parts = normalize_round(ask.get("round"))
        if round_parts is not None:
            entry["round"] = round_parts
        change = text_or_none(ask.get("change"))
        if change:
            entry["change"] = change
        entry["video"], entry["video_gone"] = ask_video_address(entry)
        found.append(entry)
    return found


def gate_asks(repo):
    """A project's Human gates, from `factory asks --gates --json --project`.

    A gate lives in Archon's queue alone, so the page still asks bin/factory for
    it — the one Archon read left near the page, and never this server's own
    (fac-as77.24.7). The Bead Asks beside the gates are not read here: this
    build already read the project's Beads, and they name its open Asks
    (bead_asks), so asking factory for them too cost two labelled bd reads
    and a read of every answered Ask's comments on every build
    (fac-as77.24.14). The gates printed are handed back with whether the
    read finished (run_json_partial): a read that failed but printed some
    gates is used, and marked unfinished, never thrown away whole.
    """
    raw, complete, _stderr = run_json_partial([os.path.join(BIN, "factory"), "asks", "--gates", "--open", "--json", "--project", repo])
    if not isinstance(raw, list):
        return [], False
    return shaped_asks(raw), complete


def gates_reader_covers(reader, repo):
    """Whether the gates read through `reader` are `repo`'s gates.

    The bulk gates read keys gates by the reader its group was read
    through — its main checkout when listed, else its first listed
    checkout — so a linked checkout listed beside its main checkout takes
    its gates from that reader, through the store both checkouts share:
    the gates are `repo`'s when the two paths name the same folder or
    their Beads folders are the same folder (fac-as77.24.14).
    """
    if not isinstance(reader, str) or not reader:
        return False
    return same_repo(reader, repo) or os.path.realpath(beads_folder(reader)) == os.path.realpath(beads_folder(repo))


def gate_asks_by_repo():
    """Every listed project's Human gates in one bin/factory read, by reader repo.

    `factory asks --gates --json` with no project asks the queue of each
    project with a paused Run inside bin/factory, in parallel there, and
    names the reader each gate came from, so a whole page build pays one
    factory start instead of one per project (fac-as77.24.14). Beside the
    gates by reader it hands back the readers whose gates read did not
    finish — Archon refused the paused Runs, the queue or a Run behind a
    gate, or the read was cut off — named by bin/factory on its standard
    error (`factory: unfinished gates:`),
    or None when the read could not be answered at all or named no
    unfinished reader though it did not finish, so the caller cannot
    tell which projects finished and keeps every project's gates last
    shown. A read that exits well naming no unfinished reader hands back
    an empty set: every reader finished, so an answered gate leaves even
    while another project's read is still being refused (fac-as77.24.14).
    """
    raw, complete, stderr = run_json_partial([os.path.join(BIN, "factory"), "asks", "--gates", "--open", "--json"])
    grouped = {}
    if isinstance(raw, list):
        for ask in raw:
            if isinstance(ask, dict):
                grouped.setdefault(ask.get("repo"), []).append(ask)
    shaped = {reader: shaped_asks(group) for reader, group in grouped.items()}
    if not isinstance(raw, list):
        return shaped, None
    prefix = "factory: unfinished gates: "
    for line in (stderr or "").splitlines():
        if line.startswith(prefix):
            try:
                named = json.loads(line[len(prefix):])
            except json.JSONDecodeError:
                named = None
            if isinstance(named, list) and all(isinstance(reader, str) for reader in named):
                return shaped, set(named)
    return shaped, set() if complete else None


# The Runs last named by runs_waiting_on_a_question, by the reader each gate was read through.
_LAST_WAITING_RUNS = {}


def runs_waiting_on_a_question():
    """The Runs an open question on the main page waits for, for the Runs page to link to.

    Only a gate waits on a Run, so this reads the gates alone and makes no picture of the main
    page, which would read every project's Beads first. A project whose gates read did not finish
    keeps the Runs last named for it, as the main page keeps its gates.
    """
    global _LAST_WAITING_RUNS
    gates, unfinished = gate_asks_by_repo()
    kept = _LAST_WAITING_RUNS if unfinished is None else {reader: _LAST_WAITING_RUNS.get(reader, set()) for reader in unfinished}
    named = {reader: {ask["run"] for ask in asks if ask["run"]} for reader, asks in gates.items()}
    _LAST_WAITING_RUNS = {reader: named.get(reader, set()) | kept.get(reader, set()) for reader in {*named, *kept}}
    return set().union(*_LAST_WAITING_RUNS.values())


# The last Ask read for each Bead, by (Beads folder, Bead id), and the last
# whole Ask list shown for each project, by Beads folder: a read that could
# not finish keeps what was last read instead of dropping a question for
# slowness alone, the Bead's own `waiting-on-human` label still standing in
# the Beads just read (fac-as77.24.14, fac-as77.141). Holds page-shaped Asks
# only, replaced whole whenever a read finishes, and noted whenever Asks
# are remembered as shown, from whichever read showed them.
_LAST_BEAD_ASK = {}


_LAST_BEAD_ASK_LOCK = threading.Lock()


_LAST_SHOWN_ASKS = {}


_LAST_SHOWN_ASKS_LOCK = threading.Lock()


def last_shown_asks(repo):
    """The Asks last shown for a project, as the page showed them."""
    with _LAST_SHOWN_ASKS_LOCK:
        return copy.deepcopy(_LAST_SHOWN_ASKS.get(beads_folder(repo), []))


# What a spec-review or landing Ask carries for the person to judge by, recomputed
# from the project's Beads on each read. A round's parts and a landing's change are
# not here: they belong to one Ask's own comment, so a missing one means none was
# given, never that an earlier Ask's is carried over.
JUDGING_CONTEXT_FIELDS = ("spec", "closed_beads", "change_branch", "landing_context_unread")


def _last_shown_by_key(folder):
    """The Ask last shown per (Bead, Run) for the store in `folder`, by that key.

    The per-Bead entries stand first and the whole list last shown over
    them, so an Ask a read hands back with no judging context of its own
    (the fallback's printed list, a fresh comments entry, the answer
    path's read) can still be given the context it last showed instead of
    blanked when the read that would recompute it cannot finish
    (fac-as77.24.14). Takes a plain snapshot under each lock in turn,
    never both at once.
    """
    last = {}
    with _LAST_BEAD_ASK_LOCK:
        for (stored_folder, bead_id), ask in _LAST_BEAD_ASK.items():
            if stored_folder == folder and isinstance(ask, dict):
                last[(bead_id, None)] = copy.deepcopy(ask)
    with _LAST_SHOWN_ASKS_LOCK:
        for ask in copy.deepcopy(_LAST_SHOWN_ASKS.get(folder, [])):
            if isinstance(ask, dict) and ask.get("bead"):
                last[(ask["bead"], ask.get("run"))] = ask
    return last


def _carry_judging_context(ask, prior):
    """Gives `ask` the judging context of `prior`, an earlier showing of the same kind of Ask, where it carries none."""
    if prior is None or prior.get("kind") != ask.get("kind"):
        return
    for field in JUDGING_CONTEXT_FIELDS:
        if field not in ask and field in prior:
            ask[field] = copy.deepcopy(prior[field])


def _remember_shown_in(folder, asks):
    """Notes `asks` as the ones now shown for the store in `folder`.

    A Bead Ask among them is also noted as the Ask last read for its
    Bead: an Ask first shown through the bin/factory fallback (its
    Beads unreadable, so no comments were ever read) or by a
    background patch is kept the same way when a later comments read
    cannot finish, instead of vanishing for slowness alone. A gate
    (an Ask carrying its Run) is never noted per-Bead: gates are kept
    from the last shown only by their own unfinished read.

    An Ask handed here carrying no judging context of its own (the
    answer path's read computes none) takes the context last shown
    for the same Bead and Run and kind, so remembering it does not
    blank the Spec a later failed read must keep. An Ask carrying
    context its own read computed — an empty Spec included — keeps
    exactly that.
    """
    previous = _last_shown_by_key(folder)
    shown = copy.deepcopy(list(asks))
    for ask in shown:
        if isinstance(ask, dict):
            _carry_judging_context(ask, previous.get((ask.get("bead"), ask.get("run"))))
    with _LAST_SHOWN_ASKS_LOCK:
        _LAST_SHOWN_ASKS[folder] = shown
    with _LAST_BEAD_ASK_LOCK:
        for ask in shown:
            if isinstance(ask, dict) and ask.get("bead") and ask.get("run") is None:
                _LAST_BEAD_ASK[(folder, ask["bead"])] = copy.deepcopy(ask)


def remember_shown_asks(repo, asks):
    """Notes `asks` as the ones now shown for a project, beside its Beads folder."""
    _remember_shown_in(beads_folder(repo), asks)


def merged_with_last_shown(repo, asks):
    """`asks` beside every last-shown Ask it does not already carry, printed first.

    The whole union an unfinished read shows when the project's Beads
    could not be read at all, so nothing in that read names what is still
    open: what it printed stands as read, and no question it failed to
    read vanishes. Where the Beads were read this merge is never used —
    bead_asks already keeps the last Ask read for each Bead still
    carrying its label, and an unfinished gates read puts back only the
    gates last shown (merged_gates_with_last_shown) — so a Bead Ask the
    Beads just read as answered leaves the page even while another Bead's
    comments read could not finish (fac-as77.24.14).
    """
    return _with_unseen(asks, last_shown_asks(repo))


def _with_unseen(asks, earlier):
    """`asks`, then every Ask of `earlier` whose (Bead, Run) they do not already carry."""
    merged = list(asks)
    seen = {(ask.get("bead"), ask.get("run")) for ask in merged}
    for ask in earlier:
        key = (ask.get("bead"), ask.get("run"))
        if key not in seen:
            seen.add(key)
            merged.append(ask)
    return merged


def merged_gates_with_last_shown(repo, gates):
    """`gates` beside every last-shown gate it does not already carry, printed first.

    The merge an unfinished gates read shows. A gate is an Ask carrying
    its Run; a Bead Ask carries none and is never put back here, because
    when the Beads were read bead_asks has already kept the last Ask read
    for each Bead still carrying `waiting-on-human`, and a Bead Ask
    missing from that read is answered in the Beads just read. Putting
    last-shown Bead Asks back beside an unfinished read would keep every
    answered question of the project on the page for as long as any one
    read in it kept failing (fac-as77.24.14).
    """
    return _with_unseen(gates, [ask for ask in last_shown_asks(repo) if ask.get("run") is not None])


def fallback_asks(repo):
    """A project's open Asks read whole through bin/factory, for when its Beads cannot be read: (read, shown, complete).

    `read` is what this read printed. `shown` is that beside the Asks last
    shown when the read did not finish, or those alone when it printed
    nothing readable, so a failed read never drops a project's questions
    (fac-as77.24.14).
    """
    raw, complete, _stderr = run_json_partial([os.path.join(BIN, "factory"), "asks", "--open", "--json", "--project", repo])
    read = shaped_asks(raw)
    complete = complete and isinstance(raw, list)
    return read, read if complete else merged_with_last_shown(repo, read), complete


class BeadAsks(NamedTuple):
    """One read of a project's Bead Asks: what to show, and what the read proves."""

    asks: list
    complete: bool  # every comments read finished
    fresh: set  # the Beads whose comments are read as they stand now
    labelled: set  # the Beads still carrying the label


def bead_asks(repo, beads):
    """A project's open Bead Asks, as BeadAsks.

    The `waiting-on-human` label on a Bead is the Ask's state, exactly as
    `factory asks` finds it, and the latest Ask comment on such a Bead holds
    its fields, read with bin/factory's own parse_ask so the page and
    `factory asks` cannot disagree about a question. An Ask with no recorded
    asker is the project's Project Manager's, as factory asks reads it. A
    Bead holding no Ask comment contributes no Ask, never a guess at one. A
    Bead whose comments bd cannot read — cut off at this server's limit, or
    refused — keeps the Ask last shown for that Bead (read from its
    comments, shown through the fallback read, or shown by a patch)
    while its label still stands in these Beads, and the read is
    marked unfinished: slowness alone
    never turns a shown question into no question (fac-as77.24.14). The
    comments reads run together — they are bd startups waited on, not work
    here — and keep the Beads' order, so re-reading one project waits on the
    slowest of them, not their sum.
    """
    manager_pane = file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_PM_AGENT") or None
    candidates = [
        bead_id
        for bead in beads
        if isinstance(bead, dict)
        and LABEL in (bead.get("labels") or [])
        and (bead_id := text_or_none(bead.get("id"))) is not None
    ]
    folder = beads_folder(repo)
    # A Bead no longer carrying the label in these Beads takes its last-read
    # Ask with it, so a later label cannot resurrect it through a failed read.
    with _LAST_BEAD_ASK_LOCK:
        for key in [key for key in _LAST_BEAD_ASK if key[0] == folder and key[1] not in candidates]:
            del _LAST_BEAD_ASK[key]
    if not candidates:
        return BeadAsks([], True, set(), set())

    def entry_for(bead_id):
        comments = read_of_a_bead(repo, "comments", bead_id)
        if comments is None:
            with _LAST_BEAD_ASK_LOCK:
                kept = _LAST_BEAD_ASK.get((folder, bead_id))
            if kept is None:
                # Shown through a path that never read its comments
                # (the fallback, a patch) and was never noted per-Bead:
                # the whole list last shown for this store is the last
                # read of it there is. Its label stands in these Beads
                # — it is a candidate — so keeping it matches the last
                # read above, and an Ask the Beads read as answered is
                # never a candidate to be kept at all.
                with _LAST_SHOWN_ASKS_LOCK:
                    shown = _LAST_SHOWN_ASKS.get(folder, [])
                kept = next(
                    (
                        ask
                        for ask in shown
                        if isinstance(ask, dict) and ask.get("bead") == bead_id and ask.get("run") is None
                    ),
                    None,
                )
                if kept is not None:
                    with _LAST_BEAD_ASK_LOCK:
                        _LAST_BEAD_ASK[(folder, bead_id)] = copy.deepcopy(kept)
            return (copy.deepcopy(kept) if kept is not None else None), False, False
        fields = None
        for comment in reversed(comments):
            fields = parse_ask(comment_text(comment))
            if fields:
                break
        if not fields:
            with _LAST_BEAD_ASK_LOCK:
                _LAST_BEAD_ASK.pop((folder, bead_id), None)
            return None, True, True
        entry = {
            "bead": bead_id,
            "run": None,
            "kind": fields.get("kind") if isinstance(fields.get("kind"), str) else "",
            "question": fields.get("question") if isinstance(fields.get("question"), str) else "",
            "video": text_or_none(fields.get("video")),
            "asking_pane": text_or_none(fields.get("asking_pane")) or manager_pane,
            "asked": text_or_none(fields.get("asked")),
        }
        entry.update(beside_question(fields))
        entry["video"], entry["video_gone"] = ask_video_address(entry)
        with _LAST_BEAD_ASK_LOCK:
            # A fresh comments entry carries no judging context —
            # ask_context recomputes it from the project's Beads — so
            # it takes the context last read for this Bead (same kind)
            # rather than overwriting it with nothing: when the Spec
            # read below cannot finish, that context is what stands.
            _carry_judging_context(entry, _LAST_BEAD_ASK.get((folder, bead_id)))
            _LAST_BEAD_ASK[(folder, bead_id)] = copy.deepcopy(entry)
        return entry, True, True

    with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(candidates))) as pool:
        read = list(pool.map(entry_for, candidates))
    asks = [entry for entry, _finished, _fresh in read if entry is not None]
    fresh = {bead_id for bead_id, (_entry, _finished, was_fresh) in zip(candidates, read) if was_fresh}
    return BeadAsks(asks, all(finished for _entry, finished, _fresh in read), fresh, set(candidates))


def open_asks(repo, bead=None, run=None):
    """A project's open Asks as factory asks reads them now, gates first: (Asks, absent_proven).

    The answer path looks one Ask up here before recording anything, so it
    reads the gates and the Bead Asks whole — the same read the page build
    makes from its Beads, with bin/factory's whole open read as the fallback
    when bd cannot read the project's Beads at all. Hands back only what
    this read freshly read — the questions `factory asks` printed, however
    it exited (fac-as77.141.6), beside the Bead Asks whose comments read
    finished — never handed back as read what it merely kept from the
    last read. Beside them it answers one narrower question than whether
    the whole read finished: whether this read proves the sought Ask
    (`bead`, and its `run` for a gate) absent when it is not among them.
    A Bead Ask is proven absent when the Beads just read carry no
    `waiting-on-human` label on its Bead, or when its comments were
    freshly read and held no Ask — another Bead's unfinished comments
    read and an unfinished gates read prove nothing about it, so an
    answered question still answers no longer open while either is still
    failing. A gate is proven absent when its gates read finished. On the
    fallback, where no Beads were read, only a finished whole read proves
    either absent. A miss the read does not prove absent says the
    questions could not be read instead of calling a shown question no
    longer open (fac-as77.24.14). What the page shows is remembered as
    last shown beside the fresh read: gates put back from the last shown
    only when their own read did not finish, Bead Asks as bead_asks kept
    them, and the whole last shown only on the fallback.
    """
    beads = project_beads(repo)
    if beads is None:
        read, shown, complete = fallback_asks(repo)
        remember_shown_asks(repo, shown)
        return read, complete
    gates, gates_complete = gate_asks(repo)
    from_beads = bead_asks(repo, beads)
    shown_gates = gates if gates_complete else merged_gates_with_last_shown(repo, gates)
    remember_shown_asks(repo, shown_gates + from_beads.asks)
    fresh = gates + [ask for ask in from_beads.asks if ask.get("bead") in from_beads.fresh]
    if run:
        absent_proven = gates_complete
    elif bead is not None:
        absent_proven = bead not in from_beads.labelled or bead in from_beads.fresh
    else:
        absent_proven = gates_complete and from_beads.complete
    return fresh, absent_proven


def video_file_present(path):
    """Whether path is a video file with bytes in it: an empty file plays nothing."""
    try:
        return os.path.isfile(path) and os.path.getsize(path) > 0
    except OSError:
        return False


def named_video_in(question):
    """The demo video an Ask's question names, as written, or None.

    A Manager naming a landing or gate video in the question it puts writes the
    video's private link or its file path there, so the first address or path in
    the text ending in .mp4 is the video the Ask belongs to.
    """
    match = re.search(r"https?://[^\s\"'<>]+\.mp4|/[^\s\"'<>]+\.mp4", question or "")
    return match.group(0) if match else None


def ask_video_address(ask):
    """An Ask's playable video address and whether its video is gone: (address, gone).

    A published address rides along as `factory asks` gives it, and the page plays
    it directly. A video in the demos folder with no published address — the
    Profile names no DEMOS_URL, so no link was made — is addressed through this
    server's own /demos/ route instead, by the Run's file for a gate or by the
    path the question names for a landing Ask. A named video that is not in the
    folder, and a gate whose Run's file is not there, is gone: the page says so
    in a plain line rather than offering a player for nothing. A video with no
    address and nothing gone is an Ask with no video at all.
    """
    if ask["video"]:
        return ask["video"], False
    # FACTORY_DEMOS, loaded from bin/factory rather than named again here,
    # is the one folder both halves of this server read: the page data that
    # addresses a video and the /demos/ route that serves it. Reading it from a
    # project could let the two halves name different folders, so neither does.
    folder = os.path.realpath(FACTORY_DEMOS)
    named = named_video_in(ask["question"])
    if named is not None and named.startswith(("http://", "https://")):
        return named, False
    if named is not None:
        try:
            resolved = os.path.realpath(named)
        except ValueError:
            return None, True
        if os.path.commonpath([folder, resolved]) == folder:
            if video_file_present(resolved):
                return "demos/" + os.path.relpath(resolved, folder).replace(os.sep, "/"), False
            return None, True
    run = ask["run"]
    if run:
        name = os.path.basename(run)
        if not name.endswith(".mp4"):
            name += ".mp4"
        if video_file_present(os.path.join(folder, name)):
            return "demos/" + name, False
        if ask["kind"] == "gate":
            return None, True
    return None, False


# What a spec-review Ask carries in place of its Spec when no Spec was
# ever read for it: the page renders it under the question as the Spec's
# first section, so a failed read says so on the page instead of
# offering Yes with nothing to judge (fac-as77.24.14).
SPEC_COULD_NOT_BE_READ = "The Spec could not be read."


def _carries_read_landing_context(ask):
    """Whether `ask` carries closed Beads or a branch that some read answered, not the unread mark's empty ones."""
    return ask.get("landing_context_unread") is not True and (
        isinstance(ask.get("closed_beads"), list) or isinstance(ask.get("change_branch"), str)
    )


def ask_context(asks, beads, repo):
    """What each Ask adds beyond its question, read from the project's Beads (fac-ook.13).

    A spec-review Ask carries the Spec it asks about — the description of the
    Epic it sits on, where the Spec lives — and a landing Ask carries that
    Epic's closed Beads and the branch its Epic lands from, the branch its
    epic-branch label names, so the person judges each from what is on the
    page rather than from the question alone. The page shows the change the
    Ask names (`change`, an address or a branch), or else this branch,
    whatever the question says: a landing by squash opens no pull request,
    so its change is a branch and the page shows it as plain text. A
    promotion's landing Ask sits on the project root, which no
    epic-branch label gives a branch; the branch it promotes is develop —
    the branch factory land --promote moves onto main — and that is the
    branch the page shows when the Ask names no change. Every other kind
    carries neither: its question, video and answer controls stay exactly
    as they were. The Beads are the ones this build already read for the
    project, so the context costs no extra read beyond a spec-review Ask's
    own Bead, whose description the brief read left behind. A read that
    cannot finish never blanks what was last read: a Spec whose own
    `bd show` is refused or cut off keeps the Spec last read for that
    Bead — the one this Ask arrived carrying, or the one last shown
    for it — and where no Spec was ever read the Ask carries the words
    "The Spec could not be read." in its place, so the page says so
    under the question rather than offering judgement with nothing to
    judge. An Ask whose Bead these Beads do not name (a fallback read's
    Asks, these Beads themselves unread, or the last finished read
    predating the Epic the Ask sits on) likewise keeps the Spec,
    closed Beads and branch last shown for it, rather than empty
    ones — with one exception each: a spec-review Ask in that case
    still tries its own `bd show`, for these Beads not naming the
    Epic says nothing about whether the show read answers, and only
    a show read that cannot finish keeps the last Spec or says it
    could not be read; and a landing Ask for which no closed Beads
    or branch was ever read carries `landing_context_unread`, so
    the page says its closed Beads and branch could not be read
    rather than offering judgement with empty ones. Context these
    Beads do name is recomputed whole, an empty Spec, no closed
    Beads or no branch included: only a failed read keeps the last
    one.
    """
    by_id = beads_by_id(beads)
    shown_contexts = _last_shown_by_key(beads_folder(repo))
    for ask in asks:
        # The context this Ask arrived carrying (kept by bead_asks when
        # a comments read could not finish, handed here whole by the
        # last shown list a fallback merged back), beside the context
        # last shown for this Bead and Run: a failed read keeps the
        # last of these instead of blanking what the person is judging.
        prior = shown_contexts.get((ask.get("bead"), ask.get("run"))) or {}
        prior_spec = ask.get("spec") if isinstance(ask.get("spec"), str) and ask.get("spec") else prior.get("spec") if isinstance(prior.get("spec"), str) else ""
        prior_closed = ask.get("closed_beads") if isinstance(ask.get("closed_beads"), list) else prior.get("closed_beads") if isinstance(prior.get("closed_beads"), list) else []
        prior_branch = ask.get("change_branch") if isinstance(ask.get("change_branch"), str) and ask.get("change_branch") else prior.get("change_branch") if isinstance(prior.get("change_branch"), str) else ""
        # Whether a landing context was ever read for this Ask: one it
        # arrived carrying, or the one last shown for it, closed Beads
        # or branch present and neither marked unread. An Ask carrying
        # the unread mark itself was never read — its empty closed
        # Beads are the mark's, not a read's — so the mark stands
        # through a spell of cut-off reads instead of clearing itself
        # by being kept (fac-as77.24.14).
        had_landing_context = _carries_read_landing_context(ask) or _carries_read_landing_context(prior)
        ask.pop("landing_context_unread", None)
        ask["spec"] = ""
        ask["closed_beads"] = []
        ask["change_branch"] = ""
        if ask["kind"] == "spec-review":
            epic = by_id.get(ask["bead"])
            if epic is not None and isinstance(epic.get("description"), str):
                ask["spec"] = epic["description"]
            else:
                # The brief Beads read leaves descriptions behind, and a
                # spec-review Ask is the one place the page shows one: fetch
                # this Bead's alone, never the project's whole text again.
                # Tried also when these Beads do not name the Epic at all
                # — the last finished read predates it, or none ever
                # finished — for not naming it says nothing about whether
                # its own show read answers (fac-as77.24.14).
                shown = read_of_a_bead(repo, "show", ask["bead"])
                shown_bead = shown[0] if shown else None
                if isinstance(shown_bead, dict) and isinstance(shown_bead.get("description"), str):
                    ask["spec"] = shown_bead["description"]
                elif isinstance(shown_bead, dict):
                    # The show read answered and this Bead carries no
                    # description: an empty Spec, as read. Only a show
                    # read that could not answer keeps the last Spec.
                    ask["spec"] = ""
                else:
                    # Refused, or cut off at this server's limit: the
                    # Spec last read stands, and where none was ever
                    # read the Ask says the Spec could not be read.
                    ask["spec"] = prior_spec or SPEC_COULD_NOT_BE_READ
        elif ask["kind"] == "landing":
            epic = by_id.get(ask["bead"])
            if epic is not None:
                ask["closed_beads"] = closed_beads_under(beads, ask["bead"])
                ask["change_branch"] = epic_branch_of(epic)
                if not ask["change_branch"] and is_root_bead(epic):
                    ask["change_branch"] = "develop"
                # Read, however empty: no closed Beads and no branch is
                # what these Beads answer, so nothing here is unread.
                ask["landing_context_unread"] = False
            else:
                # These Beads do not name this Epic — the project's own
                # read could not finish and the fallback named the Ask,
                # or the last finished read predates the Epic: the
                # closed Beads and branch last read stand, and where
                # none was ever read the Ask says so instead of
                # offering judgement with empty ones (fac-as77.24.14).
                ask["closed_beads"] = copy.deepcopy(prior_closed)
                ask["change_branch"] = prior_branch
                ask["landing_context_unread"] = not had_landing_context
    return asks
