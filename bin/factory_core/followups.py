"""Making a follow-up: something to look at again on a later day.

`factory follow-up "<title>" --in 7d` (or `--on YYYY-MM-DD`), with its text on standard input,
makes one Bead under the project's root Bead, labelled `follow-up` and put off with bd's own
deferral (`bd create --defer`) until that day. The Bead is made with `--no-inherit-labels`, so it
carries this label alone and not the root Bead's. A day that has passed and an empty text are
refused before anything is made, as are a title missing, both days named, and a day that is not
a day --in takes: days counted from today, as `7d`. How a follow-up is brought up on its day
stands at the top of bin/follow-ups, the one program that does it.

FACTORY_FOLLOWUPS_DATE (YYYY-MM-DD, or YYYY-MM-DD HH:MM) sets the day this command stands under
and exists only for tests, as FACTORY_PROMOTION_DATE does for bin/daily-promotion; without it
the day is this Mac's today. FACTORY_FOLLOWUPS_BD_TIMEOUT_SECONDS sets how long one bd call made
for a follow-up may run (a minute by default) and exists only for tests, the way the asks reads
allow theirs to be shortened. A bd call that does not answer within its limit is reported as
not having answered: for the making, whether the follow-up was made is not known.
"""
import os
import re
import sys
import time
from datetime import date, datetime, timedelta

from factory_core.place import verb_usage
from factory_core.projects import due_moment, root_beads
from factory_core.reads import _deadline_seconds_from_env, run_bd


# The label naming a follow-up Bead, under its project's root Bead.
FOLLOW_UP_LABEL = "follow-up"


# How long one bd call made for a follow-up may run by default: a busy Beads database then costs
# a minute, never the whole command, and neither making nor bringing up waits for ever on it.
BD_TIMEOUT_SECONDS = 60


def bd_limit_seconds():
    """How long one bd call made for a follow-up may run, in seconds (see the top of this module)."""
    return _deadline_seconds_from_env("FACTORY_FOLLOWUPS_BD_TIMEOUT_SECONDS", BD_TIMEOUT_SECONDS)


def today():
    """The day this command stands under: FACTORY_FOLLOWUPS_DATE where a test set one, else today."""
    raw = os.environ.get("FACTORY_FOLLOWUPS_DATE", "").strip()
    if not raw:
        return date.today()
    return datetime.strptime(raw[:10], "%Y-%m-%d").date()


def deferred_moment(bead):
    """The moment a Bead's deferral names, as an aware moment, or None where it names none a
    reader can date. This is bd's own moment, before any local day is worked out from it."""
    return due_moment(bead.get("defer_until")) if isinstance(bead, dict) else None


def deferred_on(bead):
    """The local day a Bead's deferral names, or None where it names none a reader can date."""
    moment = deferred_moment(bead)
    return moment.astimezone().date() if moment else None


def follow_up(argv):
    """`factory follow-up "<title>" --in 7d | --on YYYY-MM-DD`: see the top of this module."""
    title_words = []
    when = None
    index = 0
    while index < len(argv):
        word = argv[index]
        name, equals, attached = word.partition("=")
        if name in ("--in", "--on") and (word == name or equals):
            if when is not None:
                sys.exit(f"factory: follow-up takes --in or --on, not both\n{verb_usage('follow-up')}")
            if equals:
                value = attached
            else:
                index += 1
                value = argv[index] if index < len(argv) else ""
            when = (name, value)
        elif word.startswith("-"):
            sys.exit(f"factory: follow-up does not take '{word}'\n{verb_usage('follow-up')}")
        else:
            title_words.append(word)
        index += 1
    title = " ".join(" ".join(title_words).split())
    if not title or when is None:
        sys.exit(verb_usage("follow-up"))
    kind, value = when
    if kind == "--on":
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            sys.exit(f"factory: --on takes a day as YYYY-MM-DD, so nothing was made\n{verb_usage('follow-up')}")
        try:
            day = date.fromisoformat(value)
        except ValueError:
            sys.exit(f"factory: '{value}' is not a day, so nothing was made\n{verb_usage('follow-up')}")
    else:
        match = re.fullmatch(r"(\d+)d", value)
        if not match:
            sys.exit(f"factory: --in takes days, as 7d, so nothing was made\n{verb_usage('follow-up')}")
        try:
            day = today() + timedelta(days=int(match.group(1)))
        except (OverflowError, ValueError):
            sys.exit(f"factory: --in {value} is too far ahead to name a day, so nothing was made")
    if kind == "--on" and day < today():
        sys.exit(f"factory: {day.isoformat()} has passed, so no follow-up was made")
    text = sys.stdin.read().strip()
    if not text:
        sys.exit("factory: a follow-up needs its text on standard input, so nothing was made")
    repo = os.getcwd()
    limit = bd_limit_seconds()
    roots = root_beads(repo, hard_deadline=time.monotonic() + limit)
    if roots is None:
        sys.exit("factory: this project's Beads could not be read, so no follow-up was made")
    if not roots:
        sys.exit("factory: this project has no root Bead to put a follow-up under, so nothing was made")
    made = run_bd(
        "-C", repo, "create", "--silent",
        "--title", title,
        "--parent", str(roots[0]["id"]),
        "--no-inherit-labels",
        "--labels", FOLLOW_UP_LABEL,
        "--defer", day.isoformat(),
        "--description", text,
        track=False,
        timeout=limit,
    )
    if made.returncode != 0:
        said = made.stderr.strip()
        if not said:
            sys.exit(f"factory: bd did not answer within {limit:g} seconds, so whether the follow-up was made is not known")
        sys.exit(f"factory: could not make the follow-up: {said}")
    bead_id = made.stdout.strip().splitlines()[0] if made.stdout.strip() else ""
    print(f"factory: follow-up {bead_id} ({title}) put off until {day.isoformat()}")
