"""The state of the Factory in one answer, through the Factory's own readers.

`factory asks`, `factory runs`, `factory news` and `factory live` each read one part of it, and this
module adds no second reader of any of them: open Asks come from asks.py (`asks_for_group` over
the one export read below, the same grouped, gates-first read the verb makes), Runs and waiting
starts from runs.py (`going`, and `waiting_checked` so an unreadable start is named beside the
readable ones, not listed as none
waiting), news and stuck from news.py's `since` over the last 24 hours (`news_window_hours` in
the answer says so; an unreadable feed named, not shown empty) — read straight from the feed by
window, under no reader's bookmark, so the news tool moving the assistant's bookmark (lookups.py)
never empties what stands stuck here — how far landed work has travelled from live.py's `waiting_list` (a
repository git cannot read named, where a merely unreachable origin is not), and out-of-work
from waking.py's `run_out` over bd's own ready answer kept by signature (`ready_work_cached`),
the rule `factory out-of-work` reads through `nothing_to_do`.

Each project's Beads are read once, side by side with the others (`read_exports` below, shared
with lookups.py), and the one export read feeds both the Asks and the out-of-work rule: `exported_beads_with_signature` in projects.py, over
`beads_read_with_signature`, the one signature-keyed reader the status page's reader and this
door share. A project whose store
stands unchanged since its last finished read in this server answers that reading again, and a
write in it — a question put between two answers — changes its signature and is read anew. The
answer is stamped (`read_at`, set at the end of `assemble`) with the start of the oldest reading
in it, cached readings included, so the time never claims a fact is newer than the reading that
found it. Every Beads and Archon read runs under one Mac-wide AskReadLimits — the same bounds,
and the same environment names, as `factory asks` — so a bd stuck on a lock cannot hold a tool
call without end, and a read cut off at the limit is named in `unreadable` for its project. A
part that could not be read is named there (leaving.unreadable's one shape) and its section is
left out, never shown empty: an unreadable Archon is not a Mac where nothing builds.

News repeats nothing the answer already says elsewhere: a stuck event stands in `stuck` instead
of twice, and a question event whose Ask stands open in full in `asks` is left out of `news`.
Every event kept — in `news` and in `stuck` alike — carries only its words (`text`), project,
kind and time (`at`), the fields an assistant has use for; any other field the feed carried is
left behind. On `on` a release or stuck event's `text` is his version, kept by plain.py where
the news was written, with `original` beside it holding what was written; a GM reply event's
line carries his version of the reply inside its wrapper, with the line as written beside it
(see `kept_event`).
"""
import datetime
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict

from factory_core import asks as asks_mod
from factory_core import live as live_mod
from factory_core import news as news_mod
from factory_core import plain as plain_mod
from factory_core import runs as runs_mod
from factory_core import waking as waking_mod
from factory_core.door import messages as messages_mod
from factory_core.door.leaving import read_moment, unreadable
from factory_core.projects import (
    PARALLEL_LIMIT, exported_beads_with_signature, listed_repos, not_a_project, project_name, repo_groups,
)

# The news reader whose bookmark the door's news tool (lookups.py) moves. The state answer
# never reads or moves it: its news and stuck come by window from the feed (news.since), so
# catching the assistant up cannot empty them here.
READER = "assistant"

# How far back this answer's news and stuck events go. Older news is factory_news' to hand over,
# bit by bit under the assistant reader's bookmark rather than by window; without this limit every
# state answer would carry up to 60 days of news, and a trouble long settled would be told as one
# that stands.
NEWS_HOURS = 24


def project_groups(limits):
    """This Mac's projects grouped by Beads store, the readers to read them through, and the parts naming what could not be read.

    Returns (groups or None, readers, parts, problem): groups as projects.repo_groups answers
    them, readers the grouped folders that stand and hold Beads, parts naming a listed folder
    that is gone, and problem naming the list itself unreadable where it was (groups then None,
    so a caller that does not read the list — news above all — still answers). Read fresh on
    every call, so a project added since the server started is in the next answer.
    """
    try:
        groups = repo_groups(listed_repos(), limits=limits)
    except Exception as error:  # a reader that raises has not answered; name it, keep the rest
        problem = f"{type(error).__name__}: {error}"
        return None, [], [unreadable("projects", problem)], problem
    parts = [
        unreadable("projects", f"{project_name(reader)}: its folder {reader} is not there, so nothing of it could be read")
        for reader, _group in groups
        if not os.path.isdir(reader)
    ]
    readers = [reader for reader, _group in groups if os.path.isdir(reader) and not not_a_project(reader)]
    return groups, readers, parts, None


def read_exports(readers, limits):
    """Each reader project's exported Beads, read side by side: {reader: (Beads or None, taken at, cut off)}.

    The one export the door's answers stand on (projects.exported_beads_with_signature, kept by
    store signature). Each read runs beside the others under its own copy of the one Mac-wide
    limits, so a hang in one is cut off at the per-read limit while the others still come; the
    cut-off mark is this read's alone, taken when it answers. Shared by the state answer and
    lookups.py, so a project is read the same way by every tool.
    """
    if not readers:
        return {}

    def read_one(reader):
        job_limits = limits.for_parallel_project()
        try:
            rows, taken_at = exported_beads_with_signature(reader, job_limits)
        except Exception:
            return reader, None, read_moment(), job_limits.cut_off
        return reader, rows, taken_at, job_limits.cut_off

    with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(readers))) as pool:
        return {
            reader: (rows, taken_at, cut_off)
            for reader, rows, taken_at, cut_off in pool.map(read_one, readers)
        }


def _read_beads(readers, limits):
    """Each readable project's Beads and ready work, read side by side.

    Returns {reader: (exported Beads or None, ready rows or None, oldest taken at, Beads cut off)}.
    The Beads are read_exports above; the ready work is waking.ready_work_cached — bd's own ready
    answer, kept by the same store signature until it changes or the earliest deferral in the
    Beads passes — each with its taken-at moment; a project unreadable in its Beads has no ready
    answer asked. The cut-off mark returned is the export read's alone: a ready read cut off at
    the same limits afterwards names only out-of-work, never Asks that were read whole.
    """
    if not readers:
        return {}
    exports = read_exports(readers, limits)

    def read_one(item):
        reader, rows, taken_at, cut_off = item
        if rows is None:
            return reader, rows, None, taken_at, cut_off
        try:
            ready, ready_taken = waking_mod.ready_work_cached(
                reader, limits=limits.for_parallel_project(), valid_until=waking_mod.ready_expiry(rows)
            )
        except Exception:
            return reader, rows, None, taken_at, cut_off
        return reader, rows, ready, min(taken_at, ready_taken), cut_off

    with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(readers))) as pool:
        return {
            reader: (rows, ready, taken_at, cut_off)
            for reader, rows, ready, taken_at, cut_off in pool.map(
                read_one, [(reader, *exports[reader]) for reader in readers]
            )
        }


def _asks(facts, parts, limits, groups, groups_problem, bead_reads):
    """Every open Ask on this Mac, gates first in each project, as `factory asks --open --json` lists them."""
    if groups is None:
        parts.append(unreadable("asks", groups_problem))
        return
    # The checkouts holding a paused Run, asked of Archon once: only those are asked for their
    # queue below, so a Mac with no paused Run pays for one listing, not one queue per project.
    # Where Archon cannot say, no queue is asked and the one sentence names the whole read.
    paused_in = asks_mod.checkouts_with_a_paused_run(limits)
    paused_unknown = paused_in is None
    problems = []
    if paused_unknown:
        problems.append("Archon could not say which Runs are paused, so no gate could be read")
    found = []
    for reader, group in groups:
        job_limits = limits.for_parallel_project()
        entry = bead_reads.get(reader)
        if entry is None:
            listed, gates_unreadable, asks_unreadable, cut_off = asks_mod.asks_for_group(
                reader, group, job_limits, paused_in if paused_in is not None else set(), open_only=True
            )
            read_cut_off = False
        else:
            listed, gates_unreadable, asks_unreadable, cut_off = asks_mod.asks_for_group(
                reader, group, job_limits, paused_in if paused_in is not None else set(), open_only=True, beads=entry[0]
            )
            read_cut_off = entry[3]
        name = project_name(reader)
        if not paused_unknown and gates_unreadable:
            problems.append(f"{name}: a gate could not be read")
        if asks_unreadable:
            problems.append(f"{name}: its Beads could not be read")
        if cut_off or read_cut_off:
            problems.append(f"{name}: its Asks could not be read within the time limit")
        found.extend(listed)
    facts["asks"] = found
    parts.extend(unreadable("asks", problem) for problem in problems)


def _runs(facts, parts, limits):
    """The Runs going, the starts waiting and why none may start, as `factory runs --json` lists them."""
    timeout = limits.timeout() if limits is not None else None
    going = runs_mod.going(timeout=timeout) if timeout is not None else None
    if going is None:
        detail = (
            "the read time limit was spent before Archon could be asked"
            if limits is not None and timeout is None
            else "Archon could not be read, so which Runs are going is not known"
        )
        parts.append(unreadable("runs", detail))
    else:
        facts["runs"] = [asdict(one) for one in going]
    queued, problem = runs_mod.waiting_checked()
    if problem is not None:
        parts.append(unreadable("waiting starts", problem))
    # The starts that could be read still stand beside the named bad one. Where none could be read
    # at all (the folder itself unreadable, or the only start bad) the section is left out rather
    # than shown as none waiting.
    if queued or problem is None:
        facts["waiting_starts"] = queued
    facts["held_back"] = runs_mod.held_back()


def _news_moment(value):
    """The moment a news event names, or None where it names none a reader can date."""
    try:
        moment = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=datetime.timezone.utc)


def kept_event(event):
    """One news event with only the fields an assistant has use for: its words, project, kind and time.

    On `on`, a release or stuck event's words are his version, made where the news
    was written and kept by plain.py, with `original` beside them holding what was
    written; where no version was reworded the original stands in both, with
    `not_reworded` beside them. A GM reply
    event's line is messages.reply_news_line's wrapper round the reply, so his
    version stands inside that wrapper with the line as written beside it. Off and
    on record, `plain.shown_for_text` answers nothing, so the event stands exactly
    as the feed keeps it and carries no original field.
    """
    kept = {field: event[field] for field in ("at", "kind", "project", "text") if field in event}
    if kept.get("kind") in (news_mod.LANDED, news_mod.STUCK) and isinstance(kept.get("text"), str):
        shown = plain_mod.shown_for_text(kept["text"])
        if shown:
            if "text" in shown:
                kept["text"] = shown.pop("text")
            kept.update(shown)
    elif kept.get("kind") == news_mod.ASSISTANT_REPLY and isinstance(kept.get("text"), str):
        # The reply inside the line, not the line whole: its version was made of the reply
        # alone where the reply was kept, so the wrapper stands as written round his version
        # and the whole line as written stands beside it. A line in no wrapper the GM's
        # replies are kept under is left as it stands.
        parts = messages_mod.reply_in_news_line(kept["text"])
        if parts:
            wrapper, reply = parts
            shown = plain_mod.shown_for_text(reply)
            if shown:
                shown["original"] = kept["text"]
                if "text" in shown:
                    kept["text"] = wrapper + shown.pop("text")
                kept.update(shown)
    return kept


def _already_in_asks(event, asks):
    """Whether a question event is the Ask standing open beside it, word for word under its wrapper.

    `factory ask` writes the event as asks.question_news_text with the question flattened
    to one line by the feed, so an event is left out only where an open Ask in this answer
    carries that same project and kind and those same words — never on a near match. The
    words compared are the original as written, which the Ask carries beside his version
    where PLAIN_WORDS is on.
    """
    if event.get("kind") != news_mod.QUESTION or not isinstance(event.get("text"), str):
        return False
    for ask in asks or []:
        if not isinstance(ask, dict):
            continue
        sentence = asks_mod.question_news_text(ask.get("project"), ask.get("bead"), ask.get("kind"), str(ask.get("original") or ask.get("question", "")))
        if event.get("project") == ask.get("project") and event["text"] == " ".join(sentence.split()):
            return True
    return False


def _news(facts, parts, limits):
    """What happened in the last 24 hours, and the stuck among it, read by window from the feed.

    No bookmark is read or moved (news.since): what stands stuck in the last 24 hours stands here
    however far the news tool has moved the assistant's bookmark catching it up. `news_window_hours`
    says the window in the answer itself. An event no reader can date is not shown as recent. A stuck
    event stands in `stuck` only, and a question event whose Ask stands in `asks` is not repeated
    here; every other recent event stands in `news` whole.
    """
    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=NEWS_HOURS)
    events, problem = news_mod.since(cutoff.isoformat(timespec="microseconds"))
    if problem is not None:
        parts.append(unreadable("news", problem))
        return
    recent = [
        kept_event(event)
        for event in events
        if (moment := _news_moment(event.get("at"))) is not None and moment >= cutoff
    ]
    facts["news_window_hours"] = NEWS_HOURS
    facts["news"] = [
        event
        for event in recent
        if event.get("kind") != news_mod.STUCK and not _already_in_asks(event, facts.get("asks"))
    ]
    facts["stuck"] = [event for event in recent if event.get("kind") == news_mod.STUCK]


def _live(facts, parts, limits, groups, groups_problem):
    """How far landed work has travelled, as `factory live --json` lists what waits to reach where it goes."""
    if groups is None:
        parts.append(unreadable("live", groups_problem))
        return
    data, unreadable_repos, _views = live_mod.waiting_list(
        limits=limits, readers=[reader for reader, _group in groups]
    )
    facts["live"] = data
    parts.extend(
        unreadable("live", f"{each['project']}: {each['detail']}") for each in unreadable_repos
    )


def _out_of_work(facts, parts, groups, groups_problem, bead_reads):
    """The projects with nothing ready and nothing building, by waking.py's one rule for a run-out project.

    Building is read from the project's one export — a Bead in progress in it, as
    `bd list --status=in_progress` finds — and ready is bd's own answer kept by
    signature (see _read_beads), so the rule stands beside `factory out-of-work`'s
    `nothing_to_do` without a copy of bd ready's rule of its own.
    """
    if groups is None:
        parts.append(unreadable("out-of-work", groups_problem))
        return
    found = []
    for reader, _group in groups:
        if not_a_project(reader):
            continue
        entry = bead_reads.get(reader)
        # A reader with no entry was never read: its folder is gone, so nothing of it could
        # be read. A read that could not answer names its project the same way.
        rows, ready = (None, None) if entry is None else (entry[0], entry[1])
        building = rows is not None and any(
            isinstance(bead, dict) and bead.get("status") == "in_progress" for bead in rows
        )
        run_out = None if rows is None else waking_mod.run_out(building, ready)
        if run_out is None:
            parts.append(unreadable("out-of-work", f"{project_name(reader)}: its ready or building work could not be read"))
            continue
        if run_out:
            found.append(project_name(reader))
    facts["out_of_work"] = found


def assemble():
    """The state of the Factory in one answer: what waits on the person, what is building and queued,
    what is stuck, which projects are out of work, and how far landed work has travelled.

    Each part is read on its own under one set of time bounds, so one part that cannot be read — or
    is cut off at the bounds — is named in `unreadable` and left out, while the rest still come.
    Each project's Beads are read once for the Asks and the out-of-work rule together, side by
    side with the other projects', and its ready work is bd's answer kept by the same
    signature. Leaving the Mac (dropping, blanking, stamping) is
    leaving.leave's; the `read_at` this answer carries is the start of its oldest reading.
    """
    limits = asks_mod.mac_wide_limits()
    facts, parts = {}, []
    oldest = read_moment()
    # The projects, grouped once for every part that reads them. Reading the list itself can
    # fail (the list unreadable), and then that source is named while the parts that do not
    # read it — news above all — still come; the parts that do read it name it in their turn.
    groups, readers, group_parts, groups_problem = project_groups(limits)
    parts.extend(group_parts)
    bead_reads = {}
    if groups is not None:
        bead_reads = _read_beads(readers, limits)
        for rows, _ready, taken_at, _cut_off in bead_reads.values():
            if rows is not None and taken_at < oldest:
                oldest = taken_at
    for source, fill in (
        ("asks", lambda: _asks(facts, parts, limits, groups, groups_problem, bead_reads)),
        ("runs", lambda: _runs(facts, parts, limits)),
        ("news", lambda: _news(facts, parts, limits)),
        ("live", lambda: _live(facts, parts, limits, groups, groups_problem)),
        ("out-of-work", lambda: _out_of_work(facts, parts, groups, groups_problem, bead_reads)),
    ):
        try:
            fill()
        except Exception as error:  # a reader that raises has not answered; name it, keep the rest
            parts.append(unreadable(source, f"{type(error).__name__}: {error}"))
    if parts:
        facts["unreadable"] = parts
    facts["read_at"] = oldest
    return facts
