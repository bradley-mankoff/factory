"""Messages between the person, through his assistant, and the GM.

The assistant door sends a message with `factory_tell_gm` and reads the GM's answer back with
`factory_gm_reply`; the GM answers with `factory gm-reply <id> "<words>"`. The GM is the only
Manager the door reaches, and a message reaches him as a Notice through bin/tell-pm — the one way
a line reaches a Manager — saying it is the person's own word through his assistant and carrying
the message's id. The Notice is text and is never run as a command: it travels to tell-pm as one
argument of an argument list, never through a shell, and every run of whitespace in the message
is folded to one space before it is kept or written to the news, so the Notice is one line
holding every other character as written; a NUL character is dropped, because no argument can
carry one. The GM's reply is not folded: it is kept as he wrote it, line breaks and all, and only
the news feed folds its own copy of it, as it folds every event's text. His plain version
of a reply is made in factory_core/plain.py before the reply is kept, and read back beside
the original only on PLAIN_WORDS=on.

Every message and reply is kept in one append-only file, `assistant-messages.jsonl` in the
Factory root, one JSON line each (`id`, `kind` — `message` or `reply` — `text`, `at`), written
one writer at a time as the news feed is. The file is read fresh on every call, so a reply given
before the server restarted is still found by its message's id after it, and the server holds no
second copy in memory. A message is kept before it is left for the GM, so an id the GM is told of
always stands in the file his reply is checked against; where the message cannot be kept, nothing
is left for the GM and the caller is told. The last reply kept under an id is the reply that
message reads back, so the GM may correct one by giving another.

Every message and every reply stands in the news (factory_core/news.py), under its id, so the
person's catch-up shows both. A message tell-pm refused says so in its news line — it did not
reach the GM — and the assistant is told the same with the id. Where tell-pm gave no answer in
time, the news line reads as for a delivered message, although whether the message reached the
GM is not known; the assistant is told that it is not known.

Leaving the Mac — blanking keys in a reply, stamping the time read —
is leaving.leave's, as in every other door tool; this module gathers facts and names what could
not be kept or read in leaving.unreadable's one shape, leaving the section it could not give out.

With no GM running, the Notice waits in the GM's Notice file, which his next session delivers as
it starts, and the send says so (`waiting`): the door never starts the GM, whose start belongs to
other work, and the line is left through managers.leave_line, the one way a shipped program
leaves a line for a Manager, asked with `--known --no-open` so it is left write-only whether
a GM runs, has stopped or has never run on this Mac.
"""
import datetime
import fcntl
import json
import os
import re
import sys
import uuid

from factory_core import managers, news, plain
from factory_core.place import FACTORY_ROOT, verb_usage

# The one file every message and reply is kept in, beside the news feed. Read fresh on every
# call (see the top of this file), so nothing about a message lives only in a running server.
STORE = os.path.join(FACTORY_ROOT, "assistant-messages.jsonl")

# The label of the one Manager a message through the assistant can reach: the GM, in his own pane.
GM_LABEL = "gm"

MESSAGE, REPLY = "message", "reply"


def _read_moment_and_unreadable():
    """leaving.read_moment and leaving.unreadable, imported here rather than at the top.

    The GM's `factory gm-reply` runs under the plain python3 bin/factory runs on, which has no
    detect-secrets: that detector is fetched only for the door's own uv script, and leaving.py
    imports it at its top. Importing leaving here keeps the one shape and the one stamp in that
    module for the door's tools, which run where it is present, and lets the reply verb — which
    needs neither — run where it is not.
    """
    from factory_core.door.leaving import read_moment, unreadable

    return read_moment, unreadable


def _fold(text):
    """A message as one line: every run of whitespace in it is one space, every other character
    stands as written, and a NUL is dropped because the argument that carries the Notice to
    tell-pm cannot hold one."""
    return " ".join(str(text or "").replace(chr(0), "").split())


def _records():
    """(Every kept message and reply, why the file could not be read or None).

    A missing file is no trouble: a Mac no message has crossed yet has kept none, not a broken
    store. A line that is not a whole record is passed over, as the news feed passes over its
    torn lines. Any other failure to read a file that is there is named, so a caller must not
    mistake an unreadable store for no messages kept.
    """
    records = []
    try:
        with open(STORE, encoding="utf8") as handle:
            for line in handle:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if (
                    isinstance(record, dict) and record.get("id")
                    and record.get("kind") in (MESSAGE, REPLY) and isinstance(record.get("text"), str)
                ):
                    records.append(record)
    except FileNotFoundError:
        pass
    except OSError as error:
        return [], f"the kept messages at {STORE} could not be read: {error.strerror or error}"
    return records, None


def reply_news_line(message_id, text):
    """The news feed's line for a GM reply: who replied, through his assistant, under the message's id."""
    return f"The GM replied to the person through his assistant ({message_id}): {text}"


# The wrapper reply_news_line puts round a reply, up to and including the colon and space after
# the message's id: what a reader of the feed takes back off to find the reply inside the line.
_REPLY_NEWS_LINE = re.compile(r"\A(The GM replied to the person through his assistant \([^)]*\): )(.*)\Z", re.DOTALL)


def reply_in_news_line(text):
    """(wrapper, reply) where a news line is reply_news_line's, or None where it is not.

    The feed folds a line's runs of spaces to one, so the reply taken back off is the folded
    reply; factory_core/plain.py names a kept version by the text with its runs of spaces
    taken out either way, so the folded reply still finds the version made of the reply as
    the GM wrote it.
    """
    matched = _REPLY_NEWS_LINE.match(text or "")
    return (matched.group(1), matched.group(2)) if matched else None


def _append(record):
    """Adds one record to the kept messages, one writer at a time. True when it was kept."""
    try:
        os.makedirs(FACTORY_ROOT, exist_ok=True)
        with open(STORE, "a", encoding="utf8") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            handle.write(json.dumps(record) + "\n")
            handle.flush()
        return True
    except OSError:
        return False


def _now():
    """Now, as a kept record stamps it: the moment it was kept, in the news feed's form."""
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="microseconds")


def _new_id(records):
    """A message id no kept message or reply already bears, short enough for the GM to name back."""
    taken = {record["id"] for record in records}
    while True:
        candidate = f"gm-{uuid.uuid4().hex[:12]}"
        if candidate not in taken:
            return candidate


def _gm_running():
    """Whether a GM runs now: True or False where the record can say, or None where it cannot."""
    try:
        return managers.find(GM_LABEL) is not None
    except Exception:
        return None


def send(message):
    """Leaves one message for the GM as a Notice, and answers with its id.

    The message is kept first (see the top of this file), then left through bin/tell-pm as one
    argument, so nothing in it is run, and written to the news, its line saying plainly where
    it did not reach the GM.
    `sent` says the Notice was left, and is false only where tell-pm answered that it was not;
    where no answer came in time it is left out, with whether the line stands named as not known.
    `waiting` says no GM runs now, so it stands in the GM's Notice file for his next session —
    left out, with the reason named, where whether a GM runs could not be read. A message that
    could not be kept is answered `sent` false with the reason named and nothing left for the GM.
    """
    read_moment, unreadable = _read_moment_and_unreadable()
    started = read_moment()
    text = _fold(message)
    if not text:
        return {"sent": False, "read_at": started,
                "unreadable": [unreadable("message", "no message was given, so nothing was left for the GM")]}
    records, problem = _records()
    if problem is not None:
        return {"sent": False, "read_at": started, "unreadable": [unreadable("message", problem)]}
    message_id = _new_id(records)
    if not _append({"id": message_id, "kind": MESSAGE, "text": text, "at": _now()}):
        return {"sent": False, "read_at": started,
                "unreadable": [unreadable(
                    "message", f"the message could not be kept at {STORE}, so nothing was left for the GM")]}
    facts = {"id": message_id, "read_at": started}
    parts = []
    notice = f"From the person through his assistant — his own word (message {message_id}): {text}"
    # Leaving the line goes through managers.leave_line, the one way a shipped program leaves a
    # line for a Manager (its shared time limit included): --known --no-open leaves it write-only
    # in the GM's Notice file (see the top of this file), as one argument, so quotes, backticks
    # and dollar signs in it are text for tell-pm, never a command.
    told = managers.leave_line("tell-pm", "--known", "--no-open", GM_LABEL, notice)
    if told.left:
        facts["sent"] = True
        news_text = f"Message from the person through his assistant ({message_id}): {text}"
        news_unwritten = "the message was left for the GM but could not be kept in the news for the catch-up"
    elif told.answered:
        facts["sent"] = False
        said = [line.strip() for line in told.trouble.splitlines() if line.strip()]
        parts.append(unreadable(
            "gm notice",
            f"the message is kept under id {message_id}, but it could not be left for the GM: "
            f"{said[-1] if said else 'tell-pm said nothing'}"))
        news_text = f"Message from the person through his assistant ({message_id}) did not reach the GM: {text}"
        news_unwritten = "the message was not left for the GM and could not be kept in the news for the catch-up"
    else:
        # No answer came in time: whether the line stands in the GM's Notice file is not known,
        # so `sent` is left out and named, never read as false — a false would have the assistant
        # send the message again and the GM act twice on the person's word.
        parts.append(unreadable(
            "gm notice",
            f"the message is kept under id {message_id}, but whether it could be left for the GM "
            f"is not known: {told.trouble}"))
        news_text = f"Message from the person through his assistant ({message_id}): {text}"
        news_unwritten = (
            "whether the message could be left for the GM is not known, and it could not be "
            "kept in the news for the catch-up")
    if not news.happened(news.ASSISTANT_MESSAGE, GM_LABEL, news_text):
        parts.append(unreadable("news", news_unwritten))
    if parts:
        facts["unreadable"] = parts
    if not told.left:
        return facts
    running = _gm_running()
    if running is None:
        facts.setdefault("unreadable", []).append(
            unreadable(
                "gm",
                "the message was left for the GM, but whether a GM runs now could not be read, "
                "so whether it waits for his next start is not known")
        )
    else:
        facts["waiting"] = not running
    return facts


def reply_for(message_id):
    """The GM's reply to the message kept under `message_id`, or what stands instead.

    `found` says a message bears the id: false where none does — never shown as a message with
    no reply yet — and left out, with the store named, where the kept messages could not be
    read. Where the message stands and no reply has been given yet, `reply` is None; where one
    stands, the last reply kept under the id, with the moment it was kept. On `on` that reply
    is his version, made where it was kept, with `original` beside it holding what the GM
    wrote, and `not_reworded` where no version was made; off and on record it stands as
    written and carries no original field.
    """
    read_moment, unreadable = _read_moment_and_unreadable()
    started = read_moment()
    target = str(message_id or "").strip()
    records, problem = _records()
    if problem is not None:
        return {"id": target, "read_at": started, "unreadable": [unreadable("reply", problem)]}
    if not any(record["kind"] == MESSAGE and record["id"] == target for record in records):
        return {"id": target, "found": False, "reply": None, "read_at": started}
    replies = [record for record in records if record["kind"] == REPLY and record["id"] == target]
    facts = {
        "id": target, "found": True,
        "reply": replies[-1]["text"] if replies else None, "read_at": started,
    }
    if replies:
        # His version, made where the reply was kept: on `on` the reply stands in his
        # version with the original beside it; off and on record `shown_for_text`
        # answers nothing, so the reply stands as written and carries no original.
        shown = plain.shown_for_text(replies[-1]["text"])
        if shown:
            if "text" in shown:
                facts["reply"] = shown.pop("text")
            facts.update(shown)
    if replies and replies[-1].get("at"):
        facts["replied_at"] = replies[-1]["at"]
    return facts


def gm_reply(argv):
    """`factory gm-reply <id> "<words>"`: keep the GM's reply to a message from the person.

    The id is the one the Notice carried, named exactly. A reply naming no kept message is
    refused and nothing is kept, so a mistyped id leaves no reply where the assistant would
    never look for it; a reply to a kept message is kept under its id as the GM wrote it — only
    its ends are trimmed, so its line breaks stand — and stands in the news. Its version in
    plain words is made through plain.py before the reply is kept, whatever the rewriter
    does, so on `on` the assistant, who polls for the reply, never reads it without one.
    """
    text = " ".join(argv[1:]).strip() if len(argv) > 1 else ""
    if len(argv) < 2 or not argv[0].strip() or not text:
        sys.exit(f"factory: gm-reply needs the message's id and the reply's words\n{verb_usage('gm-reply')}")
    message_id = argv[0].strip()
    records, problem = _records()
    if problem is not None:
        sys.exit(f"factory: gm-reply: {problem}; the reply was not kept")
    if not any(record["kind"] == MESSAGE and record["id"] == message_id for record in records):
        sys.exit(
            f"factory: gm-reply: no message from the person through his assistant has the id {message_id}, "
            "so the reply was not kept; name the id exactly as the Notice carried it"
        )
    # His version is made first: the assistant takes the first reply it finds under the
    # message's id, so none may stand there while the rewrite runs.
    plain.reword_text(text, "gm-reply")
    if not _append({"id": message_id, "kind": REPLY, "text": text, "at": _now()}):
        sys.exit(f"factory: gm-reply: the reply could not be kept at {STORE}, so it was not kept")
    news.happened(news.ASSISTANT_REPLY, GM_LABEL, reply_news_line(message_id, text))
    print(f"factory: gm-reply: reply kept for message {message_id}")
