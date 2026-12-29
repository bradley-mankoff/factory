"""The state of the Factory in one answer, through the Factory's own readers.

`factory asks`, `factory runs`, `factory news` and `factory live` each read one part of it, and this
module adds no second reader of any of them: open Asks come from asks.py's `open_asks` (the same
grouped, gates-first read the verb makes), Runs and waiting starts from runs.py (`going`, and
`waiting_checked` so an unreadable start is named beside the readable ones, not listed as none
waiting), news from news.py's `since_last_checked` under the assistant's own reader bookmarks,
filtered to the last 24 hours (`news_window_hours` in the answer says so; an unreadable feed
named, not shown empty), how far landed work has travelled from live.py's `waiting_list` (a
repository git cannot read named, where a merely unreachable origin is not), and out-of-work from
waking.py's `nothing_to_do`, the one rule `factory out-of-work` also reads.

Every Beads and Archon read runs under one Mac-wide AskReadLimits — the same bounds, and the same
environment names, as `factory asks` — so a bd stuck on a lock cannot hold a tool call without end,
and a read cut off at the limit is named in `unreadable` for its project. A part that could not be
read is named there (leaving.unreadable's one shape) and its section is left out, never shown
empty: an unreadable Archon is not a Mac where nothing builds.
"""
import datetime
import os
from dataclasses import asdict

from factory_core import asks as asks_mod
from factory_core import live as live_mod
from factory_core import news as news_mod
from factory_core import runs as runs_mod
from factory_core import waking as waking_mod
from factory_core.door.leaving import unreadable
from factory_core.projects import listed_repos, not_a_project, project_name, repo_groups

# The news reader whose bookmark the door reads. A peek, so reading the state never moves it:
# the door reports what stands, it does not catch anybody up.
READER = "assistant"

# How far back this answer's news and stuck events go. Older news belongs to a later tool with a
# window of its own; without this limit every answer would carry up to 60 days of news, and a
# trouble long settled would be told as one that stands.
NEWS_HOURS = 24


def _asks(facts, parts, limits):
    """Every open Ask on this Mac, gates first in each project, as `factory asks --open --json` lists them."""
    found, problems = asks_mod.open_asks(limits)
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


def _news(facts, parts, limits):
    """What happened in the last 24 hours for the assistant reader, and the stuck among it.

    `news_window_hours` says the window in the answer itself. An event no reader can date is not
    shown as recent.
    """
    events, problem = news_mod.since_last_checked(READER, peek=True)
    if problem is not None:
        parts.append(unreadable("news", problem))
        return
    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=NEWS_HOURS)
    recent = [event for event in events if (moment := _news_moment(event.get("at"))) is not None and moment >= cutoff]
    facts["news_window_hours"] = NEWS_HOURS
    facts["news"] = recent
    facts["stuck"] = [event for event in recent if event.get("kind") == news_mod.STUCK]


def _live(facts, parts, limits):
    """How far landed work has travelled, as `factory live --json` lists what waits to reach where it goes."""
    data, unreadable_repos, _views = live_mod.waiting_list(limits=limits)
    facts["live"] = data
    parts.extend(
        unreadable("live", f"{each['project']}: {each['detail']}") for each in unreadable_repos
    )


def _out_of_work(facts, parts, limits):
    """The projects with nothing ready and nothing building, by waking.py's one rule for a run-out project."""
    found = []
    for reader, _group in repo_groups(listed_repos(), limits=limits):
        if not_a_project(reader):
            continue
        if limits is not None:
            limits.begin_project()
        run_out = waking_mod.nothing_to_do(reader, limits=limits)
        if run_out is None:
            parts.append(unreadable("out-of-work", f"{project_name(reader)}: its ready or building work could not be read"))
            continue
        if run_out:
            found.append(project_name(reader))
    facts["out_of_work"] = found


def _missing_projects(facts, parts, limits):
    """A listed project whose folder is gone, named once: no other section can read it."""
    for reader, _group in repo_groups(listed_repos(), limits=limits):
        if not os.path.isdir(reader):
            parts.append(unreadable(
                "projects", f"{project_name(reader)}: its folder {reader} is not there, so nothing of it could be read"
            ))


def assemble():
    """The state of the Factory in one answer: what waits on the person, what is building and queued,
    what is stuck, which projects are out of work, and how far landed work has travelled.

    Each part is read on its own under one set of time bounds, so one part that cannot be read — or
    is cut off at the bounds — is named in `unreadable` and left out, while the rest still come.
    Leaving the Mac (dropping, blanking, stamping) is leaving.leave's.
    """
    limits = asks_mod.mac_wide_limits()
    facts, parts = {}, []
    # The missing-folder check stands first in this list, under the same guard as every other part:
    # reading the projects list itself can fail (the list unreadable), and then that source is named
    # while the parts that do not read it — news above all — still come.
    for source, fill in (
        ("projects", _missing_projects),
        ("asks", _asks),
        ("runs", _runs),
        ("news", _news),
        ("live", _live),
        ("out-of-work", _out_of_work),
    ):
        try:
            fill(facts, parts, limits)
        except Exception as error:  # a reader that raises has not answered; name it, keep the rest
            parts.append(unreadable(source, f"{type(error).__name__}: {error}"))
    if parts:
        facts["unreadable"] = parts
    return facts
