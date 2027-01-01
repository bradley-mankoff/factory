"""The Managers on this Mac: which run, for which project and Epic, how each one is, and how one starts.

The answer comes from the Factory's own record (factory_core/record.py), which a Manager's
launcher and the Manager itself write. Nothing here reads a pane's label, its screen or its
processes to work out who runs there, because each of those once named the person's own pi as
a Manager: a pane keeps its label after its Manager ends, and the person then opens his own pi
in it. herdr is asked only what herdr alone knows: which space and tab a pane is in, and
whether it is focused.

A Manager restarts itself, from inside pi, when it is idle, its text box is empty, no prompt is
open and nobody has typed in its pane for a few minutes (project-manager/factory-manager.ts). It does so
when what it runs on has changed, which it sees from the stamp install writes, and when asked
to here. So no program types into a Manager's pane, and nothing the person is writing is lost.
A Manager nobody needs closes itself the same way, when asked to in `close/<pid>` and quiet for
fifteen minutes instead of five: it quits as when a person quits it, so its record holds its
goodbye and nothing reports it as died.

    factory managers [--json]              who runs, in which state, on which model
    factory restart <label>|--all [<why>]  ask Managers to restart themselves once they are quiet
"""
import datetime
import fcntl
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass, replace
from typing import NamedTuple, Optional

from factory_core import record
from factory_core.epics import bead_record
from factory_core.place import BIN, FACTORY_ROOT, LASTING_FOLDER, verb_usage
from factory_core.projects import below_priority_floor, listed_repos, main_checkout, priority_floor, project_name, project_roadmap, same_repo
from factory_core.reads import _deadline_seconds_from_env, find_herdr, run_bounded, run_command

NOTICES = os.path.join(FACTORY_ROOT, "notices")
# The role and label prefix install's switch to the new Epic agent name puts the retired
# agent's records under (fac-as77.189.9, `retire_retired_epic_agent` below): no program
# looks for either, so after the switch every em row is the renamed agent's own and its
# conversation is never opened again. The rows keep their process, pane and session file.
RETIRED_EPIC_ROLE = "retired-em"
RETIRED_EPIC_LABEL = "retired-"
RESTART_REQUESTS = os.path.join(FACTORY_ROOT, "restart")
CLOSE_REQUESTS = os.path.join(FACTORY_ROOT, "close")
START_LOCKS = os.path.join(FACTORY_ROOT, "start-locks")
# The launchers, by the paths that last, because a Manager outlives this version. A checkout starts its own.
START = os.path.join(LASTING_FOLDER, "project-manager", "start")
START_GM = os.path.join(LASTING_FOLDER, "project-manager", "gm")

# How long a caller waits for a Manager it started to take its pane's Notices: a warm start,
# and the first start on a Mac, when pi still has its packages to load.
SESSION_TIMEOUT = 60
FIRST_SESSION_TIMEOUT = 180


class ManagerNotStarted(Exception):
    """A Manager that could not be started, with the reason in words."""


class ManagerStartedNotReady(ManagerNotStarted):
    """herdr typed a Manager's start command into its pane, but the session did not take its
    Notices within the wait. Its message names the pane the Manager was started in, so a
    caller says to look there, never that the Manager did not start or is to be started by
    hand: a second start there would start another."""


@dataclass
class Manager:
    """One Manager process, as its launcher and the Manager itself recorded it.

    `role` is the Manager's own kind (gm, pm or em; eo in rows written before the rename,
    retired-em in the rows install set aside), from its launcher's row.
    `session_role`, with `login`, `model`, `thinking_level` and `last_answer_at`, is
    its conversation's session row: the role that session ran under — its Chain's
    role where it ran on a Chain, the Manager's own role where it ran on a model
    picked by hand. The two differ where a Manager's session ran on another
    role's Chain.
    """

    label: str
    role: str
    project: str
    folder: str
    epic: str
    branch: str
    pane: str
    pid: int
    state: str
    state_at: str
    started_at: str
    session_id: str
    session_file: str
    running: bool
    ended: bool
    login: str = ""
    model: str = ""
    thinking_level: str = ""
    last_answer_at: str = ""
    session_role: str = ""


def project_of_folder(folder):
    """The project a folder belongs to, for a Manager's folder and for a recorded session's alike:
    its main checkout's name while it stands, and from the shape of its path when it is gone."""
    main = main_checkout(folder) if os.path.isdir(folder) else None
    if main:
        return project_name(main)
    parts = folder.split(os.sep)
    # A Run's worktree that is gone: workspaces/<owner>/<repo>/worktrees/..., where Archon names
    # the workspace after the GitHub repo, which may not be the project's checkout name. The
    # workspace's `source` link to the main checkout still names the project; where that link
    # is gone, the workspace's own part stands as the name.
    if "workspaces" in parts:
        at = parts.index("workspaces")
        if len(parts) > at + 3 and parts[at + 3] == "worktrees":
            source = os.path.join(os.sep.join(parts[:at + 3]), "source")
            return project_name(main_checkout(source)) if os.path.exists(source) else parts[at + 2]
    # An Epic's worktree that is gone still names its project: epics/<project>/<epic id>.
    return parts[parts.index("epics") + 1] if "epics" in parts and len(parts) > parts.index("epics") + 1 else os.path.basename(folder)


def never_run(label, role, folder, epic=""):
    """A Manager this Mac has no record of, as far as it is known: no pane, process or conversation."""
    return Manager(
        label=label, role=role, project=project_of_folder(folder), folder=folder, epic=epic, branch="", pane="", pid=0,
        state="gone", state_at="", started_at="", session_id="", session_file="", running=False, ended=True,
    )


def _manager_rows(label=None):
    """Every record row for a Manager label, or for all Managers, oldest first, each with
    whether its process still runs."""
    statement = (
        "SELECT managers.*, sessions.login, sessions.model, sessions.thinking_level, sessions.last_answer_at, sessions.role AS session_role "
        "FROM managers LEFT JOIN sessions USING (session_id)"
    )
    values = ()
    if label:
        statement += " WHERE managers.label = ?"
        values = (label,)
    return record.with_running(record.read(statement + " ORDER BY managers.started_at", values))


def _manager_from(row, projects):
    """The Manager one record row is, its project read once per folder in `projects`."""
    folder = row["folder"]
    if folder not in projects:
        projects[folder] = "" if row["role"] == "gm" else project_of_folder(folder)
    return Manager(
        label=row["label"], role=row["role"], project=projects[folder], folder=folder, epic=row["epic"],
        branch=row["branch"], pane=row["herdr_pane"], pid=row["pid"], state=row["state"] if row["running"] else "gone",
        state_at=row["state_at"], started_at=row["started_at"], session_id=row["session_id"],
        session_file=row["session_file"], running=row["running"], ended=bool(row["ended_at"]),
        login=row["login"] or "", model=row["model"] or "", thinking_level=row["thinking_level"] or "",
        last_answer_at=row["last_answer_at"] or "", session_role=row["session_role"] or "",
    )


def every():
    """Each Manager's newest process on this Mac, running or not, one for each label and pane."""
    newest = {}
    for row in _manager_rows():
        newest[(row["label"], row["herdr_pane"])] = row
    projects = {}
    return [_manager_from(row, projects) for row in newest.values()]


def _epic_agent_labels(label):
    """The labels naming an Epic's one agent across its rename, the given label first: em-... and
    eo-... name the same agent before and after it, the second only in records and lines written
    before the rename. Any other label names only itself."""
    head, dash, rest = label.partition("-")
    if head in ("em", "eo") and dash and rest:
        other = "eo" if head == "em" else "em"
        return [label, f"{other}-{rest}"]
    return [label]


def _last_known(labels):
    """How a Manager was last known among `labels`: its newest record, a running one first, with
    the newest conversation file that still exists among all its records, or None when none
    of them has a record.

    A launcher writes its record before pi opens its conversation, so a Manager that ends in
    those seconds leaves a newest record naming no conversation while an older one still
    stands. Callers ask here and choose no record themselves, so em, bin/tell-pm and
    factory answer bring a Manager back on the same conversation, and command_to_bring_back
    asks here for the conversation, so the watchdog restarting a Manager in its own pane and
    bin/manager-resume open that same one. Every row of every label is read, pane or no pane
    -- `every` keeps one row per pane, and a Manager restarted in the pane it died in (the
    watchdog's way back) writes its empty record there, over the older record this needs.
    The returned Manager's session_file is that newest existing file, or "" when none of its
    records names one that still exists.

    Where the labels are an Epic agent's pair across the rename (em-... with eo-...) the
    newest existing file under either label chooses: the planning agent's eo records and the
    renamed agent's own em records stand together, and whichever record is newer wins (its
    own self-restart updates its row in place to an em row holding the current conversation).
    The retired agent's rows are no candidate: install set them aside under another label
    and role (`retire_retired_epic_agent`), so no row under these labels is ever theirs."""
    projects = {}
    known = []
    for label in dict.fromkeys(labels):
        if label:
            known.extend(_manager_from(row, projects) for row in _manager_rows(label))
    if not known:
        return None
    newest = max(known, key=lambda each: (each.running, each.started_at))
    with_files = [each for each in known if each.session_file and os.path.exists(each.session_file)]
    session = max(with_files, key=lambda each: (each.running, each.started_at)).session_file if with_files else ""
    return newest if session == newest.session_file else replace(newest, session_file=session)


def last_known(label):
    """How a Manager was last known: its newest record and chosen conversation (see
    `_last_known`), or None when it has no record. An Epic agent's label asks across the rename,
    so em-... and eo-... bring the one agent back on the newest conversation under either."""
    return _last_known(_epic_agent_labels(label)) if label else None


def running():
    """Every Manager running on this Mac now."""
    return [manager for manager in every() if manager.running]


def find(label, not_pane="", not_pid=0):
    """The running Manager with this label, or None. The pane and process named never count, so a
    Manager started again in its own pane, or restarting itself, does not find itself."""
    found = [
        manager for manager in running()
        if manager.label == label and (not not_pane or manager.pane != not_pane) and manager.pid != not_pid
    ]
    return max(found, key=lambda each: each.started_at) if found else None


def died():
    """The Managers whose process went without a goodbye and that nothing has brought back.

    The two labels of an Epic's agent across the rename are judged as one (`epic_labels`):
    every way back writes its record under em-..., so a goodbye there settles a death
    recorded under eo-..., and a process running under either label settles both. Judged
    label by label, the eo- row would stay died for good -- settled by nothing -- and an
    agent the person quit under its new name would be brought back again minutes later."""
    everyone = every()

    def pair_key(manager):
        """The one key an Epic agent's two labels share: its em-... label, exactly named."""
        if manager.role in ("em", "eo") and manager.epic:
            own, other = epic_labels(manager)
            named = [each for each in (own, other) if each.startswith("em-")]
            return named[0] if named else own
        return manager.label

    up = {pair_key(manager) for manager in everyone if manager.running}
    gone = {}
    for manager in everyone:
        key = pair_key(manager)
        if not manager.running and not manager.ended and key not in up:
            if key not in gone or gone[key].started_at < manager.started_at:
                gone[key] = manager
    # A later process that ended with a goodbye settles an earlier one that did not.
    for manager in everyone:
        key = pair_key(manager)
        if manager.ended and key in gone and manager.started_at > gone[key].started_at:
            del gone[key]
    return list(gone.values())


# How long ago a died Manager's pane may have been seen empty for that sighting to count as
# the first of the two empty looks that may start it again (see `empty_look_counts` below).
EMPTY_LOOK_COUNTS_FOR = 5 * 60


def same_death(dead_before, manager):
    """Whether an entry kept between looks is for the same process of this Manager that died --
    the same death, not a new one after the Manager came back and died again."""
    return dead_before is not None and dead_before.get("pid") == manager.pid and dead_before.get("started_at") == manager.started_at


def mac_started_at():
    """When this Mac last started, as epoch seconds, or None when sysctl does not answer it --
    an answer that never arrived is missing, never a moment, so no earlier empty look counts
    on it and this look stands as a first look."""
    try:
        done = run_bounded(["sysctl", "-n", "kern.boottime"], default_timeout=5)
    except OSError:
        return None
    if done is None or done.returncode != 0:
        return None
    found = re.search(r"sec\s*=\s*(\d+)", done.stdout or "")
    return int(found.group(1)) if found else None


def empty_look_counts(dead_before, same, boot_time, seen_file_at):
    """Whether the empty pane the last look saw counts as the first of the two looks that may
    start a Manager again: the same death, its pane seen empty at most five minutes ago and
    since this same start of the Mac, so one look after a restart or a long gap never starts
    it alone. How long ago is taken from the earlier of the two moments the last look left
    behind -- when it saw the pane empty and when it kept that sighting -- so the look
    cannot count as fresh on one moment while the other says it is old. A look with no Mac
    start to match counts nowhere. This is the one judgment of an empty pane seen twice:
    the watchdog's own look asks it before restarting a Manager in its pane, and the tidying
    asks it before opening a needed Manager that died, whatever the watchdog's setting says."""
    if not (same and dead_before is not None and dead_before.get("empty")):
        return False
    empty_at = dead_before.get("empty_at")
    boot = dead_before.get("boot")
    if not isinstance(empty_at, (int, float)) or isinstance(empty_at, bool):
        return False
    if boot_time is None or not isinstance(boot, (int, float)) or isinstance(boot, bool) or boot != boot_time:
        return False
    moment = empty_at if seen_file_at is None else min(empty_at, seen_file_at)
    return 0 <= time.time() - moment <= EMPTY_LOOK_COUNTS_FOR


# The labels bin/pm-pane has named, by what it was asked: a name follows from the folder, the Epic
# and the role alone, and a landing asks for one three times.
_labels = {}


def label_for(folder, epic="", role="em"):
    """The label of a project's Project Manager, or of an Epic's Epic Manager,
    from bin/pm-pane, the one place that knows the names; '' when it can print none.
    Role "eo" names the same agent's label before the rename, for bringing a record
    written under it over; no new record is written under it."""
    asked = (folder, epic, role)
    if not _labels.get(asked):
        try:
            named = subprocess.run([os.path.join(BIN, "pm-pane"), folder, *([epic, role] if epic else [])], capture_output=True, text=True)
        except OSError:
            return ""
        _labels[asked] = named.stdout.strip() if named.returncode == 0 else ""
    return _labels[asked]


def role_of(label):
    """The role a label names, `gm`, `pm`, `em` or `eo`, or None, by the same names.
    `eo` is an Epic agent's label before the rename, kept so that label is still told
    from an Epic id or a wrong name."""
    head = label.split("-", 1)[0]
    return head if head in ("pm", "em", "eo") and "-" in label else "gm" if head == "gm" else None


def checkout_for_label(repos, label):
    """The listed checkout whose Project Manager has this label, or None."""
    return next((repo for repo in repos if label and label_for(repo) == label), None)


def folder_it_stands_for(folder):
    """The folder a given folder stands for as a project's folder: itself when it is on this
    Mac's list of projects, and its main checkout otherwise. A listed linked checkout
    therefore stands for itself, under its own Project Manager's label, while any other
    linked worktree, such as an Epic's, stands for its main checkout, whose Project Manager
    is the project's own."""
    if any(same_repo(folder, each) for each in listed_repos()):
        return os.path.realpath(os.path.expanduser(folder))
    return main_checkout(folder)


def folder_for_label(label, folder):
    """The folder a Manager with this label is opened in, from the folder a caller stands in
    or was given: the first of the folder it stands for and its main checkout whose Project
    Manager carries this label, and the folder it stands for when neither does."""
    standing = folder_it_stands_for(folder)
    for candidate in dict.fromkeys([standing, main_checkout(folder)]):
        if label and label_for(candidate) == label:
            return candidate
    return standing


def epic_manager_of(repo, epic):
    """The Epic Manager of an Epic as it was last known, running or stopped, or None when this
    Mac has no record of one: a rejected gate goes to the Manager also when it is closed and
    its Epic is open, and only an Epic that never had a Manager goes elsewhere. The one rule
    bin/tell-pm and the watchdog's tidying ask, so an open Epic's line goes to its Manager when
    it has one and to its Project Manager when it never had one, in both places alike. Both of
    the agent's labels across the rename are asked, each named exactly by bin/pm-pane from the
    folder and Epic, and the conversation is the newest under either (`_last_known`); a
    record install set aside is under neither label, so an Epic whose only former agent
    is the retired one answers None here, as one that never had an agent."""
    labels = [label_for(repo, epic, "em"), label_for(repo, epic, "eo")]
    return _last_known(labels) if any(labels) else None


def epic_labels(manager):
    """An Epic agent Manager's own label and its counterpart across the rename, each named
    exactly where its folder names them exactly -- `label_for` from its folder's main
    checkout and Epic reproduces its own label, so the counterpart it names can be trusted
    in the hashed form a swapped prefix cannot -- and by the swapped prefix otherwise,
    where the folder names no such checkout (a folder since moved, say)."""
    head, dash, rest = manager.label.partition("-")
    swapped = ("eo" if head == "em" else "em") + "-" + rest if head in ("em", "eo") and dash and rest else ""
    if manager.epic and manager.role in ("em", "eo"):
        main = main_checkout(manager.folder)
        if label_for(main, manager.epic, manager.role) == manager.label:
            named = label_for(main, manager.epic, "eo" if manager.role == "em" else "em")
            if named:
                return manager.label, named
    return manager.label, swapped


def _as_current_epic_agent(manager):
    """This Manager as the Epic's agent now runs: an em or (in a record from before the rename)
    eo Manager for an Epic, under the em label and role its next start writes. Any other Manager
    is itself."""
    if manager.role not in ("em", "eo"):
        return manager
    own, other = epic_labels(manager)
    canonical = own if own.startswith("em-") else other
    if not canonical:
        return manager
    return manager if (canonical, "em") == (own, manager.role) else replace(manager, label=canonical, role="em")


def _counterpart_label(manager):
    """The other label of an Epic agent's pair (`epic_labels`), or "" for any other Manager."""
    if manager.role not in ("em", "eo") or not manager.epic:
        return ""
    return epic_labels(manager)[1]


def _known_for(manager):
    """The record a way back for `manager` opens its conversation from: for an Epic's agent,
    `epic_manager_of` for its Epic, which asks both labels across the rename exactly and keeps the
    newest conversation under either; for any other Manager, `last_known` for its label."""
    if manager.role in ("em", "eo", RETIRED_EPIC_ROLE) and manager.epic:
        # epic_manager_of names both labels exactly from the folder's main checkout; where that
        # folder names no checkout whose labels match this Manager's records (a folder
        # since moved), its own label across the rename is asked instead. Either way the
        # pair rules in `_last_known` choose, and a record install set aside answers
        # through its own label here, which `command_to_bring_back` treats specially: a
        # way back from its pane opens the planning conversation where one stands, and
        # no conversation where it is the only record.
        return epic_manager_of(main_checkout(manager.folder), manager.epic) or last_known(manager.label)
    return last_known(manager.label)


def _end_process(pid, pid_started):
    """Ends the process a record names, where that process still runs: the number and the
    start moment in the row must both still match `ps`, so a number the system has since
    given another process is never ended. It is asked to end (SIGTERM), given a moment to
    do so, and ended (SIGKILL) where it still stands as the same process after that."""
    if not pid_started or record.started_moments([pid]).get(pid) != pid_started:
        return
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        return
    for _ in range(20):
        time.sleep(0.1)
        if record.started_moments([pid]).get(pid) != pid_started:
            return
    if record.started_moments([pid]).get(pid) == pid_started:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass


def retire_retired_epic_agent():
    """Sets the retired Epic agent's records aside and ends each such agent still running:
    install's one step in the switch from eo to em (fac-as77.189.9), run only while the
    Chains file still holds eo and before the Profile, the Chains file or any start uses
    the new name (scripts/install.sh gates it so).

    Every em row standing then is the retired agent's -- the renamed agent has written
    none yet. The rows go first, under a label and role no program looks for
    (`RETIRED_EPIC_ROLE`, the retired label prefix), each marked ended where it had not
    ended, so no look of the watchdog brings one back and no way back opens its
    conversation. Then each agent still running is ended, by the process its row names
    (number and start together), and its pane is closed with `close_herdr`. The planning
    agent open under its eo label is left running: after this step every em row is the
    renamed agent's own, so no program keeps a moment of the rename or asks whether an
    em record is from before it. Session and cost records keep the names they have."""
    rows = record.with_running(record.read("SELECT * FROM managers ORDER BY started_at"))
    retired = [row for row in rows if row["role"] == "em"]
    for row in retired:
        label = RETIRED_EPIC_LABEL + row["label"]
        record.manager_aside(row["pid"], row["pid_started"], label, RETIRED_EPIC_ROLE)
        if not row["ended_at"]:
            record.manager_ended_at(row["pid"], row["pid_started"])
    for row in retired:
        if not row["running"]:
            continue
        _end_process(row["pid"], row["pid_started"])
        if row["herdr_pane"]:
            close_herdr("pane", row["herdr_pane"])


def preserve_epic_agent_chains(chains_file, pane_chains_dir):
    """Leaves each still-running eo agent its models in its pane's own Chains file, before an
    install takes the eo line out of the Mac-wide file -- and again after the seed that takes
    it out, so the pane's file also gains the roles the seed adds. That agent runs on chain/eo,
    and pi-chains re-reads the file named by PI_CHAINS_FILE at each request: with eo gone
    there, its next request would fail instead of going on working until it restarts. Each
    such pane's file gets the whole Mac-wide Chains as it stands, with any file it already
    holds winning role by role, except eo, which always keeps the pane's own eo line where
    it has one and the Mac-wide one otherwise; a pane with neither (the second pass finds
    the first's eo line in its file, so this is only a pane no pass has written) is left
    alone. A Mac-wide file that cannot be read as an object leaves every pane file alone."""
    try:
        with open(chains_file, encoding="utf8") as handle:
            mac_wide = json.load(handle)
    except (OSError, ValueError):
        return
    if not isinstance(mac_wide, dict):
        return
    for manager in running():
        if manager.role != "eo":
            continue
        path = os.path.join(pane_chains_dir, f"{manager.label}.json")
        held = {}
        try:
            with open(path, encoding="utf8") as handle:
                read = json.load(handle)
            if isinstance(read, dict):
                held = read
        except (OSError, ValueError):
            pass
        merged = {**mac_wide, **held}
        if isinstance(held.get("eo"), list) and held["eo"]:
            merged["eo"] = held["eo"]
        elif isinstance(mac_wide.get("eo"), list) and mac_wide["eo"]:
            merged["eo"] = mac_wide["eo"]
        else:
            continue
        try:
            os.makedirs(pane_chains_dir, exist_ok=True)
            with open(path, "w", encoding="utf8") as handle:
                json.dump(merged, handle, indent=2)
                handle.write("\n")
        except OSError:
            pass


# --- herdr: where a pane is -------------------------------------------------------------------


def herdr_list(key, *arguments):
    """The list one herdr read answers with, or None when herdr does not answer."""
    herdr = find_herdr()
    if not herdr:
        return None
    try:
        listed = subprocess.run([herdr, *arguments], capture_output=True, text=True, timeout=20)
        answer = json.loads(listed.stdout) if listed.returncode == 0 else {}
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    result = answer.get("result") if isinstance(answer, dict) else None
    found = result.get(key) if isinstance(result, dict) else None
    return found if isinstance(found, list) else None


def pane_place(pane_id):
    """A pane's space and tab, or ('', '') when herdr does not say."""
    for pane in herdr_list("panes", "pane", "list") or []:
        if isinstance(pane, dict) and pane.get("pane_id") == pane_id:
            return str(pane.get("workspace_id") or ""), str(pane.get("tab_id") or "")
    return "", ""


def at_a_shell_prompt(pane_id):
    """Whether the pane's own shell stands in front, so a command typed there starts.

    herdr names the pane's shell and the process group in front by number (shell_pid and
    foreground_process_group_id), and only when they are the same is nothing else in front: a
    shell script in front of the pane's shell, such as a Manager's launcher while it starts, is
    another group and does not count, though it is a shell all the same. False too when herdr
    does not say, so nothing is typed into a pane nobody could look into. The read is cut off
    at twenty seconds, as every herdr read here is: no answer within it is the same False."""
    try:
        done = run_bounded([find_herdr() or "herdr", "pane", "process-info", "--pane", pane_id], default_timeout=20)
    except OSError:
        return False
    if done is None or done.returncode != 0:
        return False
    try:
        info = json.loads(done.stdout)["result"]["process_info"]
        shell = info["shell_pid"]
        group = info["foreground_process_group_id"]
    except (ValueError, KeyError, TypeError):
        return False
    return bool(shell) and shell == group


# --- a Manager waiting for its own tool call --------------------------------------------------


def waits_for_a_tool_result(session_file):
    """Whether a conversation file ends with a tool call that has no result yet, so its Manager
    is waiting for its own command or sub-agent and is to be left alone however long that takes.

    The end of the file decides: an assistant message asking for tool calls, with no result after
    it for one of them, is waiting (with several calls in one message, one result missing is
    enough); tool results after such a message answer only the calls they name; anything else at
    the end -- a tool result that answers every call, a message of the person, an assistant
    message asking for nothing -- is not waiting. A conversation that cannot be read -- the file
    missing or unreadable, or a line at its end that is not JSON -- counts as waiting, so nobody
    ends a Manager on a reading nobody could make. The file is read backwards in growing
    windows, because the messages that decide stand at its end; reading goes further back only
    while the newest messages are tool results whose asking message has not been met yet."""
    try:
        handle = open(session_file, "rb")
    except OSError:
        return True
    with handle:
        size = os.fstat(handle.fileno()).st_size
        window = 65536
        while True:
            start = max(0, size - window)
            handle.seek(start)
            try:
                lines = handle.read().decode("utf8").split("\n")
            except UnicodeDecodeError:
                if start:
                    window *= 2
                    continue
                return True
            if start:
                lines = lines[1:]  # the first line in the window began before it, so it is partial
            waiting = _ends_waiting(lines)
            if waiting is not None:
                return waiting
            if not start:
                return False
            window *= 2


def _ends_waiting(lines):
    """What the newest messages in `lines` say about a Manager waiting for a tool result:
    True or False once they decide it, or None when older lines must be read first -- the newest
    messages are tool results whose asking message stands further back, or there is no message
    in these lines at all. Entries without a message are skipped; a line that is not JSON
    decides at once, because the conversation cannot be read and unreadable counts as waiting."""
    answered = None  # the tool call ids the newest tool results name, once one is met
    for line in reversed(lines):
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            return True
        if not isinstance(entry, dict) or not isinstance(entry.get("message"), dict):
            continue
        message = entry["message"]
        if message.get("role") == "toolResult":
            if answered is None:
                answered = set()
            if isinstance(message.get("toolCallId"), str):
                answered.add(message["toolCallId"])
            continue
        if message.get("role") != "assistant":
            # A message of the person (or any other) at the end is not waiting. Met while
            # following tool results backwards, it says nothing about their calls, so the
            # search goes on to older lines for the asking message.
            if answered is None:
                return False
            continue
        content = message.get("content")
        calls = [each.get("id") for each in content or [] if isinstance(each, dict) and each.get("type") == "toolCall"] if isinstance(content, list) else []
        if answered is None:
            return bool(calls)
        return any(each not in answered for each in calls)
    return None


# --- starting, bringing back, restarting ------------------------------------------------------


def command_to_bring_back(manager, first_message=""):
    """The command that starts this Manager again on its own conversation, Epic and branch.

    The conversation is `_known_for`'s for this Manager -- for an Epic's agent,
    the newest conversation under either label across the rename; for any other, its label's
    newest existing file -- so every way back (the watchdog in the pane it died
    in, bin/manager-resume and bring_back)
    opens the same one, though the pane, folder, Epic and branch stay those of the Manager
    given. A Manager with no record at all keeps the conversation it was given, if its file
    stands. With `first_message`, the command also starts it on that message, after the
    --session where a conversation file stands, or on the message alone where none does."""
    known = _known_for(manager)
    if known is not None and known.role != RETIRED_EPIC_ROLE:
        session_file = known.session_file
    elif manager.role in ("em", "eo", RETIRED_EPIC_ROLE) and manager.epic:
        # No record of the planning or renamed agent stands (only, at most, a record
        # install set aside): its conversation is never opened again, so none is named.
        session_file = ""
    else:
        session_file = manager.session_file
    opening = ""
    if session_file and os.path.exists(session_file):
        opening += f" --session {shlex.quote(session_file)}"
    if first_message:
        opening += f" {shlex.quote(first_message)}"
    if manager.role == "gm":
        return f"{shlex.quote(START_GM)}{opening}"
    if manager.role == "pm":
        return f"{shlex.quote(START)}{opening}"
    return f"FACTORY_EM_EPIC={shlex.quote(manager.epic)} FACTORY_PM_BRANCH={shlex.quote(manager.branch)} {shlex.quote(START)}{opening}"


def refusal_inside_a_run(name):
    """The sentence that refuses to open a space in the person's own herdr from inside a Run, or
    None. A space herdr opens takes herdr's environment, not the caller's, so the guard in the
    launcher would never see the Run."""
    guard, error = run_command([os.path.join(BIN, "herdr-default-guard"), name], os.getcwd())
    return None if error is None else error


def why_it_waits(manager, allow_in_run=False, woken=False):
    """Why this Manager is not to be opened for a Notice, as words that follow its label, or "".

    The one rule bin/tell-pm and bin/report-pm ask, so a Manager one of them would open is
    opened by the other: the GM, whose start belongs to other work; a Manager whose folder is gone; a sender inside
    a Run, where agents open nothing in the person's herdr, unless `allow_in_run` says the
    sender is a fixed program at a Run's end (bin/finish, the demo-waits step), which may open
    one; and a Manager of a project that is paused, retired, or below this Mac's priority
    floor. A Project Manager that never ran is not refused here: `bring_back` opens it like any other,
    on a new conversation.

    `woken` says the caller has already chosen to open this Manager -- bin/tell-pm --woken, from
    bin/report-pm --woken (factory wake, and the watchdog's daily tidying naming an unfinished
    worktree) and from factory answer carrying the person's own words about that very project --
    so the GM, a paused or retired project and the priority floor do
    not hold it, as a project below the floor moves when the Human names it. What no choosing
    can open still waits: a folder that is gone, and a sender
    inside a Run."""
    if manager.role == "gm" and not woken:
        return "is the GM, whose start belongs to other work"
    if not os.path.isdir(manager.folder):
        return f"has a folder that is gone ({manager.folder})"
    if not allow_in_run and refusal_inside_a_run("tell-pm"):
        return "is not opened from inside a Run, because agents in a Run open nothing in the person's herdr"
    if woken:
        return ""
    entry = project_roadmap(main_checkout(manager.folder))
    if entry.get("state") in ("paused", "retired"):
        return f"is in a project that is {entry['state']}"
    floor = priority_floor()
    if below_priority_floor(entry, floor):
        return f"is in a project that is below the priority floor P{floor}"
    return ""


class Telling(NamedTuple):
    """What bin/tell-pm, or bin/report-pm through it, answered when a line was left for a Manager.

    `left` says the line is in that Manager's Notice file. Every answer that ends well left it
    there: told to a running Manager, started for a stopped one, kept write-only for a Manager
    with no record on this Mac (tell-pm --known prints nothing then), or left unread.
    `trouble` is tell-pm's whole sentence when the line is left unread, the failing program's
    own words when the line could not be left at all, and '' in every other ending-well case.
    `reason` is why the line is unread, in the words after that sentence's colon, or None.
    `said` is what the program printed, stripped: '' when it printed nothing, and where no
    answer came in time. `answered` is False only where no answer came in time: then `left`
    is False however far the program got before the limit cut it off, so whether the line
    stands is not known from its answer; a program that could not be started answered nothing
    either, but by not starting it left nothing, so `answered` stands there. A caller that
    relays the program's sentence (bin/report-pm, factory answer) reads it there, at this
    seam, rather than past it."""

    trouble: str
    reason: Optional[str]
    left: bool
    said: str = ""
    answered: bool = True


def telling(answer):
    """Reads a tell-pm or report-pm answer (a completed command) as a Telling: the one place
    that looks for the words saying a left line is not read yet, so a rewording there changes
    every reader at once. A Manager started but not ready in time is no trouble here, as it
    was not in the watchdog: its line is left and its Manager runs."""
    words = (answer.stdout or "").strip()
    if answer.returncode != 0:
        return Telling((answer.stderr or answer.stdout or "").strip(), None, False, words)
    marker = "nobody reads it yet: "
    if marker in words:
        return Telling(words, words.split(marker, 1)[1].removesuffix("."), True, words)
    return Telling("", None, True, words)


# How long a caller waits for bin/tell-pm or bin/report-pm to answer `leave_line` below. It
# stands beyond the longest way home through tell-pm: SESSION_TIMEOUT, the wait it allows
# itself for a Manager it opens as new (its FACTORY_TELL_PM_START_SECONDS default), plus the
# three herdr calls of a first start (workspace create, tab rename, pane run) and the two of
# its failure path (pane list, workspace close), each at its own 20-second limit — 160 seconds
# in all. The environment can shorten it for tests, as the other deadlines allow, through
# FACTORY_TELL_TIMEOUT_SECONDS.
TELL_TIMEOUT_SECONDS = 180


def leave_line(program, *arguments, cwd=None):
    """Runs bin/tell-pm or bin/report-pm (`program` by that name, with `arguments`) under the
    one time limit above, and hands back its Telling: the one way a shipped program leaves a
    line for its answer, so a hung herdr behind tell-pm cannot hold up its caller without end.

    No answer in time is trouble that says so, with the limit named, and never counts as told:
    `left` is False however far the program got before the limit cut it off, because its answer
    is what says the line stands where the Manager will read it. A program that cannot be
    started is trouble in its own words, likewise not left."""
    timeout = _deadline_seconds_from_env("FACTORY_TELL_TIMEOUT_SECONDS", TELL_TIMEOUT_SECONDS)
    try:
        done = run_bounded([os.path.join(BIN, program), *arguments], cwd=cwd, default_timeout=timeout, track=False)
    except OSError as failure:
        return Telling(str(failure), None, False, "")
    if done is None:
        return Telling(f"bin/{program} did not answer within {timeout:g} seconds", None, False, "", False)
    return telling(done)


def wait_until_ready(label, opened_at, timeout=SESSION_TIMEOUT):
    """Waits until a started Manager has taken its pane's Notices: its session makes the status
    file beside the Notice file at its start, so that file, written after the Manager was
    opened, is the sign."""
    status = os.path.join(NOTICES, f"{label}.status")
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if os.path.getmtime(status) > opened_at:
                return
        except OSError:
            pass
        time.sleep(0.2)
    raise ManagerNotStarted(f"its session did not take its Notices within {timeout:g} seconds")


def _close_unstarted_space(label, pane):
    """Closes the space made for a Manager that did not start, unless that Manager runs in it after all.
    True when it was closed.

    The record alone says whether it runs. project-manager/start writes there only just before it
    becomes pi, so a launcher still in its earlier steps is in the pane and not in the record: the
    wait before this is taken to be long enough for it to reach that line. When the record cannot be
    read, or herdr does not say which space the pane is in, nothing is closed.
    """
    try:
        manager = find(label)
    except Exception:
        return False
    space = pane_place(pane)[0]
    if not space or (manager is not None and manager.pane == pane):
        return False
    try:
        _run_herdr("workspace", "close", space)
    except ManagerNotStarted:
        return False
    return True


def open_in_new_space(folder, label, command=START, asked_as="factory", timeout=SESSION_TIMEOUT, tab_label="", space_label="", wait=True, allow_in_run=False):
    """Opens a Manager in a new herdr space that takes no focus, and returns its pane.

    With `wait` it returns once the Manager is ready. One that is not ready within `timeout` and
    does not run has its space closed again, because each failed start would leave one more empty
    space behind, and raises ManagerNotStarted; one that runs, or whose space could not be closed,
    raises ManagerStartedNotReady, naming the pane. Without `wait`, it returns as soon as
    the start command is typed, for a caller whose line is already safe in the Notice file.
    `allow_in_run` says the caller is a fixed program at a Run's end, not an agent in a Run,
    so bin/herdr-default-guard does not refuse it. A tab_label names the new space's tab,
    which herdr otherwise numbers instead of naming; naming it is best effort, because what
    its tab is called must never stop this Manager starting under it. A space_label names
    the new space itself, as every Manager of a project shares one space named after the
    project whoever opens it first; without it the space takes its folder's name, which is
    right only for a folder that is no project's, the GM's included."""
    if not allow_in_run:
        refusal = refusal_inside_a_run(asked_as)
        if refusal:
            raise ManagerNotStarted(refusal)
    opened_at = time.time()
    created = _run_herdr("workspace", "create", "--cwd", folder, "--label", space_label or os.path.basename(folder), "--no-focus")
    try:
        result = json.loads(created)["result"]
        pane = result["root_pane"]["pane_id"]
        tab = str((result.get("tab") or {}).get("tab_id") or "")
    except (ValueError, KeyError, TypeError, AttributeError):
        raise ManagerNotStarted(f"herdr made a space but named no pane for {label}")
    if tab_label and tab:
        try:
            _run_herdr("tab", "rename", tab, tab_label)
        except ManagerNotStarted:
            pass
    try:
        return _start_in(pane, label, command, opened_at, timeout, wait)
    except ManagerNotStarted as failure:
        if not _close_unstarted_space(label, pane):
            raise
        _clear_start_note(label)
        raise ManagerNotStarted(f"{failure.__cause__ or failure}, so the space made for it was closed again")


def _start_in(pane, label, command, opened_at, timeout, wait=True):
    """Types a Manager's start command into the pane made for it, and returns the pane.

    With `wait` it waits until the Manager is ready, raising ManagerStartedNotReady naming
    the pane when it is not; without it, typing the command is the whole start. The start
    is noted before it is typed, and the note goes once the Manager is ready or herdr
    refuses, so a Manager that was ready and ended again can be opened at once."""
    _note_start(label)
    try:
        _run_herdr("pane", "run", pane, command)
    except ManagerNotStarted:
        _clear_start_note(label)
        raise
    if not wait:
        return pane
    try:
        wait_until_ready(label, opened_at, timeout)
    except ManagerNotStarted as failure:
        raise ManagerStartedNotReady(f"{label} was started in pane {pane}, but {failure}; look at that pane") from failure
    _clear_start_note(label)
    return pane


def short_name_of(bead):
    """The short name an Epic's tab shows, on one line, or '' when it has none."""
    return " ".join(str((bead.get("metadata") or {}).get("short_name") or "").split())


def _tab_label(manager):
    """What an Epic's tab is named: its short name, else its id. A Project Manager's tab is its
    project's, which its own start renames to PM once it runs. bd gets twenty seconds to name
    the Epic; a bd that does not answer within them names the tab by its id, as an unreadable
    Bead does, rather than holding the opening that asked."""
    if manager.epic:
        bead = bead_record(main_checkout(manager.folder), manager.epic, timeout=20)
        return (short_name_of(bead) if bead else "") or manager.epic
    return manager.project or os.path.basename(manager.folder)


def _run_herdr(*arguments):
    """One herdr call that changes something, cut off at a limit, handing back what herdr
    printed. It is not a read, so a signal that ends this command's reads leaves it alone."""
    try:
        done = run_bounded([find_herdr() or "herdr", *arguments], default_timeout=20, track=False)
    except OSError as failure:
        raise ManagerNotStarted(str(failure))
    if done is None:
        raise ManagerNotStarted("herdr did not answer within 20 seconds")
    if done.returncode != 0:
        raise ManagerNotStarted((done.stderr or done.stdout).strip() or f"exit status {done.returncode}")
    return done.stdout


def close_herdr(kind, target):
    """Closes one pane, tab or space through herdr, handing back '' when it closed and herdr's
    words when it did not, so a caller closing several things logs the trouble in its own words
    beside the thing it tried to close."""
    try:
        _run_herdr(kind, "close", target)
    except ManagerNotStarted as failure:
        return str(failure)
    return ""


def made_pane(what, *arguments):
    """One herdr call that makes a pane, and the pane it names."""
    try:
        created = _run_herdr(*arguments)
    except ManagerNotStarted as failure:
        raise ManagerNotStarted(f"herdr could not {what}: {failure}")
    try:
        result = json.loads(created)["result"]
        return str((result.get("pane") or result.get("root_pane"))["pane_id"])
    except (ValueError, KeyError, TypeError):
        raise ManagerNotStarted(f"herdr could not {what}: it named no pane")


def _start_note(label):
    """Names the file noting a typed start for this Manager, beside its start lock."""
    return os.path.join(START_LOCKS, f"{label}.starting")


def _start_noted(label):
    """Whether a fresh note says a start for this Manager was typed and may not be recorded yet.

    A Manager's record is written near the end of its launcher, after the start command is
    typed, so without this note a second caller in that window would open the same Manager
    again in another pane. The note is spent once a record for this Manager started later
    than the note: that start has reported itself, so if it has ended again the Manager may
    be opened at once, and the spent note goes. A note older than SESSION_TIMEOUT is spent
    too, for a start that never recorded itself."""
    try:
        noted_at = os.path.getmtime(_start_note(label))
    except OSError:
        return False
    if time.time() - noted_at >= SESSION_TIMEOUT:
        return False
    if any(_recorded_after(each.started_at, noted_at) for each in every() if each.label == label):
        _clear_start_note(label)
        return False
    return True


def _recorded_after(moment, epoch):
    """Whether a record's start moment, as worded in the record, falls after the given time."""
    try:
        started = datetime.datetime.fromisoformat(moment.replace("Z", "+00:00"))
    except (AttributeError, ValueError):
        return False
    if started.tzinfo is None:
        started = started.replace(tzinfo=datetime.timezone.utc)
    return started.timestamp() > epoch


def _note_start(label):
    """Notes that this Manager's start command is being typed.

    Makes the start-locks folder first: a first start opened without _locked_start (factory new's
    open_in_new_space) is the one that leaves the first note here, on a Mac that has none yet."""
    try:
        os.makedirs(START_LOCKS, exist_ok=True)
        with open(_start_note(label), "w", encoding="utf8") as handle:
            handle.write(f"{time.time()}\n")
    except OSError:
        pass


def _clear_start_note(label):
    try:
        os.unlink(_start_note(label))
    except OSError:
        pass


def bring_back(manager, asked_as="factory", timeout=SESSION_TIMEOUT, wait=True, allow_in_run=False, first_message=""):
    """Opens a stopped Manager again on its last conversation, Epic and branch
    (`command_to_bring_back`), and returns words saying what became of the opening:
    `started <label>`, or `<label> already runs` when one is on record running, or
    `<label> is being started` when a fresh note says its start was typed moments ago and
    its record may not be written yet.

    `first_message` also starts the Manager on that message, after its --session where a
    conversation file stands, under the same lock, note, place and wait as any other opening.
    What stops it raises ManagerNotStarted with the reason in words -- the guard's one
    sentence where bin/herdr-default-guard refuses it inside a Run -- and ManagerStartedNotReady,
    naming the pane, when the Manager was started but is not ready within `timeout`.

    Without `wait` it returns as soon as the start command is typed, its words naming the
    pane (`started <label> in pane <pane>`), for a caller whose line is already safe in the
    Notice file and need not wait for the Manager to be ready. `allow_in_run` says the
    caller is a fixed program at a Run's end, not an agent in a Run, so the guard does not
    refuse it.

    A lock named for the Manager is held from the look whether it runs until the
    started Manager is ready, or, without `wait`, until its start command is typed, so a
    second caller waits its turn and then finds it running or its start noted. Every start
    is noted in a file named for the Manager as it is typed (`_start_in`), with `wait` or
    without. The note covers the time until the Manager's record appears, so two lines at
    the same moment open one Manager, not two. It goes once the Manager is ready, once a
    record of this Manager started later than the note, or once it is older than
    SESSION_TIMEOUT.

    The new pane opens in a tab in the herdr space where another Manager of the project runs,
    named with the Epic's short name. A new space is made, through open_in_new_space, only
    when no Manager of the project runs, and its tab is named the same way. Every herdr call
    that makes a pane carries --no-focus, so opening a Manager never takes the person's
    focus.
    """
    manager = _as_current_epic_agent(manager)
    with _locked_start(manager.label):
        return _bring_back_locked(manager, asked_as, timeout, wait, allow_in_run, first_message)


@contextmanager
def _locked_start(label):
    """The per-Manager start lock every typed start takes, in a file named for the Manager."""
    os.makedirs(START_LOCKS, exist_ok=True)
    with open(os.path.join(START_LOCKS, f"{label}.lock"), "a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def restart_in_own_pane(manager, wait=False, timeout=SESSION_TIMEOUT):
    """Types a dead Manager's start into the pane it died in, on its own conversation.

    The watchdog's way back (bin/watchdog), and the tidying's for a needed Manager that died
    whose old pane stands at an empty shell prompt, so no new pane is made. It takes the same
    per-Manager lock and leaves the same start note as `bring_back` (`_start_in`), so a line
    left for this Manager at once after finds the start under way instead of opening it again
    in another pane and taking the person's focus. A Manager already on record running, or
    whose start is already noted, is left alone: the pane the start was typed into is handed
    back, or "" when nothing was typed. With `wait` it waits until the Manager is ready within
    `timeout`, raising ManagerStartedNotReady naming the pane when it is not, for a caller that
    must know the Manager is up before it goes on; the watchdog's own repair does not wait.
    What herdr refuses raises ManagerNotStarted with herdr's reason."""
    manager = _as_current_epic_agent(manager)
    counterpart = _counterpart_label(manager)
    with _locked_start(manager.label):
        if find(manager.label) or (counterpart and find(counterpart)) or _start_noted(manager.label) or (counterpart and _start_noted(counterpart)):
            return ""
        command = f"cd {shlex.quote(manager.folder)} && {command_to_bring_back(manager)}"
        return _start_in(manager.pane, manager.label, command, time.time(), timeout, wait)


def _bring_back_locked(manager, asked_as, timeout, wait, allow_in_run, first_message=""):
    counterpart = _counterpart_label(manager)
    if find(manager.label) or (counterpart and find(counterpart)):
        # An Epic agent still running under its pre-rename label is the same agent: no second
        # pane is opened for it under the new one.
        _clear_start_note(manager.label)
        return f"{manager.label} already runs"
    if _start_noted(manager.label) or (counterpart and _start_noted(counterpart)):
        return f"{manager.label} is being started"
    if not allow_in_run:
        refusal = refusal_inside_a_run(asked_as)
        if refusal:
            raise ManagerNotStarted(refusal)
    command = command_to_bring_back(manager, first_message)
    running_now = running()
    others = [each for each in running_now if each.project == manager.project and each.label != manager.label]
    if not others:
        pane = open_in_new_space(manager.folder, manager.label, command, asked_as, timeout, tab_label=_tab_label(manager), space_label=manager.project, wait=wait, allow_in_run=allow_in_run)
        return f"started {manager.label}" if wait else f"started {manager.label} in pane {pane}"
    # The Project Manager's space first, then the others': a running Manager herdr
    # cannot place (one started in a plain terminal, say) has no space to open in,
    # but another of the project's Managers may well have one.
    space = ""
    for each in [one for one in others if one.role == "pm"] + [one for one in others if one.role != "pm"]:
        space, _tab = pane_place(each.pane)
        if space:
            break
    if not space:
        raise ManagerNotStarted(f"herdr did not say which space any running Manager of {manager.project} is in, so {manager.label} was not opened in it")
    opened_at = time.time()
    pane = made_pane(
        "open a tab", "tab", "create", "--workspace", space, "--cwd", manager.folder,
        "--label", _tab_label(manager), "--no-focus",
    )
    _start_in(pane, manager.label, command, opened_at, timeout, wait)
    return f"started {manager.label}" if wait else f"started {manager.label} in pane {pane}"


def ask_to_restart(manager, why):
    """Leaves a request the Manager itself acts on once it is quiet; see the top of this module."""
    os.makedirs(RESTART_REQUESTS, exist_ok=True)
    with open(os.path.join(RESTART_REQUESTS, str(manager.pid)), "w", encoding="utf8") as handle:
        handle.write(why.strip() + "\n")


def ask_to_close(manager):
    """Leaves a request for this Manager process in `close/<pid>` that it acts on itself once it is quiet
    for fifteen minutes, and drops when older than two minutes (project-manager/factory-manager.ts),
    handing back True when a new request stood nothing there before, False when one already stood for
    this process, so the one caller, the watchdog's tidying, asks and says so once. The file is left
    standing when the Manager acts on it, so the tidying can tell at a later look that this Manager --
    the process it named -- closed at its asking and its pane may go after it; `drop_close_request`
    takes it away."""
    os.makedirs(CLOSE_REQUESTS, exist_ok=True)
    path = os.path.join(CLOSE_REQUESTS, str(manager.pid))
    if os.path.exists(path):
        # Already asked and not yet acted on: stand the request anew from this look, so the
        # Manager drops it only once the tidying has stopped asking (it is needed again), not
        # while it is merely not quiet yet.
        try:
            os.utime(path, None)
        except OSError:
            pass
        return False
    with open(path, "w", encoding="utf8") as handle:
        handle.write(manager.label.strip() + "\n")
    return True


def close_asked(manager):
    """Whether a close request stands for this Manager process."""
    return os.path.exists(os.path.join(CLOSE_REQUESTS, str(manager.pid)))


def drop_close_request(manager):
    """Takes away this Manager process's close request, once its pane has gone or it has opened again."""
    try:
        os.unlink(os.path.join(CLOSE_REQUESTS, str(manager.pid)))
    except OSError:
        pass


def stamp():
    """Writes `managers-stamp` anew when any file a Manager loads at its start has changed: its
    instructions, extensions, skills, packages, settings, and the pi and node it runs on. Install
    calls this last, and so does an extensions refresh. The helpers in bin/ are left out, because a
    Manager calls those fresh each time. True when the stamp moved."""
    import hashlib  # here, because loading it slows every other command

    digest = hashlib.sha256()

    def add(name, content):
        digest.update(name.encode() + b"\0" + content + b"\0")

    def add_file(path):
        try:
            with open(path, "rb") as handle:
                add(os.path.relpath(path, FACTORY_ROOT), handle.read())
        except OSError:
            pass

    for folder in ("project-manager", "skills", "pm-agent/extensions", "pm-agent/agents", "pm-agent/skills", "pm-agent/prompts"):
        for where, folders, files in os.walk(os.path.join(FACTORY_ROOT, folder), followlinks=True):
            folders[:] = sorted(each for each in folders if each not in (".git", "node_modules", "__pycache__"))
            for name in sorted(files):
                add_file(os.path.join(where, name))
    for name in (
        "GLOSSARY.md", "commands/pi", "pm-agent/settings.json", "pm-agent/npm/package-lock.json",
        "pi/node_modules/@earendil-works/pi-coding-agent/package.json",
    ):
        add_file(os.path.join(FACTORY_ROOT, name))
    packages = os.path.join(FACTORY_ROOT, "pm-agent", "git")
    for where, folders, _files in os.walk(packages):
        if ".git" in folders:
            head = subprocess.run(["git", "-C", where, "rev-parse", "HEAD"], capture_output=True, text=True)
            add(os.path.relpath(where, packages), head.stdout.encode())
            folders[:] = []
    path = os.path.join(FACTORY_ROOT, "managers-stamp")
    try:
        with open(path, encoding="utf8") as handle:
            before = handle.read().strip()
    except OSError:
        before = ""
    if before == digest.hexdigest():
        return False
    with open(path, "w", encoding="utf8") as handle:
        handle.write(digest.hexdigest() + "\n")
    return True


def restart(argv):
    """`factory restart <label>|--all [<why>]`."""
    if not argv or argv[0].startswith("-") and argv[0] != "--all":
        sys.exit(verb_usage('restart'))
    why = " ".join(argv[1:]) or "a restart was asked for"
    up = running()
    asked = up if argv[0] == "--all" else [manager for manager in up if manager.label == argv[0]]
    if not asked:
        sys.exit(f"factory: no Manager labelled {argv[0]} runs on this Mac" if argv[0] != "--all" else "factory: no Manager runs on this Mac")
    for manager in asked:
        ask_to_restart(manager, why)
        print(f"{manager.label} will restart itself on its own conversation once it is quiet")


def managers(argv):
    """`factory managers [--json]`; install calls it with --stamp, last (see stamp above)."""
    if argv == ["--stamp"]:
        stamp()
        return
    if argv not in ([], ["--json"]):
        sys.exit(verb_usage('managers'))
    up = sorted(running(), key=lambda each: (each.project, each.epic, each.role))
    if argv:
        print(json.dumps([asdict(manager) for manager in up], indent=2))
        return
    for manager in up:
        on = f"{manager.login}/{manager.model} {manager.thinking_level}".strip(" /") or "no answer yet"
        print(f"{manager.label}  {manager.state}  {on}")
    if not up:
        print("no Manager runs on this Mac")
