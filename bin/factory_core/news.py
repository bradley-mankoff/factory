"""What happened across the projects, kept for whoever asks later.

Every event worth telling goes into one feed, ~/.local/share/factory/news.jsonl: a question now
waiting on the person, an answer the person gave, a project stuck on something outside itself, work that reached main, finished worktrees removed, a
request one Project Manager sent another, a file mailed to the person, a message the person sent
the GM through his assistant and the GM's reply to it, a project with nothing left to do, and a follow-up that still stands undone after its three mornings. Nothing here wakes an agent or writes into a pane. Each reader keeps its own bookmark, so the person's
catch-up and an always-on agent each see every event once, whatever the other has read.

    factory news                    what happened since the person was last caught up
    factory news --reader <name>    the same for another reader, with a bookmark of its own
    factory news --peek             leaves the bookmark where it is
    factory news --json             the events as data: at, kind, project, text

A question's text here is what was asked at that moment. What waits now is `factory asks`.
Release and stuck events likewise stand here as written; his plain version of them is made
where they are written and kept by factory_core/plain.py, and shown only where a reader on
PLAIN_WORDS=on reads them.
"""
import datetime
import fcntl
import json
import os
import re
import sys

from factory_core.place import FACTORY_ROOT, verb_usage

FEED = os.path.join(FACTORY_ROOT, "news.jsonl")
QUESTION, ANSWERED, STUCK, LANDED, REQUEST, OUT_OF_WORK, MAILED, ASSISTANT_MESSAGE, ASSISTANT_REPLY, REMOVED, FOLLOW_UP = "question", "answered", "stuck", "landed", "request", "out-of-work", "mailed", "assistant-message", "assistant-reply", "removed", "follow-up"
KEPT_FOR = datetime.timedelta(days=60)
TRIM_ABOVE_BYTES = 4 * 1024 * 1024


def _read_reporting(path):
    """The events a feed file holds, and why it could not be read where it could not.

    A missing file is no trouble: a Mac with no news yet has an empty feed, not a broken one. Any
    other failure to read a file that is there — permissions above all — is named, so a caller that
    must not mistake an unreadable feed for an empty one can tell the two apart.
    """
    events = []
    try:
        with open(path, encoding="utf8") as handle:
            for line in handle:
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if isinstance(event, dict) and event.get("at"):
                    events.append(event)
    except FileNotFoundError:
        pass
    except OSError as error:
        return [], f"the news feed at {path} could not be read: {error.strerror or error}"
    return events, None


def _read(path):
    return _read_reporting(path)[0]


def happened(kind, project, text):
    """Adds one event to the feed. True when it was kept; news that cannot be kept stops nothing,
    so a caller warns and goes on."""
    try:
        os.makedirs(FACTORY_ROOT, exist_ok=True)
        with open(FEED, "a+", encoding="utf8") as feed:
            # One writer at a time, so the moments only ever rise and a bookmark misses nothing.
            fcntl.flock(feed, fcntl.LOCK_EX)
            moment = datetime.datetime.now(datetime.timezone.utc)
            feed.write(json.dumps({"at": moment.isoformat(timespec="microseconds"), "kind": kind, "project": project, "text": " ".join(text.split())}) + "\n")
            feed.flush()
            if feed.tell() > TRIM_ABOVE_BYTES:
                oldest = (moment - KEPT_FOR).isoformat(timespec="microseconds")
                kept = [event for event in _read(FEED) if event["at"] >= oldest]
                feed.seek(0)
                feed.truncate()
                feed.writelines(json.dumps(event) + "\n" for event in kept)
        return True
    except OSError as error:
        sys.stderr.write(f"factory: warning: this could not be kept for the catch-up ({error}): {text}\n")
        return False


def _bookmark(reader):
    return os.path.join(FACTORY_ROOT, f"news.{reader}.read")


def since_last_checked(reader, peek=False):
    """(Events this reader has not seen, oldest first, why the feed could not be read or None).

    The bookmark moves past the events unless peek. A bookmark that cannot be read is named rather
    than read as nothing seen, so its events are not handed back a second time as new. For a caller
    that must name an unreadable feed instead of showing it empty: a feed that cannot be read
    answers ([], a sentence naming it), never the empty list a feed with nothing new answers.
    """
    try:
        with open(_bookmark(reader), encoding="utf8") as handle:
            seen = handle.read().strip()
    except FileNotFoundError:
        seen = ""
    except OSError as error:
        return [], f"the news bookmark for {reader} could not be read: {error.strerror or error}"
    held, problem = _read_reporting(FEED)
    if problem is not None:
        return [], problem
    events = [event for event in held if event["at"] > seen]
    if events and not peek:
        mark_seen(reader, events[-1]["at"])
    return events, None


def since(moment):
    """(Events at or after `moment`, oldest first, why the feed could not be read or None).

    No reader's bookmark is read or moved: the window is the caller's to name, for whoever must
    answer for a stretch of time rather than for what one reader has not seen — the assistant
    door's state answer, whose last-24-hours news and stuck must stand however far another tool
    has moved its reader's bookmark.
    """
    held, problem = _read_reporting(FEED)
    if problem is not None:
        return [], problem
    return [event for event in held if event["at"] >= moment], None


def mark_seen(reader, at):
    """Moves one reader's bookmark to `at`, the last event that reader was handed.

    A reader handed its events in parts (the assistant door's news tool) marks only as far as the
    last event it actually gave out, so an event arriving while later parts are still coming is
    not marked seen without ever being shown.
    """
    os.makedirs(FACTORY_ROOT, exist_ok=True)
    with open(_bookmark(reader), "w", encoding="utf8") as handle:
        handle.write(at + "\n")


def news(argv):
    """`factory news [--reader <name>] [--peek] [--json]`."""
    reader, peek, as_json, rest = "person", False, False, list(argv)
    while rest:
        flag = rest.pop(0)
        if flag == "--peek":
            peek = True
        elif flag == "--json":
            as_json = True
        elif flag == "--reader" and rest and re.fullmatch(r"[a-z][a-z0-9-]*", rest[0]):
            reader = rest.pop(0)
        else:
            sys.exit(f"factory: news does not take '{flag}'\n{verb_usage('news')}")
    events, problem = since_last_checked(reader, peek)
    if problem is not None:
        sys.exit(f"factory: {problem}")
    if as_json:
        print(json.dumps(events, indent=2))
        return
    for event in events:
        moment = datetime.datetime.fromisoformat(event["at"]).astimezone()
        print(f"{moment:%Y-%m-%d %H:%M}  {event['kind']}  {event['project']}  {event['text']}")
    if not events:
        print("nothing new")
