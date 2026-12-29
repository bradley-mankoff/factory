"""Whether a Manager's turn end may stay quiet: the check pi-herdr-ding asks.

`factory quiet --project <repo>` answers by exit status the one question a Manager's
pi-herdr-ding hold check asks at a turn's end: has this Manager's own pane a new Ask waiting
on the Human that it has not sounded for yet, while the person is at the computer? The pane
is the one `FACTORY_PM_AGENT` names in the caller's environment, and the Asks are the
project's open ones, the same reads `factory asks --json --open` lists for the project: the
Beads carrying `waiting-on-human`, whose comments record the pane that asked (an Ask
recording none belongs to the project's Project Manager, as `factory asks` reads it), and
the Human gates in Archon's attention queue, whose asking pane heads the Run's message and
falls back the same way. At the computer is the presence rule the Heeler quiet path already
uses: the console is unlocked and keyboard or mouse input arrived within the quiet window,
the `quiet_while_active_seconds` the Heeler plugin's notify.json
(`~/.config/herdr/plugins/config/heeler/notify.json`) names, or 300 seconds when that file
is absent or names none; a presence read that fails or cannot be read counts as away. It
exits nonzero, printing why on stderr, only when one of those Asks belongs to this pane, is
not yet in this pane's record of remembered Asks, and the person is at the computer, the
record living per pane in the Factory's state (`~/.local/share/factory/quiet/<pane>.json`,
or the folder `FACTORY_QUIET_STATE_DIR` names when one is set). It writes the Asks it finds
there before deciding, so the same Ask waiting at the next turn exits 0 — and a new Ask
seen while the person is away is remembered without a sound, so returning to the Mac does
not sound for it. An Ask the Human answers leaves the record the next time the reads answer
completely, so the same Bead asked again is a new Ask and sounds again; a read that cannot
answer finds no new Ask and forgets nothing it cannot see. With no Ask for this pane — none
waiting, another pane's Ask, a Run moving or ending — it exits 0 silently, and so it does in
a folder with no Beads project, such as the GM's projects folder, which cannot tie the check
to one project (fac-as77.37.2, fac-as77.37.3). The reads are quick script reads, never a
model call, and they do not grow with the Asks already remembered: a turn reads presence
first, then the label list and the attention queue plus only the Asks that are new or
changed, and remembers each of those the moment its read answers. It starts no later new Ask
read after its 1.2-second budget, and a later read still running at its 1.65-second hard
deadline is cut off and counts as one that could not answer. The turn's first new read —
the first new Bead's comments, and the first wave of new gates' Runs — always starts and
is not cut off at the hard deadline: when the opening lists are slow under load, cutting
it off threw it away on every turn, so its Ask was never remembered and never sounded,
though opening lists and that first read together still finish inside pi-herdr-ding's
2-second kill. That first read runs on at its own length, so a first read that itself
ran past the kill would be killed having saved nothing for it and be tried first again
next turn; a cut-off first read instead saves nothing on every turn for good. It exits
on the Asks it read: nonzero only when one read this turn is new for this pane and
the presence read at the turn's start said the person is at the computer. A batch of Asks arriving together is
therefore spread over successive turns — each turn reads and remembers what it reaches
inside the budget and leaves the rest for the next — instead of running past
pi-herdr-ding's 2-second kill on the arrival turn and sounding without ever reading
presence (fac-as77.37.4).
"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sys
import threading

from factory_core.reads import ReadBudget, _PROCESS_STARTED_AT, run_bounded, stop_reads_when_signalled
from factory_core.place import FACTORY_ROOT, file_value, verb_usage
from factory_core.projects import has_beads_project, project_name
from factory_core.asks import bead_ask_keys, gate_ask_keys


# The quiet window a Manager's sound waits within when the Heeler plugin's
# notify.json names none, or cannot be read: 300 seconds, unlike Heeler's own
# default of 0 (fac-as77.37.3).
DEFAULT_QUIET_WINDOW_SECONDS = 300


def quiet_window_seconds():
    """The quiet window in seconds: Heeler's notify.json value, or 300 when it names none.

    The Heeler plugin's notify.json (`~/.config/herdr/plugins/config/heeler/
    notify.json`) names it as quiet_while_active_seconds. The file absent,
    unreadable, or naming no whole non-negative number of seconds — the way
    Heeler's own reading rejects anything else — leaves the 300 second default.
    """
    notify = os.path.join(
        os.path.expanduser("~"), ".config", "herdr", "plugins", "config", "heeler", "notify.json"
    )
    try:
        with open(notify) as handle:
            parsed = json.load(handle)
    except (OSError, ValueError):
        return DEFAULT_QUIET_WINDOW_SECONDS
    value = parsed.get("quiet_while_active_seconds") if isinstance(parsed, dict) else None
    if isinstance(value, bool):
        return DEFAULT_QUIET_WINDOW_SECONDS
    if isinstance(value, int) and value >= 0:
        return value
    if isinstance(value, float) and value >= 0 and value.is_integer():
        return int(value)
    return DEFAULT_QUIET_WINDOW_SECONDS


def at_computer(window_seconds, hard_deadline=None):
    """True when the person is at the computer by the Heeler quiet path's presence rule.

    The console is unlocked and keyboard or mouse input arrived within `window_seconds`
    seconds: `ioreg -c IOHIDSystem -d 4` names the idle time in nanoseconds under
    HIDIdleTime, and `ioreg -n Root -d 1` answers Yes for IOConsoleLocked or
    CGSSessionScreenIsLocked while the console is locked. A read that fails, times
    out or answers in words the rule cannot read counts as away, the way Heeler's
    presence read counts it, so a broken probe never sounds while the person is away.
    A `hard_deadline` bounds each read the same way it bounds an Ask read: a presence
    read the deadline cuts off counts as away (fac-as77.37.4).
    """
    try:
        hid = run_bounded(
            ["ioreg", "-c", "IOHIDSystem", "-d", "4"],
            hard_deadline=hard_deadline, default_timeout=2,
        )
        if hid is None:
            return False
        root = run_bounded(
            ["ioreg", "-n", "Root", "-d", "1"],
            hard_deadline=hard_deadline, default_timeout=2,
        )
        if root is None:
            return False
    except OSError:
        return False
    if hid.returncode != 0 or root.returncode != 0:
        return False
    idle = re.search(r'"HIDIdleTime"\s*=\s*(\d+)', hid.stdout)
    if not idle:
        return False
    if re.search(r'"(IOConsoleLocked|CGSSessionScreenIsLocked)"\s*=\s*Yes', root.stdout):
        return False
    return int(idle.group(1)) / 1e9 < window_seconds


def quiet_state_file(pane):
    """The file of the Asks one pane has already remembered, sounded for or seen while away.

    It lives under `~/.local/share/factory/quiet/`, beside the other state the Factory
    keeps there, unless `FACTORY_QUIET_STATE_DIR` names the folder, as a test's scratch
    folder does. Pane names are already safe file names; any character outside a letter,
    a digit, an underscore, a dot or a dash is dashed so the name stays one safe file name.
    """
    folder = os.environ.get("FACTORY_QUIET_STATE_DIR") or os.path.join(FACTORY_ROOT, "quiet")
    safe = re.sub(r"[^A-Za-z0-9_.-]", "-", pane)
    return os.path.join(folder, f"{safe}.json")


def remembered_asks(pane):
    """The Ask entries the pane has already remembered, keyed by Ask key; empty when no record can be read.

    Each entry holds its Ask's key and what a later turn needs to answer for that Ask
    without reading it again: for a gate, the pane that asked it; for a Bead Ask, that
    pane and how many comments the Bead held when they were last read.
    A missing or unreadable record reads as none remembered: the next new Ask for the
    pane sounds at the computer, and the record is written again, rather than the check
    failing on its own state.
    """
    try:
        with open(quiet_state_file(pane)) as handle:
            recorded = json.load(handle)
    except (OSError, ValueError):
        return {}
    entries = {}
    if isinstance(recorded, list):
        for item in recorded:
            if isinstance(item, dict) and isinstance(item.get("key"), str):
                entries[item["key"]] = item
    return entries


def remember_asks(pane, entries):
    """Writes the pane's remembered Ask entries to its record, making the state folder when missing.

    Entries are written in key order, so an unchanged record writes the same bytes. The
    write goes to a beside file that replaces the record whole, because the quiet check
    writes as each new Ask resolves (fac-as77.37.4) and pi-herdr-ding may kill it
    mid-write: a record half-written would read as none remembered and every read Ask
    would sound again. A folder that cannot be written leaves this turn's answer
    standing — the sound has already been decided — and the next turn sounds again
    rather than the check failing.
    """
    path = quiet_state_file(pane)
    tmp = path + ".tmp"
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(tmp, "w") as handle:
            json.dump([entries[key] for key in sorted(entries)], handle)
        os.replace(tmp, path)
    except OSError:
        pass


def quiet(argv):
    """Answers by exit status whether this pane has a new Ask to sound for, and says so.

    It takes the project folder as --project, with ~ and a link resolved, and reads the
    project's open Asks from there. Not quiet is exit nonzero with the reason on stderr,
    the one answer a pane's pi-herdr-ding hold command lets the sound play on, and it
    happens only when an open Ask — on a Bead, or a Human gate in Archon's queue — belongs
    to the pane `FACTORY_PM_AGENT` names, is absent from that pane's remembered record, and
    the person is at the computer by the Heeler quiet path's presence rule (see
    `at_computer` and `quiet_window_seconds`). The check updates the record first, so a
    new Ask seen while the person is away is remembered without a sound and returning to
    the Mac does not sound for it. Every other answer is exit 0 and no output: no Ask for
    this pane, another pane's Ask, a Run moving or ending, a folder with no Beads project,
    no pane named, or the person away. An Ask leaves the record only when its read answered
    completely and no longer lists it, so an answered Ask asked again sounds again and a
    failed read forgets nothing (fac-as77.37.2, fac-as77.37.3). Presence is read first,
    then the label list and the attention queue, plus the comments or Run of an Ask that
    is new or changed since the record was written — never one read per Ask already
    remembered — and each new or changed Ask is remembered the moment its read answers.
    No later new Ask read starts after the read budget from the check's start, and a
    later read still running at the hard deadline is cut off and counts as unread;
    both moments are QUIET_READ_BUDGET_SECONDS and QUIET_HARD_DEADLINE_SECONDS,
    unless the environment names other seconds (see `_deadline_seconds_from_env`).
    The turn's first new read always starts and is not cut off at that deadline, so
    a slow label or queue read cannot throw the same Ask away on every
    turn without it ever sounding; a first read that itself ran past pi-herdr-ding's
    kill is tried first again next turn, the Asks other reads saved staying remembered.
    The exit status
    answers on the Asks read this turn and that first presence read: nonzero only when a
    new Ask for this pane was read this turn and the person was at the computer. The Asks a bounded turn never
    reached are read on the next turn, so a batch arriving together is spread over
    turns instead of running past pi-herdr-ding's 2-second kill and sounding without an
    answer (fac-as77.37.4).
    """
    project = None
    while argv:
        if argv[0] == "--project":
            if len(argv) < 2:
                sys.exit(f"factory: --project needs the repo to ask about\n{verb_usage('quiet')}")
            project = argv[1]
            argv = argv[2:]
        else:
            sys.exit(f"factory: quiet does not take '{argv[0]}'\n{verb_usage('quiet')}")
    if project is None:
        sys.exit(f"factory: quiet needs --project <repo>\n{verb_usage('quiet')}")
    pane = (os.environ.get("FACTORY_PM_AGENT") or "").strip() or None
    repo = os.path.realpath(os.path.expanduser(project))
    if pane is None or not has_beads_project(repo):
        return
    # Stopping this check ends every read it has running — its Bead and gate
    # reads run in two threads — so no bd is left queued behind it (fac-as77.141).
    stop_reads_when_signalled()
    # Presence is read first, before any Ask read starts: pi-herdr-ding plays the sound
    # when it kills this check at 2 seconds, so a check that read presence only at the
    # end sounds while the person is away whenever its Ask reads ran over (fac-as77.37.4).
    # Each reader owns one ReadBudget from the same start moment, so the two readers'
    # first new reads are each the unbounded one while both budgets end together.
    started_at = _PROCESS_STARTED_AT
    bead_budget = ReadBudget(started_at)
    gate_budget = ReadBudget(started_at)
    present = at_computer(quiet_window_seconds(), bead_budget.hard_deadline)
    manager_pane = file_value(os.path.join(repo, ".archon", ".env"), "FACTORY_PM_AGENT") or None
    # The record is read next: an Ask it already holds is answered for from its entry,
    # so this turn reads only the Asks that are new or changed (fac-as77.37.4). The Bead
    # reads and the gate reads then run together, because they ask different tools
    # different questions and neither waits on the other's answer: the turn waits for
    # the slower of the two, not for both in a row.
    recorded = remembered_asks(pane)
    remembered = dict(recorded)
    saving = threading.Lock()

    def remember_entry(entry):
        # Remember each new or changed Ask as its read answers, while the reads are
        # still running: the budget stops this turn partway through a batch arriving
        # together, and a record written only at the end would lose the Asks already
        # read, so the next turn would read and sound for them again (fac-as77.37.4).
        # Only additions are saved here; forgetting an answered Ask still waits for a
        # complete read below.
        with saving:
            if remembered.get(entry["key"]) != entry:
                remembered[entry["key"]] = entry
                remember_asks(pane, remembered)

    with ThreadPoolExecutor(max_workers=2) as pool:
        bead_read = pool.submit(
            bead_ask_keys, repo, manager_pane, recorded, bead_budget, remember_entry
        )
        gate_read = pool.submit(
            gate_ask_keys, repo, manager_pane, recorded, gate_budget, remember_entry
        )
        bead_asks, beads_complete = bead_read.result()
        gate_asks, gates_complete = gate_read.result()
    found = bead_asks + gate_asks
    for key, _asking_pane, entry in found:
        remembered[key] = entry
    # An Ask leaves the record only when its kind's read answered completely and no
    # longer lists it, so a failed read forgets nothing it cannot see. An Ask of another
    # pane's stays in the record while it waits, which is how the next turn knows not
    # to read it again.
    for prefix, asks, complete in (
        ("bead:", bead_asks, beads_complete),
        ("gate:", gate_asks, gates_complete),
    ):
        if complete:
            listed = {key for key, _asking_pane, _entry in asks}
            remembered = {
                key: entry
                for key, entry in remembered.items()
                if not key.startswith(prefix) or key in listed
            }
    if remembered != recorded:
        remember_asks(pane, remembered)
    new_asks = {
        key for key, asking_pane, _entry in found if asking_pane == pane and key not in recorded
    }
    if new_asks and present:
        sys.exit(
            f"factory: not quiet: {pane} has a new Ask waiting on the Human in {project_name(repo)}"
        )
