"""What happened across the projects, kept for whoever asks later.

Every event worth telling goes into one feed, ~/.local/share/factory/news.jsonl: a question now
waiting on the person, an answer the person gave, a project stuck on something outside itself, work that reached main, a
request one Project Manager sent another, a file mailed to the person, and a project with nothing
left to do. Nothing here wakes an agent or writes into a pane. Each reader keeps its own bookmark, so the person's
catch-up and an always-on agent each see every event once, whatever the other has read.

    factory news                    what happened since the person was last caught up
    factory news --reader <name>    the same for another reader, with a bookmark of its own
    factory news --peek             leaves the bookmark where it is
    factory news --json             the events as data: at, kind, project, text

A question's text here is what was asked at that moment. What waits now is `factory asks`.
"""
import datetime
import fcntl
import json
import os
import re
import sys

from factory_core.place import FACTORY_ROOT, verb_usage

FEED = os.path.join(FACTORY_ROOT, "news.jsonl")
QUESTION, ANSWERED, STUCK, LANDED, REQUEST, OUT_OF_WORK, MAILED = "question", "answered", "stuck", "landed", "request", "out-of-work", "mailed"
KEPT_FOR = datetime.timedelta(days=60)
TRIM_ABOVE_BYTES = 4 * 1024 * 1024


def _read(path):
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
    except OSError:
        pass
    return events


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


def since_last(reader, peek=False):
    """The events this reader has not seen, oldest first; its bookmark moves past them."""
    try:
        with open(_bookmark(reader), encoding="utf8") as handle:
            seen = handle.read().strip()
    except OSError:
        seen = ""
    events = [event for event in _read(FEED) if event["at"] > seen]
    if events and not peek:
        with open(_bookmark(reader), "w", encoding="utf8") as handle:
            handle.write(events[-1]["at"] + "\n")
    return events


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
    events = since_last(reader, peek)
    if as_json:
        print(json.dumps(events, indent=2))
        return
    for event in events:
        moment = datetime.datetime.fromisoformat(event["at"]).astimezone()
        print(f"{moment:%Y-%m-%d %H:%M}  {event['kind']}  {event['project']}  {event['text']}")
    if not events:
        print("nothing new")
