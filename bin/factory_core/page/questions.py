"""The questions waiting on the person, as the page shows them: each in full with what it needs to be
judged by. A read that fails keeps the question last shown rather than dropping it.
"""
import copy
import json
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from factory_core import plain as plain_module
from factory_core.asks import LABEL, latest_ask_in, named_manager_pane, normalize_round
from factory_core.epics import epic_branch_of
from factory_core.page.reading import (
    PARALLEL_LIMIT, archon_timeout_seconds, beads_by_id, beads_folder, closed_beads_under, profile_value,
    read_of_a_bead, run_json_partial,
)
from factory_core.place import BIN, FACTORY_DEMOS
from factory_core.projects import is_root_bead, same_repo
from factory_core.reads import run_bounded, text_or_none
from urllib.parse import unquote, urlsplit


def shaped_asks(asks):
    """Asks as `factory asks` or a Bead's own comment gives them, in the page's own shape.

    Each Ask rides along as factory asks gives it: its id, its Bead, its Run when it is a
    gate, its kind, its question word for word, its demo links when it has
    them — a slideshow's beside a video's, each only for its kind — when it was
    asked and the pane that asked it, and — a grilling round's
    parts as `round`, a landing's change as `change` — beside its readable
    question. Under PLAIN_WORDS=on the question and round are his version and `original`,
    `original_round` and `not_reworded` ride beside them as factory asks gave them, as
    `bead_asks` adds them for the Asks it reads itself. An Ask list that cannot be read
    is no Asks here, never a guess at one.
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
            "id": text_or_none(ask.get("id")),
            "bead": bead,
            "run": text_or_none(ask.get("run")),
            "kind": ask.get("kind") if isinstance(ask.get("kind"), str) else "",
            "question": ask.get("question") if isinstance(ask.get("question"), str) else "",
            "video": text_or_none(ask.get("video")),
            "slideshow": text_or_none(ask.get("slideshow")),
            "asking_pane": text_or_none(ask.get("asking_pane")),
            "asked": text_or_none(ask.get("asked")),
        }
        round_parts = normalize_round(ask.get("round"))
        if round_parts is not None:
            entry["round"] = round_parts
        original = ask.get("original")
        if isinstance(original, str):
            entry["original"] = original
        original_round = normalize_round(ask.get("original_round"))
        if original_round is not None:
            entry["original_round"] = original_round
        if ask.get("not_reworded") is True:
            entry["not_reworded"] = True
        change = text_or_none(ask.get("change"))
        if change:
            entry["change"] = change
        entry.update(ask_demo(entry))
        found.append(entry)
    return found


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


def _asks_page_env():
    """The environment one `factory asks` read for a page runs under: the page's Archon limit
    in each of the FACTORY_ASKS_* names the command already reads, so it ends its own reads
    at that limit and reaps them itself (fac-as77.24.16)."""
    seconds = str(archon_timeout_seconds())
    return {
        "FACTORY_ASKS_READ_TIMEOUT_SECONDS": seconds,
        "FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS": seconds,
        "FACTORY_ASKS_TIMEOUT_SECONDS": seconds,
    }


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
    or None when the read could not be answered at all, named no
    unfinished reader though it did not finish, or Archon could not say which Runs are
    paused (`factory: skipped every gate:`), so every reader is named unfinished though
    no queue was asked and the caller cannot tell which projects finished. None keeps
    every project's gates last shown. Whether a project stays on the page for questions
    this read could not finish is not decided here: `build_data` decides it by what
    stood on the page in the build last shown. A read that exits well naming no
    unfinished reader hands back
    an empty set: every reader finished, so an answered gate leaves even
    while another project's read is still being refused (fac-as77.24.14).
    """
    # The page's own Archon limit (fac-as77.24.16): this read reaches Archon
    # for a page, so a hanging queue ends the build at that limit instead of
    # at bin/factory asks' own whole-command limit, which stands for its
    # other callers. The command gets that limit through its own environment
    # (`_asks_page_env`) and so ends and reaps its Archon reads itself; this
    # runner's timeout is that limit plus a grace for it to print and exit,
    # a backstop only. Cut off, the command prints what it read with its
    # unfinished readers named, or nothing readable here where the backstop
    # fired, and either way the gates last shown stand where its read did
    # not finish.
    raw, complete, stderr = run_json_partial(
        [os.path.join(BIN, "factory"), "asks", "--gates", "--open", "--json"],
        timeout=archon_timeout_seconds() + 2, env=_asks_page_env(),
    )
    grouped = {}
    if isinstance(raw, list):
        for ask in raw:
            if isinstance(ask, dict):
                grouped.setdefault(ask.get("repo"), []).append(ask)
    shaped = {reader: shaped_asks(group) for reader, group in grouped.items()}
    if not isinstance(raw, list):
        return shaped, None
    if any(line.startswith("factory: skipped every gate:") for line in (stderr or "").splitlines()):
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


# Whether the gates last shown for each project were read whole, by Beads folder, remembered with
# those gates themselves: an unfinished gates read merges them back beside what it read, and the
# next read's wholeness is never guessed from the list it kept (fac-as77.24.16). Apart from
# whether the Beads' questions were read whole, which each build reads for itself.
_LAST_GATES_WHOLE = {}


def last_gates_whole(repo):
    """Whether the gates last shown for a project were read whole, or None when no gates read was ever remembered for it."""
    with _LAST_SHOWN_ASKS_LOCK:
        return _LAST_GATES_WHOLE.get(beads_folder(repo))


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
    (the fallback's printed list, a fresh comments entry) can still be
    given the context it last showed instead of blanked when the read that
    would recompute it cannot finish (fac-as77.24.14). Takes a plain
    snapshot under each lock in turn, never both at once.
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


# Questions answered through the page, by (Beads folder, Bead, Run, ask id): a build or a
# quick re-read that read one before its answer finishes after it and would write it back into
# the last shown, so the memory refuses it by its id forever after (fac-as77.24.16). Keyed by
# the id because the same Bead, or the same Run, can carry a later question of its own, which
# this must not refuse. Kept for the server's lifetime: one small entry per answered question.
_ANSWERED_ASKS = {}


_ANSWERED_ASKS_LOCK = threading.Lock()


def _was_answered(folder, ask):
    """Whether `ask` is one the page recorded an answer to, by its id, for the store in `folder`."""
    if not isinstance(ask, dict) or not ask.get("id"):
        return False
    with _ANSWERED_ASKS_LOCK:
        return (ask.get("bead"), ask.get("run"), ask.get("id")) in _ANSWERED_ASKS.get(folder, ())


def _remember_shown_in(folder, asks, gates_whole=None):
    """Notes `asks` as the ones now shown for the store in `folder`.

    Asks the page has already answered are not noted, however fresh the read that made them
    began: a build that read a question before its answer must not write it back when it lands
    in this memory (fac-as77.24.16). A Bead Ask among the rest is also noted as the Ask last
    read for its Bead: an Ask first shown through the bin/factory fallback (its
    Beads unreadable, so no comments were ever read) or by a
    background patch is kept the same way when a later comments read
    cannot finish, instead of vanishing for slowness alone. A gate
    (an Ask carrying its Run) is never noted per-Bead: gates are kept
    from the last shown only by their own unfinished read.
    """
    shown = [ask for ask in copy.deepcopy(list(asks)) if not _was_answered(folder, ask)]
    with _LAST_SHOWN_ASKS_LOCK:
        _LAST_SHOWN_ASKS[folder] = shown
        if gates_whole is not None:
            _LAST_GATES_WHOLE[folder] = bool(gates_whole)
    with _LAST_BEAD_ASK_LOCK:
        for ask in shown:
            if isinstance(ask, dict) and ask.get("bead") and ask.get("run") is None:
                _LAST_BEAD_ASK[(folder, ask["bead"])] = copy.deepcopy(ask)


def remember_shown_asks(repo, asks, gates_whole=None):
    """Notes `asks` as the ones now shown for a project, beside its Beads folder.

    `gates_whole`, where the read that made them read the gates, is remembered with them;
    a patch, which reads no gates of its own, leaves the remembered answer standing."""
    _remember_shown_in(beads_folder(repo), asks, gates_whole)


def forget_answered_ask(repo, bead, run, ask_id):
    """Forgets the question (`bead`, `run`, `ask_id`) the page just answered, for good.

    Called the moment an answer was recorded or given to Archon, for a Bead question and a
    gate alike: it leaves the whole list last shown and the per-Bead memory, and its id is
    remembered in `_ANSWERED_ASKS`, so a build or a quick re-read that read it before the
    answer cannot write it back when it lands in `_remember_shown_in`, and no later merge
    from the last shown puts it on the page again while a read cannot finish
    (fac-as77.24.16). A later question on the same Bead or Run carries another id and is
    not refused."""
    folder = beads_folder(repo)

    def gone(ask):
        return (
            isinstance(ask, dict)
            and ask.get("bead") == bead
            and ask.get("run") == run
            and ask.get("id") in (ask_id, None)
        )

    with _ANSWERED_ASKS_LOCK:
        _ANSWERED_ASKS.setdefault(folder, set()).add((bead, run, ask_id))
    with _LAST_SHOWN_ASKS_LOCK:
        shown = _LAST_SHOWN_ASKS.get(folder)
        if shown:
            _LAST_SHOWN_ASKS[folder] = [ask for ask in shown if not gone(ask)]
    with _LAST_BEAD_ASK_LOCK:
        kept = _LAST_BEAD_ASK.get((folder, bead))
        if kept is not None and gone(kept):
            del _LAST_BEAD_ASK[(folder, bead)]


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
    comments read could not finish (fac-as77.24.14). An answered question is never among
    what is merged back, however it got into the last shown (fac-as77.24.16).
    """
    folder = beads_folder(repo)
    return _with_unseen(asks, [ask for ask in last_shown_asks(repo) if not _was_answered(folder, ask)])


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
    read in it kept failing (fac-as77.24.14). An answered gate is never merged back either
    (fac-as77.24.16).
    """
    folder = beads_folder(repo)
    return _with_unseen(
        gates,
        [ask for ask in last_shown_asks(repo) if ask.get("run") is not None and not _was_answered(folder, ask)],
    )


def fallback_asks(repo):
    """A project's open Asks read through bin/factory, for when its Beads cannot be read: (Asks, whole).

    What this read printed, beside the Asks last shown when it did not
    finish, or those alone when it printed nothing readable, so a failed
    read never drops a project's questions (fac-as77.24.14). Whether it
    read whole is this read's own answer, never guessed from the Asks it
    kept: an unfinished first read remembered as last shown is still not
    whole on the next poll (fac-as77.24.16).
    """
    raw, complete, _stderr = run_json_partial(
        [os.path.join(BIN, "factory"), "asks", "--open", "--json", "--project", repo],
        timeout=archon_timeout_seconds() + 2, env=_asks_page_env(),
    )
    read = shaped_asks(raw)
    whole = bool(complete and isinstance(raw, list))
    return (read if whole else merged_with_last_shown(repo, read)), whole


def bead_asks(repo, beads):
    """A project's open Bead Asks, beside the Beads whose question could not be read: (Asks, unread_bead_ids).

    A Bead is unread only where its comments could not be read and nothing was kept for it: its
    question may wait unseen, so its heading says so instead of counting it as none. A Bead whose
    comments were read and hold no Ask, and one kept whole from the last showing, are read.

    The `waiting-on-human` label on a Bead is the Ask's state, exactly as
    `factory asks` finds it, and the latest Ask comment on such a Bead holds
    its fields, read with bin/factory's own latest_ask_in so the page and
    `factory asks` cannot disagree about a question. An Ask with no recorded
    asker is the project's Project Manager's, as factory asks reads it. A
    Bead holding no Ask comment contributes no Ask, never a guess at one. A
    Bead whose comments bd cannot read — cut off at this server's limit, or
    refused — keeps the Ask last shown for that Bead (read from its
    comments, shown through the fallback read, or shown by a patch)
    while its label still stands in these Beads: slowness alone
    never turns a shown question into no question (fac-as77.24.14). The
    comments reads run together — they are bd startups waited on, not work
    here — and keep the Beads' order, so re-reading one project waits on the
    slowest of them, not their sum.
    """
    manager_pane = named_manager_pane(repo)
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
        return [], []

    # Which candidates' comments could not be read is recorded as their entries are made:
    # entry_for tells them apart here, where the kept Ask is found or not.
    comments_unread = set()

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
                else:
                    comments_unread.add(bead_id)
            return copy.deepcopy(kept) if kept is not None else None
        fields, _place = latest_ask_in(comments)
        if not fields:
            with _LAST_BEAD_ASK_LOCK:
                _LAST_BEAD_ASK.pop((folder, bead_id), None)
            return None
        [entry] = shaped_asks([{**fields, "bead": bead_id, "asking_pane": fields.get("asking_pane") or manager_pane}])
        # His version where the setting is on, through plain.py alone: an Ask read from its
        # Bead here carries the same shown and original fields factory asks JSON gives, and
        # a waiting Ask with no version kept starts its rewrite in the background there.
        entry.update(plain_module.shown_for(bead_id, entry["question"], entry.get("round"), repo, entry.get("kind"), waiting=True))
        with _LAST_BEAD_ASK_LOCK:
            # A fresh comments entry carries no judging context —
            # ask_context recomputes it from the project's Beads — so
            # it takes the context last read for this Bead (same kind)
            # rather than overwriting it with nothing: when the Spec
            # read below cannot finish, that context is what stands.
            _carry_judging_context(entry, _LAST_BEAD_ASK.get((folder, bead_id)))
            _LAST_BEAD_ASK[(folder, bead_id)] = copy.deepcopy(entry)
        return entry

    with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(candidates))) as pool:
        read = list(pool.map(entry_for, candidates))
    asks = [entry for entry in read if entry is not None]
    unread = [bead_id for bead_id in candidates if bead_id in comments_unread]
    return asks, unread


# The two kinds of demo by their file's ending, the usual form first.
DEMO_ENDINGS = {"slideshow": ".html", "video": ".mp4"}


def named_demo_in(question, ending):
    """The demo of one ending (.html or .mp4) an Ask's question names, as written, or None.

    A Manager naming a landing or gate demo in the question it puts writes the
    demo's private link or its file path there, so the first address or path in
    the text ending that way is the demo of its kind the Ask belongs to.
    """
    match = re.search(r"(?:https?:/)?/[^\s\"'<>]+" + re.escape(ending), question)
    return match.group(0) if match else None


def demo_at(named, folder):
    """(address, gone) of the demo a private link or a file path names, or None when it is none of ours.

    A link is <DEMOS_URL>/<file> and stands as written; a path is addressed
    through this server's own /demos/ route. Either is gone when its file is
    missing or empty, which is looked at here because a frame asked for a
    missing file shows the server's "not found" and raises no error the page
    could turn into its plain line. Whatever lies outside the demos folder,
    such as a web page a question names in passing, is no demo.
    """
    path = named
    published = named.startswith(("http://", "https://"))
    if published:
        base = (profile_value("DEMOS_URL") or "").rstrip("/")
        if not base or not named.startswith(base + "/"):
            return None
        path = os.path.join(folder, unquote(urlsplit(named[len(base) + 1 :]).path))
    try:
        resolved = os.path.realpath(path)
    except ValueError:
        return None
    if os.path.commonpath([folder, resolved]) != folder:
        return None
    try:
        present = os.path.isfile(resolved) and os.path.getsize(resolved) > 0
    except OSError:
        present = False
    if not present:
        return None, True
    return named if published else "demos/" + os.path.relpath(resolved, folder).replace(os.sep, "/"), False


def demo_left_by(run):
    """The link or path of the demo a Run left, "" when it left none, or None when that could not be read.

    bin/demos-link owns which demo a Run left, its slideshow before its video,
    and where it is, so this page looks for no file name of its own.
    """
    try:
        result = run_bounded([os.path.join(BIN, "demos-link"), run, FACTORY_DEMOS], default_timeout=5)
    except OSError:
        return None
    return result.stdout.strip() if result is not None and result.returncode == 0 else None


def ask_demo(ask):
    """An Ask's demo as its fields: each kind's address, whether each is gone, and whether it could not be read.

    The links `factory asks` gave stand first, then a demo the question names,
    and only then the demo the Ask's Run left. A gate whose Run left neither
    kind is gone as both, so the page says so in one plain line; one whose
    demo could not be read is `demo_unread`, never gone. An Ask with no
    address and none of these marks has no demo at all.
    """
    demo = {"video": None, "video_gone": False, "slideshow": None, "slideshow_gone": False, "demo_unread": False}
    # FACTORY_DEMOS is the one folder both halves of this server read: the page
    # data that addresses a demo and the /demos/ route that serves it. Reading it
    # from a project could let the two halves name different folders.
    folder = os.path.realpath(FACTORY_DEMOS)
    linked = {kind: ask[kind] for kind in DEMO_ENDINGS}
    # A demo named in the question is found in the original as written, which a reworded
    # version shown instead may carry differently: the links in a question are read from
    # the original, as the Shared design says.
    written = ask.get("original") if isinstance(ask.get("original"), str) and ask.get("original") else ask["question"]
    named = {kind: named_demo_in(written, ending) for kind, ending in DEMO_ENDINGS.items()}
    for texts in (linked, named):
        found = {kind: at for kind, text in texts.items() if text and (at := demo_at(text, folder))}
        if found:
            for kind, (address, gone) in found.items():
                demo[kind], demo[f"{kind}_gone"] = address, gone
            return demo
    if ask["run"]:
        left = demo_left_by(os.path.basename(ask["run"]))
        if left is None:
            demo["demo_unread"] = True
        elif left:
            kind = "slideshow" if left.endswith(DEMO_ENDINGS["slideshow"]) else "video"
            # A link stands as bin/demos-link gave it: it has looked for the file itself.
            demo[kind], demo[f"{kind}_gone"] = (left, False) if "://" in left else demo_at(left, folder) or (None, True)
        elif ask["kind"] == "gate":
            demo["video_gone"] = demo["slideshow_gone"] = True
    return demo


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
    Epic it sits on, where the Spec lives, and under PLAIN_WORDS=on
    `reworded_plan`, its version in plain words or "" while he reads it as
    written (factory_core/plain.py) — and a landing Ask carries that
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
        ask.pop("reworded_plan", None)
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
            if ask["spec"] and ask["spec"] != SPEC_COULD_NOT_BE_READ:
                reworded = plain_module.plan_for(ask["bead"], ask["spec"])
                if reworded is not None:
                    ask["reworded_plan"] = reworded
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
