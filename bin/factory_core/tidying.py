"""Tidying: Managers nobody needs close themselves, and Managers who are needed are opened.

    bin/watchdog calls run(acting, log) at every look, after its own look

The watchdog's tidying turn (fac-as77.36.2). A Manager the rule below does not name is asked to
close (`managers.ask_to_close`): the Manager itself acts on the request once it is quiet for
fifteen minutes, and drops a request older than two minutes (project-manager/factory-manager.ts).
No program signals a Manager, reads its screen or types into its box to close it. It quits as
when a person quits it, so its record holds its goodbye and no look reports it as died. At a
later look the pane it held is closed, with its tab when only herdr's own sidebar would be
left in it, and with its space when the tab was the space's last; a pane that never held a
Manager, or in which something else now runs, is not closed.

What stays open is the person's rule: everything that is working or waits for him, and the
Managers above each (`who_is_needed`, the one function the closing here and the opening of
needed Managers both ask, so no look closes what the next one opens). A Manager stays when it
works or has a prompt open, when a Run it started is going or waits at a gate, when a question
of its own is open, when a line in its Notice file still waits for it (`_waiting_notice`: one
never taken in, or one it took in less than a day ago but has not acted on; a line marked
`[later]` after its date does not wait in this sense, for it starts no turn of its own and is
read when the Manager is next awake), when it has been
idle for less than two minutes, when its pane is in the tab on screen, and when it is the GM,
which always stays. Above a staying Epic Manager stands its Project Manager. A
read that could not be made keeps everything it would have decided about: Archon unreadable
asks nobody to close and opens nobody; herdr unreadable does the same whenever the panes must
be read to decide -- a Manager to ask to close, a pane to settle, or a needed Manager that
died -- while a Manager that closed with a goodbye and is needed is still opened then, herdr
refusing that start being its one log line; and a project's questions unreadable keep every
Manager of that project. A retired project's questions are left out altogether, though: the
person has put the project away, so its Managers close when idle, and an open question there,
still on the status page, keeps none of them -- nor the Managers above the one it names --
open, and opens none of them. A project's questions are read only when a Manager of it may be asked
to close or opened: a running Manager that the first pass,
before Runs and questions are read, does not name as needed, or a closed Manager on record,
since only the read can say whether a going Run or an
open question names it -- in practice, every project with a closed Manager on record.

A line that is not marked `[later]` and is left in a Manager's Notice file while it closes
must not lie unread: at the look that would settle its pane, a line that still waits opens
the Manager again through `managers.bring_back` (asked with `why_it_waits`, as for the
person's own answer), wherever its pane now is -- gone, holding something else, or behind
another program. A `[later]` line left while it closes opens nobody and its pane is settled
as any other closing Manager's: the line stands in the file until the Manager is next awake
for another line or for a prompt, which brings it in then. A Manager of a
retired project is not opened: the tidying leaves retired projects out itself. Every other
way back for a closed Manager already exists (`bin/tell-pm`, `factory answer`, a Run's ending).

At each look, every Manager `who_is_needed` names and that is not running is opened the same
way -- through `managers.bring_back`, asked with `why_it_waits` `woken` as for the person's own
answer, with no message and no focus taken, so no model is called: the one that started a
going Run, the one whose question is open, and those above each. This holds in a paused or
below-the-floor project; a retired project is left out by this module itself, as above. The
openings are taken one after another, each waited for until its Manager is ready -- so the
seconds in its log line are the true time, and the next opening finds it on record and opens
in its space beside it -- the Managers above first: Project Manager, then Epic Manager, so
one project's Managers share one space, named after the project. A look that has spent ninety seconds on openings
starts no further one and leaves the rest to the next look. The openings made while a closed
Manager's pane is settled, for a line still waiting there, stand in that same list under the
same ninety seconds and ten-minute note, so no Manager is started twice in one look for two
reasons, and the Managers above come first across the whole look, not within each kind of
opening alone.

A Manager that died without a goodbye is opened here too, whatever the watchdog's setting
says -- on, on record or off -- and only once it is safe: its pane is gone, so nothing stands
there for herdr to start it in and `bring_back` opens it where its project's Managers run;
or its pane has been seen at an empty shell prompt at two looks in a row for the same death,
so the start is typed into that pane itself (`managers.restart_in_own_pane`), as the
watchdog's own repair types it, and no empty pane is left standing beside a new one. That
judgment is the watchdog look's own (`managers.empty_look_counts`), asked here with this
tidying's own sightings kept in `watchdog/tidying-seen.json`; a pane with a launcher in front
of its shell, as when herdr is starting the Manager there again after a restart of the Mac or
of herdr, is left alone and starts the count of empty looks anew. This matters most where
the watchdog's own look passes a died Manager over: one whose pane is gone, and one in a
paused or below-the-floor project, which that look leaves alone. Where both looks would
start the same Manager in its pane in the same look, the watchdog's runs first and its start
note -- the same per-Manager lock and note both starts keep -- makes this tidying's leave it
alone, and the start is noted in `watchdog/tidying-openings.json` besides, so it is started
once and not twice over the looks after it either. A start typed here for a Manager that
does not come up on the record is not typed again for ten minutes
(`watchdog/tidying-openings.json`), so a launcher
that exits early does not leave a new pane at every look; one that does not become ready in
time is one log line here and stops neither the look nor the other openings. The GM is never opened here: it
always stays when it runs, and its start belongs to other work. Why a needed Manager was not opened -- its project retired,
its folder gone, or its project unreadable -- and why a project's Managers were left alone for
unreadable questions or no listing are each said once and not at every look, kept between
looks in `watchdog/tidying-said.json`.

On record (`acting` False) nothing is asked to close, opened or has its pane closed: one `would have:`
line in the watchdog's log for each Manager it would have asked, pane or opening. A real
opening is one line with the seconds it took. Closings and openings are no faults and never
go into faults.jsonl. The setting is `TIDYING` in
`factory_core/settings.py`, read apart from `WATCHDOG` by the watchdog; with it off this
module is not called and nothing here is read.

Once a day the same look removes finished worktrees (fac-as77.36.1): at the first look a
day or more after the last daily one -- kept in watchdog/daily-worktrees.json, stamped
before judging, so an hour later no report runs and a removal that failed waits until
tomorrow -- whether builds are going or not. Every listed project with more than its main
checkout is judged by `bin/worktrees --all --json` alone, which also gives the command
each finished row is removed with; this module holds no rule of its own about a worktree.
A paused, retired or below-the-floor project is left out, and so is one whose report could
not be read or whose fetch failed: nothing is removed there. Each removal is one line in
the watchdog's log (`would have: removed ...` on record, and no news line then), a failed
removal is one line naming its trouble and stops neither the other removals nor the look,
and what was removed is one line in the news for each project. A worktree whose folder is
gone counts as removed whatever its command answered; one still standing after its
command is named to its Manager as finished but not removed, with `git worktree remove`
as the way to clear it.

What the daily look could not call finished is named to the Manager it belongs to
(fac-as77.36.4): the Epic Manager while its Epic is open, else the Project Manager, in one
line for each Manager naming each worktree, what it holds and the rule -- land work that
is approved and get to work on the rest, and only where its Bead or Epic is already closed
commit what is uncommitted to its branch so nothing is lost and remove the worktree. It
is told at the earliest a day after anything last changed in the worktree and at most
once a week for each, kept in watchdog/worktree-told.json, and a line the message program
could not leave is not counted as told, so the next daily look tries again. A worktree in
use, one changed within the day, and one the report could not judge -- pull requests,
Runs, Epics or Managers unreadable -- are named to nobody, and the person hears nothing
of any of it. A failure in the Managers'
part is one line here and never stops the daily part, nor the daily part the look above it
(the watchdog calls this module after its own look, and catches whatever it raises).
"""
import datetime
import hashlib
import json
import os
import re
import shlex
import time

from factory_core import epics as epics_module
from factory_core import managers, news
from factory_core import runs as runs_module
from factory_core.asks import mac_wide_limits, project_asks
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.projects import below_priority_floor, exported_beads, listed_repos, main_checkout, priority_floor, project_name, project_roadmap, state_among
from factory_core.reads import _deadline_seconds_from_env, run_bounded

# How long a Manager must have stood idle before the tidying may ask it to close. Inside two
# minutes it has only just settled, and the person may still be about to speak to it.
IDLE_FOR = 2 * 60

# How long a Notice a session took in stays retryable: project-manager/notices.ts reads a
# `delivered` record older than its deliveredTtlMs, a day, as acted on, and so does the
# waiting check here.
DELIVERED_FOR = 24 * 60 * 60

# The mark bin/tell-pm --later puts after a line's date, read as project-manager/notices.ts
# reads it: such a line starts no turn of its own, so it never by itself keeps a Manager open
# or opens one again -- it is read when the next ordinary line or prompt wakes the Manager.
LATER_MARK = re.compile(r"^\d{4}-\d\d-\d\d \d\d:\d\d \[later\] ")

# How often the worktrees are judged: at the first look a day or more after the last daily
# look's stamp.
DAILY_FOR = 24 * 60 * 60
DAILY_STAMP = os.path.join(FACTORY_ROOT, "watchdog", "daily-worktrees.json")
# The reasons this tidying already said once -- a project's Managers left alone, a needed
# Manager not opened -- kept between looks so the same why is not said at every look.
SAID_STAMP = os.path.join(FACTORY_ROOT, "watchdog", "tidying-said.json")
# When this tidying last typed a start for each Manager it opened, kept between looks so a
# start that did not come up on the record is not typed again for ten minutes.
OPENED_STAMP = os.path.join(FACTORY_ROOT, "watchdog", "tidying-openings.json")
OPENED_AGAIN_FOR = 10 * 60
# How long one look may spend opening Managers before it leaves the rest to the next look: a real
# start takes about ten seconds, so a look that waited for every Manager it did not need to hurry
# for could be held for minutes. FACTORY_OPENINGS_BUDGET_SECONDS names other seconds for tests, as
# the other deadlines in this Mac's programs do.
OPENINGS_FOR = 90
# The order openings are taken in, the Managers above first, so one project's Managers share one
# space: a Manager opened after another of the project's is up is opened in that one's space.
# Any other role follows, by label.
ABOVE_FIRST = {"pm": 0, "em": 1, "eo": 1}
# This tidying's own sightings of died Managers' panes between looks, in the shape the
# watchdog keeps in seen.json, judged by the same `managers.empty_look_counts`.
SEEN_STAMP = os.path.join(FACTORY_ROOT, "watchdog", "tidying-seen.json")
# The report fetches and asks after every branch, so it gets minutes; one removal gets
# two, which is longer than any of its commands takes.
REPORT_TIMEOUT = 300
REMOVAL_TIMEOUT = 120
# How long a worktree may stand after its Manager was told of it before that Manager is told
# of it again: at most once a week for each worktree (fac-as77.36.4).
WEEK_FOR = 7 * 24 * 60 * 60
# When each worktree was last named to its Manager, as {path and branch: epoch}, kept
# between looks in watchdog/worktree-told.json. A line that could not be left is never
# noted here, so the next daily look tries it again.
TOLD_STAMP = os.path.join(FACTORY_ROOT, "watchdog", "worktree-told.json")


def _idle_seconds(manager):
    """How long this Manager has stood in its state, or None when its moment cannot be read,
    so an idle Manager of unknown standing is kept rather than asked on a guess."""
    try:
        then = datetime.datetime.fromisoformat(str(manager.state_at).replace("Z", "+00:00"))
    except ValueError:
        return None
    if then.tzinfo is None:
        then = then.replace(tzinfo=datetime.timezone.utc)
    return time.time() - then.timestamp()


def _newest_by_label(everyone):
    """Each Manager label's newest record, a running one first, as `last_known` chooses.

    An Epic agent answers to both its labels across the rename (the em-... it runs under
    now and the eo-... of a record written before it): a needed label read from a going
    Run or an open Ask may carry either, so the newest record of the pair stands under
    both names (`managers.epic_labels`). A record install set aside answers to neither:
    its label and role are the retired ones, and no pair names them."""
    by_label = {}
    for manager in everyone:
        held = by_label.get(manager.label)
        if held is None or (manager.running, manager.started_at) > (held.running, held.started_at):
            by_label[manager.label] = manager
    for manager in list(by_label.values()):
        if manager.role in ("em", "eo") and manager.epic:
            for label in managers.epic_labels(manager):
                held = by_label.get(label)
                if held is None or (manager.running, manager.started_at) > (held.running, held.started_at):
                    by_label[label] = manager
    return by_label


def who_is_needed(everyone, going, asks_by_project, focused_panes, waiting=()):
    """The labels of the Managers that must be open: the GM always; a running Manager that is
    working, has a prompt open, has been idle for less than two minutes (or its standing cannot
    be read), or whose pane is in the tab on screen; a Manager in `waiting`, whose Notice file
    holds a line that still waits for a session to act on it (`_waiting_notice`, read by the
    caller, so this stays a pure function of its arguments); the Manager that started each
    going Run; the Manager each open question names in `asks_by_project` (project name to its
    open Asks, as `asks.project_asks` answers them); and above each of those, its Project
    Manager where it is an Epic Manager. Pure, so the closing and the opening decide
    by the same rule: a project missing from `asks_by_project` simply offers no question
    here, and its caller keeps that project's Managers itself when their questions could not
    be read."""
    by_label = _newest_by_label(everyone)
    people = list(by_label.values())
    needed = set()
    for manager in people:
        if manager.role == "gm":
            needed.add(manager.label)
        elif manager.running:
            idle_for = _idle_seconds(manager) if manager.state == "idle" else None
            if manager.state != "idle" or manager.label in waiting or idle_for is None or idle_for < IDLE_FOR or manager.pane in focused_panes:
                needed.add(manager.label)
    for run in going or []:
        if run.pane:
            needed.add(run.pane)
    for asks in asks_by_project.values():
        for ask in asks:
            if ask.get("asking_pane"):
                needed.add(ask["asking_pane"])
    # A needed label carried under the Epic agent's other name still needs that Manager
    # itself, under its own label: both stand in the set, so every reader of it below --
    # the closing candidates above all -- finds the one agent either way it was named.
    for label in list(needed):
        held = by_label.get(label)
        if held is not None:
            needed.add(held.label)

    def above(manager):
        """The labels standing above this Manager: its Project Manager, where it is an Epic
        Manager (eo in a record from before the rename), and nothing above that."""
        labels = []
        if manager.role in ("em", "eo"):
            project = next((each for each in people if each.role == "pm" and each.project == manager.project), None)
            if project:
                labels.append(project.label)
        return labels

    changed = True
    while changed:
        changed = False
        for label in list(needed):
            held = by_label.get(label)
            if held is None:
                continue
            for over in above(held):
                if over not in needed:
                    needed.add(over)
                    changed = True
    return needed


def _is_plugin(pane):
    """The sidebar and other panes herdr's own plugins draw hold no one's work."""
    return any(str(name).startswith("herdr-sidebar") for name in pane.get("tokens") or {}) or pane.get("label") == "Sidebar"


def _notice_waits_at(base):
    """Whether a line in the Notice file named `base` (or a kept line beside it)
    still waits for a session to act on it, by the status file beside that file:
    a line waits when no session has acted on it and it is either never taken in
    or taken in less than a day ago but not acted on (see `_waiting_notice`). A line
    marked `[later]` after its date is passed over here, whether a session took it
    in or not: it starts no turn of its own, so no look keeps or reopens a Manager
    for it alone."""
    lines = []
    for suffix in (".md", ".held"):
        try:
            with open(os.path.join(managers.NOTICES, f"{base}{suffix}"), encoding="utf8", errors="ignore") as handle:
                text = handle.read()
        except OSError:
            continue
        # A line with no newline after it is one still being written, not a Notice.
        for line in text.split("\n")[:-1]:
            line = line[:-1] if line.endswith("\r") else line
            if line.strip():
                lines.append(line)
    if not lines:
        return False
    statuses = {}
    try:
        with open(os.path.join(managers.NOTICES, f"{base}.status"), encoding="utf8", errors="ignore") as handle:
            for line in handle:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(record, dict):
                    continue
                at = record.get("at", 0)
                if not isinstance(record.get("id"), str) or record.get("status") not in ("delivered", "acted on") or isinstance(at, bool) or not isinstance(at, (int, float)):
                    continue
                statuses[record["id"]] = (record["status"], at)
    except OSError:
        pass
    now_ms = time.time() * 1000
    for line in lines:
        if LATER_MARK.match(line):
            continue
        held = statuses.get(hashlib.sha256(line.encode()).hexdigest()[:16])
        if held is None:
            return True
        status, at = held
        if status == "delivered" and now_ms - at <= DELIVERED_FOR * 1000:
            return True
    return False


def _waiting_notice(manager):
    """Whether a line in this Manager's Notice file (or a kept line beside it) still waits for
    a session to act on it -- the one reading the closing and the opening again both ask. A
    line waits when no session has acted on it and it is either never taken in (no record
    beside the file says a session took it in) or taken in less than a day ago but not acted
    on: a turn that failed or was stopped leaves its lines at `delivered` in
    project-manager/notices.ts, and asking such a Manager to close would have a later look
    open it again for that line and call the model again, around a circle, until the day
    ends it. Past a day a delivered line counts as handled here, as notices.ts counts it
    (its deliveredTtlMs), so it neither keeps its Manager open nor opens it again. A line
    marked `[later]` after its date waits in neither way here, taken in or not: notices.ts
    gives it no turn of its own, so keeping or reopening a Manager for it would call the
    model to no purpose; it is read when the next ordinary line or prompt wakes the Manager.
    The records beside the file are read as notices.ts reads them: the last sound
    record for an id wins, and one written before the time was kept reads as
    recorded long ago. An Epic agent's pair of labels across the rename are
    both read, each by its own status file: a line a Run started before the
    rename left in the eo-... file waits for the em agent's next session,
    which takes it in (notices.ts), as one left in the em-... file waits for a
    Manager whose newest record still carries the eo label."""
    # Both labels of an Epic agent, named exactly (`managers.epic_labels`): a plain prefix
    # swap would miss the hashed pair of a very long Epic id, whose two labels differ in
    # more than their prefix (bin/pm-pane).
    bases = [each for each in managers.epic_labels(manager) if each]
    return any(_notice_waits_at(base) for base in bases)


def _on_screen_panes(panes):
    """Every pane in the tab the person is looking at: herdr shows the whole tab, sidebar or
    split other half included, so every pane in the focused pane's tab is on screen, not only
    the pane holding the focus."""
    focused_tabs = {str(pane.get("tab_id")) for pane in panes if isinstance(pane, dict) and pane.get("focused") and pane.get("tab_id")}
    return {
        str(pane.get("pane_id"))
        for pane in panes
        if isinstance(pane, dict) and pane.get("pane_id") and (pane.get("focused") or (pane.get("tab_id") and str(pane.get("tab_id")) in focused_tabs))
    }


class _Openings:
    """One look's openings: every Manager this look opens, for whichever reason -- a needed
    Manager that is not running, or one that closed with a line still waiting while its pane
    is settled -- stands in one list, sorted above first, under one ninety-second budget and
    one ten-minute note, so the Managers above come first across the whole look and no Manager
    is started twice in one look for two reasons. The budget's clock starts at the first
    opening (`begin`), so the seconds before it -- sighting panes, reading herdr -- are not
    spent on openings. `noted` is tidying-openings.json's {label: epoch} between looks, and
    `write` keeps every note still younger than ten minutes, whichever path this look took
    past its Manager, so a look never throws away a failed start's note for a Manager it did
    not reach."""

    def __init__(self, noted):
        self.began = None
        self.budget = _deadline_seconds_from_env("FACTORY_OPENINGS_BUDGET_SECONDS", OPENINGS_FOR)
        self.noted = noted
        self.loaded = dict(noted)

    def begin(self):
        """Starts the budget's clock at the first opening of the look."""
        if self.began is None:
            self.began = time.monotonic()

    def spent(self):
        """Whether the openings so far have spent this look's budget, so no further one starts."""
        return self.began is not None and time.monotonic() - self.began >= self.budget

    def noted_recently(self, label, acting):
        """Whether a start for this Manager was typed within ten minutes, so it is not typed
        again in this look."""
        return acting and label in self.noted and 0 <= time.time() - self.noted[label] < OPENED_AGAIN_FOR

    def note(self, label, outcome):
        """Notes one opening's outcome in tidying-openings.json for the next looks -- for a
        start typed here, one the watchdog's own look typed in this Manager's pane a moment
        ago, or one that failed to become ready -- so a launcher that exits early does not
        leave a new pane at every look. A start another caller typed (`bring_back` found it
        under way) is not noted: a later look tries it again once that caller is done."""
        if outcome in ("opened", "failed", "already-started"):
            self.noted[label] = time.time()

    def write(self, log):
        """Keeps every noted start still younger than ten minutes between looks, and no older
        one, whichever path this look took past its Manager."""
        kept = {
            label: epoch
            for label, epoch in sorted(self.noted.items())
            if 0 <= time.time() - epoch < OPENED_AGAIN_FOR
        }
        if kept == self.loaded:
            return
        try:
            _write_openings(kept)
        except OSError as failure:
            log(f"could not note when Managers were opened: {failure}")


def _open(manager, acting, log, again=False, say_once=None, states=None, blocked=False, own_pane=False):
    """Opens one Manager on its own conversation, with no first message, and says in one log
    line what became of it. The one opening the whole look shares -- a Manager that closed with
    a line still waiting (`again`, wherever its pane now is) and a needed Manager that is not
    running -- so the rule that nothing opens in a retired project, and every guard around
    it, stands in one place. Asked with `why_it_waits` `woken`, as for the person's own
    answer, so a paused or below-the-floor project opens; a retired project is left out here.

    `say_once`, when given, is the caller's writer for a refusal said once and not at every
    look; without it a refusal is logged plainly. `states`, when given, is the caller's
    per-project roadmap cache for this look. `blocked` says the caller could not read this
    Manager's project's questions: after the folder check nothing is opened and nothing is
    said here, the caller having already said why the project was left alone. `own_pane`
    says a Manager that died is started in the pane it died in
    (`managers.restart_in_own_pane`) instead of in a pane `bring_back` makes. Every opening
    waits until its Manager is ready, so the seconds in its log line run until it is up and
    the next opening finds it on record; FACTORY_OPENING_TIMEOUT_SECONDS names other seconds
    to wait for tests, as the other deadlines in this Mac's programs do.

    Hands back "opened" when a start was typed and its Manager became ready, "underway" when
    another caller's start is already noted under way, "already-started" when the watchdog's
    own look typed this Manager's start in its pane a moment ago (or it is on record running
    there), "failed" when herdr refused the start or it did not become ready in time --
    each said in one log line here -- "refused" when it will not be opened here (its folder
    is gone, or its project is retired), and "later" when nothing was opened and a later
    look should try again: on record, or its project unreadable or blocked."""
    label = manager.label
    suffix = " again" if again else ""
    held_line = ", whose pane held a line while it closed" if again else ""

    def refuse(line):
        """Says why this Manager was not opened, once where the caller keeps said-onces."""
        if say_once is not None:
            say_once(f"open:{label}", line)
        else:
            log(line)

    why = managers.why_it_waits(manager, allow_in_run=True, woken=True)
    if why:
        refuse(f"did not open {label}{suffix}: {label} {why}")
        return "refused"
    if blocked:
        return "later"
    if states is not None and manager.project in states:
        state = states[manager.project]
    else:
        state = project_roadmap(main_checkout(manager.folder), limits=mac_wide_limits()).get("state")
        if states is not None:
            states[manager.project] = state
    if state == "unreadable":
        refuse(f"could not read {manager.project}'s project, so {label} was not opened{suffix}")
        return "later"
    if state == "retired":
        refuse(f"did not open {label}{suffix}: its project is retired")
        return "refused"
    if not acting:
        log(f"would have: opened {label}{suffix}{held_line}")
        return "later"
    began = time.monotonic()
    try:
        timeout = _deadline_seconds_from_env("FACTORY_OPENING_TIMEOUT_SECONDS", managers.SESSION_TIMEOUT)
        if own_pane:
            if not managers.restart_in_own_pane(manager, wait=True, timeout=timeout):
                # Already started in this pane -- the watchdog's own repair typed it a moment
                # ago, under the same lock and note -- or on record running: nothing is said
                # here and no second start is typed beside it.
                return "already-started"
        else:
            started = managers.bring_back(manager, asked_as="watchdog", timeout=timeout, wait=True, allow_in_run=True)
            if started.endswith("is being started"):
                return "underway"
            if not started.startswith("started "):
                # Already running again: the record then standing settles this at a later
                # look, so nothing is said or dropped here.
                return "later"
    except managers.ManagerNotStarted as failure:
        log(f"could not open {label}{suffix}: {failure}")
        return "failed"
    seconds = f"{time.monotonic() - began:.3f} seconds"
    tail = f"{held_line}, in {seconds}" if again else f" in {seconds}"
    log(f"opened {label}{suffix}{tail}")
    return "opened"


def _close_panes(everyone, acting, log, settled_opening):
    """Closes the pane of each Manager that closed at the tidying's asking and whose pane still
    stands, with its tab or space when nothing else would be left in them. A line that still
    waits was settled before its pane by `_open_all`, which opens its Manager again elsewhere,
    whatever became of its pane: opened elsewhere or refused there, this pane may still be
    settled at this look; any other outcome -- already under way, refused by herdr, not become
    ready, spent out of the look's budget, or noted from ten minutes ago -- keeps its close
    request for a later look, as does a pane in the tab on screen or behind another program (a
    pane somebody else now runs in, and a pane already gone, take theirs away once no line
    still waits). The pane list this judges by -- which tab is on screen, what stands in each
    pane, and what else stands in each tab and space -- is read here, after `_open_all` has
    waited for the look's openings, never the list read before them: a pane the person opened
    beside a closed Manager's pane while an opening was waited for must keep its tab and space
    standing. When that read cannot be made, nothing is closed and no close request is taken
    away, so the next look tries again."""
    if not any(manager.ended and manager.pane and managers.close_asked(manager) for manager in everyone):
        return
    panes = managers.herdr_list("panes", "pane", "list")
    if panes is None:
        log("herdr could not be read, so no closed Manager's pane was closed")
        return
    entries = {str(pane.get("pane_id")): pane for pane in panes if isinstance(pane, dict) and pane.get("pane_id")}
    on_screen = _on_screen_panes(panes)
    running_by_label = {}
    for manager in everyone:
        if manager.running:
            running_by_label[manager.label] = manager

    eligible = {}
    for manager in everyone:
        if not (manager.ended and manager.pane and managers.close_asked(manager)):
            continue
        back = running_by_label.get(manager.label)
        if back is not None and back.pane == manager.pane:
            managers.drop_close_request(manager)
            continue
        outcome = settled_opening.get((manager.label, manager.pane))
        if outcome is not None and outcome not in ("opened", "refused"):
            continue
        entry = entries.get(manager.pane)
        if entry is None:
            managers.drop_close_request(manager)
            continue
        if entry.get("agent"):
            managers.drop_close_request(manager)
            continue
        if manager.pane in on_screen or not managers.at_a_shell_prompt(manager.pane):
            continue
        eligible.setdefault(manager.pane, []).append(manager)

    if not eligible:
        return
    if not acting:
        for pane_id in sorted(eligible):
            for manager in eligible[pane_id]:
                log(f"would have: closed {manager.label}'s pane")
        return

    plugin = {pane_id for pane_id, entry in entries.items() if _is_plugin(entry)}
    standing = set(eligible) | plugin

    def all_going(entries_held):
        return bool(entries_held) and all(str(each.get("pane_id")) in standing for each in entries_held)

    tabs = {}
    spaces = {}
    for entry in entries.values():
        if entry.get("tab_id"):
            tabs.setdefault(str(entry["tab_id"]), []).append(entry)
        if entry.get("workspace_id"):
            spaces.setdefault(str(entry["workspace_id"]), []).append(entry)
    tabs_going = {tab for tab, held in tabs.items() if all_going(held) and any(str(each.get("pane_id")) in eligible for each in held)}
    spaces_going = {space for space, held in spaces.items() if all_going(held) and any(str(each.get("pane_id")) in eligible for each in held)}

    def closed_through(kind, target, managers_held, said):
        """Closes one pane, tab or space for these Managers, logs it per Manager, and takes
        their close requests away; a refusal is one line per Manager and the requests stand,
        for the next look to try again."""
        trouble = managers.close_herdr(kind, target)
        for manager in managers_held:
            if trouble:
                log(f"could not close {manager.label}'s pane: {trouble}")
            else:
                managers.drop_close_request(manager)
                log(f"closed {manager.label}'s pane{said}")
        return not trouble

    # Each pane is handled once in a look: a refused tab or space close is not retried pane by
    # pane below it in the same look, only at the next one, its requests still standing.
    done = set()
    for space in sorted(spaces_going):
        held = [manager for pane_id, holders in sorted(eligible.items()) if pane_id in {str(each.get("pane_id")) for each in spaces[space]} for manager in holders]
        closed_through("workspace", space, held, ", its tab and its space")
        done.update(pane_id for pane_id in eligible if pane_id in {str(each.get("pane_id")) for each in spaces[space]})
    for pane_id in sorted(eligible):
        if pane_id in done:
            continue
        entry = entries[pane_id]
        tab = str(entry.get("tab_id") or "")
        if tab and tab in tabs_going:
            held = [manager for held_pane in sorted(eligible) if str(entries[held_pane].get("tab_id") or "") == tab for manager in eligible[held_pane]]
            closed_through("tab", tab, held, " and its tab")
            done.update(held_pane for held_pane in eligible if str(entries[held_pane].get("tab_id") or "") == tab)
        elif closed_through("pane", pane_id, eligible[pane_id], ""):
            done.add(pane_id)


def _daily_due():
    """Whether a day or more has passed since the last daily look's stamp, or none was ever
    stamped (or it cannot be read): then this look is a daily one."""
    try:
        with open(DAILY_STAMP, encoding="utf8") as handle:
            held = json.load(handle)
        last = held.get("last") if isinstance(held, dict) else None
    except (OSError, ValueError):
        return True
    if isinstance(last, bool) or not isinstance(last, (int, float)):
        return True
    return time.time() - last >= DAILY_FOR


def _stamp_daily():
    """Notes this daily look before judging, so a look an hour later runs no report and a
    removal that failed is not retried until tomorrow's look."""
    os.makedirs(os.path.dirname(DAILY_STAMP), exist_ok=True)
    with open(DAILY_STAMP, "w", encoding="utf8") as handle:
        handle.write(json.dumps({"last": time.time()}) + "\n")


def _worktree_count(main):
    """How many worktrees git lists for a repo, or None when git could not answer."""
    try:
        shown = run_bounded(["git", "-C", main, "worktree", "list", "--porcelain"], cwd=main, default_timeout=30)
    except OSError:
        return None
    if shown is None or shown.returncode != 0:
        return None
    return sum(1 for line in shown.stdout.splitlines() if line.startswith("worktree "))


def _remove(command, main):
    """Runs one finished row's removal command in the main checkout, as a shell line as the
    row gives it, and hands back what went wrong ("" when it was removed)."""
    try:
        done = run_bounded(["/bin/sh", "-c", command], cwd=main, default_timeout=REMOVAL_TIMEOUT, track=False)
    except OSError as failure:
        return str(failure)
    if done is None:
        return "the removal did not answer in time"
    if done.returncode != 0:
        detail = (done.stderr or done.stdout or "").strip().splitlines()
        return detail[-1] if detail else f"exit {done.returncode}"
    return ""


def _read_told():
    """When each worktree was last named to its Manager, as {key: epoch}, kept between looks
    in `watchdog/worktree-told.json`. A file that cannot be read counts as nothing told, so a
    Manager may be told again rather than never."""
    try:
        with open(TOLD_STAMP, encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(held, dict):
        return {}
    return {
        str(key): value
        for key, value in held.items()
        if isinstance(value, (int, float)) and not isinstance(value, bool)
    }


def _write_told(held):
    """Notes when each named worktree was told of, for the next look to read."""
    os.makedirs(os.path.dirname(TOLD_STAMP), exist_ok=True)
    with open(TOLD_STAMP, "w", encoding="utf8") as handle:
        handle.write(json.dumps(held, sort_keys=True) + "\n")


def _told_key(row):
    """One worktree's key in the told record: its path and its branch, so a new worktree
    made where an old one stood is not taken for the old one."""
    return f"{row.get('path') or ''}\t{row.get('branch') or ''}"


def _holds(row):
    """What an unfinished row's worktree holds, in the report's own facts: its uncommitted
    work, its commits in no destination, its failed build, or else the report's reason."""
    held = []
    dirty = row.get("dirty")
    if isinstance(dirty, int) and not isinstance(dirty, bool) and dirty > 0:
        held.append("uncommitted work")
    if row.get("content") == "unlanded":
        destinations = row.get("destinations") or []
        held.append(f"commits not in {','.join(destinations) if destinations else 'its destination'}")
    run = row.get("run") if isinstance(row.get("run"), dict) else None
    if run is not None and run.get("status") == "failed":
        held.append(f"a failed build (Run {run.get('id') or 'unknown'})")
    if held:
        return " and ".join(held)
    return str(row.get("reason") or "").strip() or "work that is not finished"


def _manager_for(row, main, cache):
    """Whose a worktree is, as (kind, epic id or None, given up), or None when who it belongs
    to could not be read. The Run's Bead names it first: the Epic above that Bead, its Epic
    Manager while that Epic is open and its Project Manager once it is closed; the work is
    given up where the Bead or that Epic is already closed. With no Bead, the Epics on the
    row's destinations and branch name it the same way, and a worktree belonging to no Epic
    is its Project Manager's, not given up. `cache` holds this look's listing of every Epic
    by branch, read on first need."""
    run = row.get("run") if isinstance(row.get("run"), dict) else None
    bead = str(run.get("bead") or "") if run else ""
    if bead:
        try:
            records = list(epics_module.ancestor_records(main, bead))
        except epics_module.BeadRecordUnreadable:
            return None
        own = records[0] if records else {}
        epic = next((each for each in records if each.get("issue_type") == "epic"), None)
        given_up = own.get("status") == "closed" or (epic is not None and epic.get("status") == "closed")
        if epic is not None and epic.get("status") != "closed" and epic.get("id"):
            return ("em", str(epic["id"]), given_up)
        return ("pm", None, given_up)
    if cache["branches"] is None and not cache["failed"]:
        try:
            cache["branches"] = epics_module.epic_branches(main)
        except epics_module.BeadRecordUnreadable:
            cache["failed"] = True
    if cache["failed"]:
        return None
    held = []
    destinations = row.get("destinations") if isinstance(row.get("destinations"), list) else []
    for branch in [*destinations, row.get("branch")]:
        if isinstance(branch, str) and branch:
            held.extend(cache["branches"].get(branch, []))
    for epic_id, status in held:
        if status != "closed":
            return ("em", epic_id, False)
    return ("pm", None, bool(held))


def _name_worktrees(candidates, repo, main, project, acting, log):
    """Names each candidate worktree to the Manager who receives the line, one line for each
    such Manager naming all of theirs that are due: an unfinished REVIEW row (its trouble
    None) and a finished row still standing after its removal command (its trouble the
    words of why). Grouping is by that Manager, not by Epic: an Epic that never had an
    Epic Manager receives nothing there, so its worktrees go to the Project Manager with the
    Project Manager's own worktrees, in the one line that Manager receives. A worktree
    told of within the week is left out. A line is counted as told only when the message
    program left it (`managers.leave_line`'s `left`), so one that could not be left is
    tried again at the next daily look; on record nothing is left and nothing is counted.
    A Project Manager is told through report-pm --woken, which this script's own choice
    to wake them makes no news of: the person hears nothing of it."""
    told = _read_told()
    loaded = dict(told)
    now = time.time()
    cache = {"branches": None, "failed": False}
    project_manager = {"label": None}

    def recipient(kind, epic_id):
        """The (label, to_project_manager) a worktree's line goes to: its Epic Manager's label
        when `managers.epic_manager_of` finds that Manager on record -- the one rule tell-pm asks --
        else its Project Manager's."""
        if kind == "em" and epic_id:
            manager = managers.epic_manager_of(main, epic_id)
            if manager is not None:
                return manager.label, False
        if project_manager["label"] is None:
            project_manager["label"] = managers.label_for(main)
        return project_manager["label"], True

    groups = {}
    order = []
    for row, trouble in candidates:
        key = _told_key(row)
        if key in told and 0 <= now - told[key] < WEEK_FOR:
            continue
        path = str(row.get("path") or "")
        resolved = _manager_for(row, main, cache)
        if resolved is None:
            log(f"could not read who {path} belongs to, so it was not named")
            continue
        kind, epic_id, given_up = resolved
        if trouble is not None:
            segment = f"{path} is finished but was not removed ({trouble}): remove it with git worktree remove --force {shlex.quote(path)}"
        elif given_up:
            segment = f"{path} holds {_holds(row)}: commit any uncommitted work to its branch and remove the worktree, so nothing is lost"
        else:
            segment = f"{path} holds {_holds(row)}: land it where it ought to land if the work is approved, and get to work on it if it is not"
        label, to_project_manager = recipient(kind, epic_id)
        if kind == "em" and to_project_manager:
            segment = f"For Epic {epic_id}: {segment}"
        address = label or (f"Epic {epic_id}'s Manager" if kind == "em" else f"{project}'s Project Manager")
        if address not in groups:
            groups[address] = {"to_project_manager": to_project_manager, "epic": epic_id if kind == "em" and not to_project_manager else None, "held": []}
            order.append(address)
        groups[address]["held"].append((row, segment))
    for address in order:
        group = groups[address]
        held = group["held"]
        line = "Worktrees to settle: " + "; ".join(segment for _row, segment in held)
        paths = ", ".join(str(each.get("path") or "") for each, _segment in held)
        if not acting:
            log(f"would have: told {address} about {paths}")
            continue
        if group["to_project_manager"]:
            result = managers.leave_line("report-pm", "--woken", repo, line, cwd=repo)
        else:
            result = managers.leave_line("tell-pm", group["epic"], line, cwd=repo)
        if result.left:
            for row, _segment in held:
                told[_told_key(row)] = time.time()
            log(f"told {address} about {paths}")
        else:
            log(f"could not tell {address} about {paths}: {result.trouble}")
    kept = {key: value for key, value in told.items() if os.path.isdir(key.split("\t")[0])}
    if acting and kept != loaded:
        try:
            _write_told(kept)
        except OSError as failure:
            log(f"could not note when worktrees were named: {failure}")


def _daily_project(repo, acting, log, floor):
    """One project's daily look: judges its worktrees by the report, removes each DEAD row
    with its command, and names the rest it could judge to the Managers they belong to
    (`_name_worktrees`). A project with no worktree past its main checkout, a paused,
    retired or below-the-floor project, and one whose report could not be read or whose
    fetch failed have nothing removed, no worktree named, and no line here beyond a
    removal's own."""
    if not os.path.isdir(repo):
        return
    main = main_checkout(repo)
    if not os.path.isdir(main):
        return
    count = _worktree_count(main)
    if count is None or count <= 1:
        return
    project = project_name(repo)
    entry = project_roadmap(repo, limits=mac_wide_limits())
    if entry.get("state") != "active" or below_priority_floor(entry, floor):
        return
    try:
        shown = run_bounded([os.path.join(BIN, "worktrees"), "--all", "--json"], cwd=main, default_timeout=REPORT_TIMEOUT)
    except OSError as failure:
        log(f"could not judge {project}'s worktrees: {failure}")
        return
    if shown is None:
        log(f"could not judge {project}'s worktrees: the report did not answer in time")
        return
    if shown.returncode != 0:
        detail = (shown.stderr or shown.stdout or "").strip().splitlines()
        log(f"could not judge {project}'s worktrees: {detail[-1] if detail else f'exit {shown.returncode}'}")
        return
    try:
        rows = json.loads(shown.stdout)
    except ValueError:
        log(f"could not judge {project}'s worktrees: the report answered nothing that could be read")
        return
    if not isinstance(rows, list):
        log(f"could not judge {project}'s worktrees: the report answered nothing that could be read")
        return
    if any(isinstance(row, dict) and row.get("fetch") == "failed" for row in rows):
        return

    removed = []
    finished = []
    for row in rows:
        if not isinstance(row, dict) or row.get("verdict") != "DEAD":
            continue
        path = str(row.get("path") or "")
        command = str(row.get("command") or "")
        if not command:
            trouble = "its row gave no removal command"
            log(f"could not remove {path}: {trouble}")
            if path:
                finished.append((row, trouble))
            continue
        if not acting:
            log(f"would have: removed {path}")
            continue
        trouble = _remove(command, main)
        # The folder, not the exit code, says whether it was removed: Archon's complete
        # exits 0 with a Not found line when it holds no environment for the branch,
        # removing nothing, and an adopted row's git half may remove the path before its
        # Archon half fails, which is a removal whatever Archon answered.
        if path and not os.path.exists(path):
            log(f"removed {path}")
            removed.append(path)
            continue
        if not trouble:
            trouble = "it is still there, so the removal command removed nothing"
        log(f"could not remove {path}: {trouble}")
        finished.append((row, trouble))
    if removed:
        news.happened(news.REMOVED, project, f"Removed finished worktrees: {', '.join(removed)}")

    # What is named is told at the earliest a day after anything last changed in it, the
    # finished-but-not-removed rows like the unfinished ones: until then a Manager may
    # still be at work there, and a removal that failed this morning is told of tomorrow.
    now = time.time()

    def changed_long_ago(row):
        changed = row.get("changed_at")
        return isinstance(changed, (int, float)) and not isinstance(changed, bool) and now - changed >= DAILY_FOR

    candidates = [(row, trouble) for row, trouble in finished if changed_long_ago(row)]
    # What the daily look could not call finished, and could judge: a REVIEW row nothing
    # went unreadable on, at least a day after anything last changed in it. A KEEP row is
    # in use and a row that could not be judged is named to nobody, both by their verdict
    # and their unreadable alike.
    for row in rows:
        if not isinstance(row, dict) or row.get("verdict") != "REVIEW" or row.get("unreadable"):
            continue
        if not changed_long_ago(row):
            continue
        candidates.append((row, None))
    if candidates:
        _name_worktrees(candidates, repo, main, project, acting, log)


def _daily_worktrees(acting, log):
    """The daily part: at the first look a day or more after the last, judges every listed
    project with more than its main checkout. One project's failure is one line here and
    stops neither the other projects nor the look."""
    if not _daily_due():
        return
    # The floor and the project list are read before stamping, so a failure there is
    # retried at the next look instead of costing the whole day.
    floor = priority_floor()
    repos = listed_repos()
    try:
        _stamp_daily()
    except OSError as failure:
        log(f"could not note the daily worktree look: {failure}")
        return
    for repo in repos:
        try:
            _daily_project(repo, acting, log, floor)
        except Exception as failure:
            log(f"could not judge {project_name(repo)}'s worktrees: {failure}")


def _read_said():
    """The reasons this tidying already said once, as {key: line}, kept between looks in
    `watchdog/tidying-said.json`. A file that cannot be read counts as nothing said yet, so
    the why is said again once rather than never."""
    try:
        with open(SAID_STAMP, encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(held, dict):
        return {}
    return {str(key): value for key, value in held.items() if isinstance(value, str)}


def _write_said(held):
    """Notes the reasons said once at this look, for the next look to read."""
    os.makedirs(os.path.dirname(SAID_STAMP), exist_ok=True)
    with open(SAID_STAMP, "w", encoding="utf8") as handle:
        handle.write(json.dumps(held, sort_keys=True) + "\n")


def _read_openings():
    """When this tidying last typed a start for each Manager it opened, as {label: epoch},
    kept between looks in `watchdog/tidying-openings.json`. A file that cannot be read
    counts as nothing opened yet, so a start may be typed again rather than never."""
    try:
        with open(OPENED_STAMP, encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(held, dict):
        return {}
    return {
        str(key): value
        for key, value in held.items()
        if isinstance(value, (int, float)) and not isinstance(value, bool)
    }


def _write_openings(held):
    """Notes when each opened Manager's start was typed, for the next look to read."""
    os.makedirs(os.path.dirname(OPENED_STAMP), exist_ok=True)
    with open(OPENED_STAMP, "w", encoding="utf8") as handle:
        handle.write(json.dumps(held, sort_keys=True) + "\n")


def _read_sightings():
    """This tidying's sightings of died Managers' panes, as {label: entry} in the shape
    `managers.empty_look_counts` judges, kept between looks in `watchdog/tidying-seen.json`.
    A file that cannot be read counts as nothing seen, so the count of empty looks starts
    anew rather than standing at two on no evidence."""
    try:
        with open(SEEN_STAMP, encoding="utf8") as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    if not isinstance(held, dict):
        return {}
    return {
        str(key): value
        for key, value in held.items()
        if isinstance(value, dict) and isinstance(value.get("pid"), int) and not isinstance(value.get("pid"), bool) and isinstance(value.get("started_at"), str)
    }


def _write_sightings(held):
    """Notes this look's sightings of died Managers' panes, for the next look to read."""
    os.makedirs(os.path.dirname(SEEN_STAMP), exist_ok=True)
    with open(SEEN_STAMP, "w", encoding="utf8") as handle:
        handle.write(json.dumps(held, sort_keys=True) + "\n")


def _died_pane_safe(manager, pane_ids, boot, sightings, seen_at):
    """Whether a Manager that died may be opened here: its pane
    is gone, so nothing stands there for herdr to start it in, or its pane has now been seen
    at an empty shell prompt at two looks in a row for this same death -- judged by
    `managers.empty_look_counts`, the one judgment the watchdog's own look asks before it
    restarts a Manager in its pane. A pane still standing is asked with
    `managers.at_a_shell_prompt`: a launcher or editor in front of its shell, as while herdr
    is starting the Manager there again after a restart, counts as not empty and starts the
    count anew. This look's sighting is left in `sightings` either way."""
    if not manager.pane or manager.pane not in pane_ids:
        sightings.pop(manager.label, None)
        return True
    if not managers.at_a_shell_prompt(manager.pane):
        sightings[manager.label] = {"pid": manager.pid, "started_at": manager.started_at, "empty": False, "empty_at": None, "boot": None}
        return False
    before = sightings.get(manager.label)
    safe = managers.empty_look_counts(before, managers.same_death(before, manager), boot, seen_at)
    sightings[manager.label] = {"pid": manager.pid, "started_at": manager.started_at, "empty": True, "empty_at": time.time(), "boot": boot}
    return safe


def _open_all(everyone, needed, unreadable, unlisted, awaiting, acting, log, say_once, panes, openings):
    """Opens, in one list sorted above first (`ABOVE_FIRST`), every Manager that is to be
    opened at this look, each waited for until it is ready, under the look's one budget: the
    Managers `who_is_needed` names that are not running -- one that closed with a goodbye
    anywhere it now stands, and one that died without a goodbye once `_died_pane_safe` says
    its pane is safe to leave, in a pane `bring_back` makes when its old pane is gone and in
    its old pane when that pane has stood empty at two looks in a row -- together with each
    Manager that closed at the tidying's asking and has a line still waiting while its pane
    still stands, and is not already back under another pane (where its new session reads the
    same Notice file). A Manager offered for both reasons stands once in the list, with the
    waiting line's wording, so it is started once and logged once, on record as acting. The
    GM is never opened here.

    Every died Manager's pane is sighted before the first opening, safety and sighting kept
    together, so a look that spends its budget on earlier Managers still counts this empty
    look for the ones it had not reached. Just before a start is typed into an old pane it is
    asked once more whether that pane still stands at an empty shell prompt -- if a program the
    person opened there while an earlier opening was waited for now stands in front of its
    shell, no start is typed there, and its sighting starts the count anew -- since what herdr
    answered before those waits may no longer hold. Hands back the waiting-line Managers'
    outcomes by (label, pane), for `_close_panes` to settle their panes by: "later" for one no
    opening was tried for, and `_open`'s outcome for one that was. Refusals are said through
    `say_once`, once."""
    by_label = _newest_by_label(everyone)
    running_labels = {manager.label for manager in everyone if manager.running}
    running_by_label = {manager.label: manager for manager in everyone if manager.running}
    # One Manager stands once in the list, however many of its labels `needed` carries:
    # who_is_needed holds both labels of an Epic's agent when a Run or an Ask names the
    # other one, and by_label answers to both, so keying by the label `needed` happened
    # to carry would take the one agent up twice -- typed twice when acting (the second
    # finds it running), and written twice on record -- and would keep it under
    # whichever of the two labels the set read first, so the openings and sightings
    # noted under that label between looks could be lost to the next look reading the
    # other first. Each Manager therefore stands under the label in its own record
    # (`manager.label`), so one agent has one key at every look. A Manager offered for
    # both reasons keeps the waiting line's entry, as below.
    holders = {}
    for label in needed - running_labels:
        manager = by_label.get(label)
        if manager is not None:
            holders[manager.label] = (manager, False)
    for manager in awaiting:
        if running_by_label.get(manager.label) is None and _waiting_notice(manager):
            holders[manager.label] = (manager, True)
    ordered = sorted(holders.items(), key=lambda held: (ABOVE_FIRST.get(held[1][0].role, len(ABOVE_FIRST)), held[0]))

    sightings = _read_sightings()
    loaded_sightings = dict(sightings)
    sighted = set()
    pane_ids = {str(pane.get("pane_id")) for pane in panes if isinstance(pane, dict) and pane.get("pane_id")}
    # The Mac's start is read once, only when a died Manager's pane must be judged empty.
    boot = managers.mac_started_at() if any(not manager.ended and manager.role != "gm" for _label, (manager, _again) in ordered) else None
    try:
        seen_at = os.stat(SEEN_STAMP).st_mtime
    except OSError:
        seen_at = None
    safe_panes = {}
    for label, (manager, _again) in ordered:
        if manager.ended or manager.role == "gm":
            continue
        sighted.add(label)
        safe_panes[label] = _died_pane_safe(manager, pane_ids, boot, sightings, seen_at)

    states = {}
    settled_opening = {(label, manager.pane): "later" for label, (manager, again) in ordered if again}
    for label, (manager, again) in ordered:
        if manager.role == "gm":
            continue
        own_pane = False
        if not manager.ended:
            if not safe_panes.get(label, False):
                continue
            # A pane still standing is the one it died in: the start is typed there, as the
            # watchdog's own repair types it, and the empty pane is left to no second pane.
            own_pane = bool(manager.pane) and manager.pane in pane_ids
        # A line still waiting is settled here whatever the project's questions said, as it
        # always was; a needed Manager whose project's questions could not be read is not.
        blocked = (manager.project in unreadable or manager.project in unlisted) and not again
        if openings.noted_recently(label, acting):
            continue
        if openings.spent():
            break
        if own_pane and acting and not blocked and not managers.at_a_shell_prompt(manager.pane):
            sightings[label] = {"pid": manager.pid, "started_at": manager.started_at, "empty": False, "empty_at": None, "boot": None}
            continue
        openings.begin()
        outcome = _open(manager, acting, log, again=again, say_once=say_once, states=states, blocked=blocked, own_pane=own_pane)
        openings.note(label, outcome)
        if again:
            settled_opening[(label, manager.pane)] = outcome
    kept_sightings = {label: sightings[label] for label in sorted(sighted) if label in sightings}
    if kept_sightings != loaded_sightings:
        try:
            _write_sightings(kept_sightings)
        except OSError as failure:
            log(f"could not note the panes seen empty: {failure}")
    return settled_opening


def _tidy_managers(acting, log):
    """Asks each Manager nobody needs to close itself, then opens each needed Manager that is
    not running and each closed Manager with a line still waiting, and only then closes the
    panes of those that already have closed at its asking -- judged from a pane list read
    after the openings, in `_close_panes`, because a pane opened while an opening was waited
    for must not lose its tab or space to a list read before it. `log` is the watchdog's one log
    line writer, so every line lands in the watchdog's log beside its own."""
    everyone = managers.every()
    by_label = _newest_by_label(everyone)
    preliminary = who_is_needed(everyone, [], {}, set())
    candidates = [manager for manager in everyone if manager.running and manager.label not in preliminary]
    awaiting = [manager for manager in everyone if manager.ended and manager.pane and managers.close_asked(manager)]
    # Each closed Manager's newest record -- one that closed with a goodbye, and one that
    # died without one: one that a going Run started or whose question is open may be about
    # to be opened, which only the Runs and questions reads below can say, so its project is
    # among those read. A Manager that died is opened here whatever the watchdog's setting
    # says, once its pane is safe (see the top of this module).
    closed = [
        manager
        for manager in by_label.values()
        if not manager.running and manager.role != "gm"
    ]
    if not candidates and not awaiting and not closed:
        return

    # One listing gets a minute, as the listing bin/run-slots rides on does, so a hung Archon
    # cannot hold the watchdog's next looks: an answer that never arrived is None, never no Runs.
    going = runs_module.going(timeout=60)
    if going is None:
        log("Archon could not be read, so no Manager was asked to close and none was opened")
        return

    # A project's questions are read only when a Manager of it may be asked to close or
    # opened, and a read that failed keeps every Manager of that project as it is. A project
    # on no list, and one whose listed folder is gone, are reads that never arrived -- never
    # no questions -- so both keep their Managers too, each under the reason that is true of
    # it. Every read runs under the Mac-wide Ask limits, fresh for each project. The one
    # export read supplies the root Bead too, whose state `state_among` -- the one step
    # `project_roadmap` uses -- names: a retired project's questions are left out, so they
    # keep nobody here and open nobody -- they stand only on the status page -- and no
    # second read is made to tell the project retired.
    repositories = {project_name(repo): repo for repo in listed_repos()}
    asks_by_project, unreadable, unlisted = {}, set(), set()
    for project in sorted({manager.project for manager in candidates} | {manager.project for manager in closed}):
        repo = repositories.get(project)
        if not project or repo is None:
            unlisted.add(project)
            continue
        if not os.path.isdir(repo):
            unreadable.add(project)
            continue
        limits = mac_wide_limits()
        beads = exported_beads(repo, limits=limits)
        if beads is not None and state_among(beads) == "retired":
            continue
        asks, failed = project_asks(repo, open_only=True, limits=limits, beads=beads)
        if failed:
            unreadable.add(project)
        else:
            asks_by_project[project] = asks
    # A line that still waits keeps its Manager, and the Managers above it: asking it to close
    # would have a later look open it again for that line. Only a Manager about to be asked
    # has its Notice file read here, as its project's questions are.
    waiting = {manager.label for manager in candidates if _waiting_notice(manager)}
    needed = who_is_needed(everyone, going, asks_by_project, set(), waiting)

    # herdr's panes are read only when a decision needs them: to keep a Manager in the tab on
    # screen from being asked to close (a closing candidate), to settle a closed Manager's
    # pane, or to tell a died Manager's pane from a gone one before opening it. With no
    # candidate, nothing awaiting its pane and no died Manager needed, who is needed stands
    # as read above -- the tab on screen can only add a running Manager the reads above have
    # not already kept, and there is none -- and no opening needs the list, so a herdr that does
    # not answer holds up no look that has nothing for it to do anyway.
    panes = []
    needs_panes = bool(candidates or awaiting) or any(
        not manager.ended for manager in by_label.values() if manager.label in needed and not manager.running
    )
    if needs_panes:
        panes = managers.herdr_list("panes", "pane", "list")
        if panes is None:
            log("herdr could not be read, so no Manager was asked to close and none was opened")
            return
        needed = who_is_needed(everyone, going, asks_by_project, _on_screen_panes(panes), waiting)

    said = _read_said()
    loaded_said = dict(said)
    active_said = set()

    def say_once(key, line):
        """Says one why at this look only if the looks before it have not said it still: a
        project left alone, or a Manager not opened, keeps its reason until the look that
        no longer meets it, when the key below drops away and the why may be said anew."""
        active_said.add(key)
        if said.get(key) != line:
            log(line)
            said[key] = line

    for project in sorted(unreadable):
        say_once(f"questions:{project}", f"could not read {project}'s questions, so its Managers were left alone")
    for project in sorted(unlisted):
        say_once(f"unlisted:{project}", f"{project or 'a project'} is not on this Mac's project list, so its Managers were left alone")

    for manager in sorted(candidates, key=lambda each: each.label):
        if manager.label in needed or manager.project in unreadable or manager.project in unlisted:
            continue
        if acting:
            if managers.ask_to_close(manager):
                log(f"asked {manager.label} to close")
        else:
            log(f"would have: asked {manager.label} to close")

    # One openings state for the whole look, begun here: the openings of needed Managers and
    # of Managers with a line still waiting stand in one list under its ninety seconds and
    # ten-minute note, so no Manager is started twice in one look for two reasons.
    openings = _Openings(_read_openings())
    settled_opening = _open_all(everyone, needed, unreadable, unlisted, awaiting, acting, log, say_once, panes, openings)
    _close_panes(everyone, acting, log, settled_opening)
    openings.write(log)

    kept_said = {key: said[key] for key in sorted(active_said) if key in said}
    if kept_said != loaded_said:
        try:
            _write_said(kept_said)
        except OSError as failure:
            log(f"could not note what the tidying already said: {failure}")


def run(acting, log):
    """One tidying look: the Managers part, then the daily worktrees part. A failure in
    either is one line in the watchdog's log and stops neither the other part nor the
    watchdog's own look, which has already run."""
    try:
        _tidy_managers(acting, log)
    except Exception as failure:
        log(f"tidying failed: {failure}")
    try:
        _daily_worktrees(acting, log)
    except Exception as failure:
        log(f"tidying failed: {failure}")
