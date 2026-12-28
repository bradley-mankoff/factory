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

    factory managers [--json]              who runs, in which state, on which model
    factory restart <label>|--all [<why>]  ask Managers to restart themselves once they are quiet
"""
import json
import os
import shlex
import subprocess
import sys
import time
from dataclasses import asdict, dataclass

from factory_core import record
from factory_core.place import BIN, FACTORY_ROOT, LASTING_FOLDER
from factory_core.projects import main_checkout, project_name
from factory_core.reads import find_herdr, run_command

NOTICES = os.path.join(FACTORY_ROOT, "notices")
RESTART_REQUESTS = os.path.join(FACTORY_ROOT, "restart")
# The launchers, by the paths that last, because a Manager outlives this version. A checkout starts its own.
START = os.path.join(LASTING_FOLDER, "project-manager", "start")
START_GM = os.path.join(LASTING_FOLDER, "project-manager", "gm")

# How long a caller waits for a Manager it started to take its pane's Notices: a warm start,
# and the first start on a Mac, when pi still has its packages to load.
SESSION_TIMEOUT = 60
FIRST_SESSION_TIMEOUT = 180


class ManagerNotStarted(Exception):
    """A Manager that could not be started, with the reason in words."""


class ManagerStartRefused(ManagerNotStarted):
    """bin/herdr-default-guard refused to open a space in the person's own herdr from inside a
    Run. Its message is the guard's one sentence, which a caller exits with."""


@dataclass
class Manager:
    """One Manager process, as its launcher and the Manager itself recorded it."""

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


def project_of_folder(folder):
    """The project a Manager's folder belongs to: its main checkout's name."""
    main = main_checkout(folder) if os.path.isdir(folder) else None
    if main:
        return project_name(main)
    # An Epic's worktree that is gone still names its project: epics/<project>/<epic id>.
    parts = folder.split(os.sep)
    return parts[parts.index("epics") + 1] if "epics" in parts and len(parts) > parts.index("epics") + 1 else os.path.basename(folder)


def every():
    """Each Manager's newest process on this Mac, running or not, one for each label and pane."""
    rows = record.with_running(record.read(
        "SELECT managers.*, sessions.login, sessions.model, sessions.thinking_level, sessions.last_answer_at "
        "FROM managers LEFT JOIN sessions USING (session_id) ORDER BY managers.started_at"
    ))
    newest = {}
    for row in rows:
        newest[(row["label"], row["herdr_pane"])] = row
    projects = {}
    found = []
    for row in newest.values():
        folder = row["folder"]
        if folder not in projects:
            projects[folder] = "" if row["role"] == "gm" else project_of_folder(folder)
        found.append(Manager(
            label=row["label"], role=row["role"], project=projects[folder], folder=folder, epic=row["epic"],
            branch=row["branch"], pane=row["herdr_pane"], pid=row["pid"], state=row["state"] if row["running"] else "gone",
            state_at=row["state_at"], started_at=row["started_at"], session_id=row["session_id"],
            session_file=row["session_file"], running=row["running"], ended=bool(row["ended_at"]),
            login=row["login"] or "", model=row["model"] or "", thinking_level=row["thinking_level"] or "",
            last_answer_at=row["last_answer_at"] or "",
        ))
    return found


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
    """The Managers whose process went without a goodbye and that nothing has brought back."""
    everyone = every()
    up = {manager.label for manager in everyone if manager.running}
    gone = {}
    for manager in everyone:
        if not manager.running and not manager.ended and manager.label not in up:
            if manager.label not in gone or gone[manager.label].started_at < manager.started_at:
                gone[manager.label] = manager
    # A later process that ended with a goodbye settles an earlier one that did not.
    for manager in everyone:
        if manager.ended and manager.label in gone and manager.started_at > gone[manager.label].started_at:
            del gone[manager.label]
    return list(gone.values())


# The labels bin/pm-pane has named, by what it was asked: a name follows from the folder, the Epic
# and the role alone, and a landing asks for one three times.
_labels = {}


def label_for(folder, epic="", role="em"):
    """The label of a project's Project Manager, or of an Epic's Epic Manager or Epic Owner,
    from bin/pm-pane, the one place that knows the names; '' when it can print none."""
    asked = (folder, epic, role)
    if not _labels.get(asked):
        try:
            named = subprocess.run([os.path.join(BIN, "pm-pane"), folder, *([epic, role] if epic else [])], capture_output=True, text=True)
        except OSError:
            return ""
        _labels[asked] = named.stdout.strip() if named.returncode == 0 else ""
    return _labels[asked]


def role_of(label):
    """The role a label names, `gm`, `pm`, `em` or `eo`, or None, by the same names."""
    head = label.split("-", 1)[0]
    return head if head in ("pm", "em", "eo") and "-" in label else "gm" if head == "gm" else None


def checkout_for_label(repos, label):
    """The listed checkout whose Project Manager has this label, or None."""
    return next((repo for repo in repos if label and label_for(repo) == label), None)


def owner_of(repo, epic):
    """The running Epic Owner of an Epic, or None."""
    return next((each for each in running() if each.role == "eo" and each.epic == epic and each.project == project_name(repo)), None)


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


SHELLS = {"sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh"}


def at_a_shell_prompt(pane_id):
    """Whether only a shell stands in a pane's foreground, so a command typed there starts.
    False too when herdr does not say, so nothing is typed into a pane nobody could look into."""
    answer, error = run_command([find_herdr() or "herdr", "pane", "process-info", "--pane", pane_id], os.getcwd())
    if error is not None:
        return False
    try:
        processes = json.loads(answer)["result"]["process_info"]["foreground_processes"]
        return bool(processes) and all(os.path.basename(each["argv0"]).lstrip("-") in SHELLS for each in processes)
    except (ValueError, KeyError, TypeError):
        return False


# --- starting, bringing back, restarting ------------------------------------------------------


def command_to_bring_back(manager):
    """The command that starts this Manager again on its own conversation, Epic and branch."""
    session = f" --session {shlex.quote(manager.session_file)}" if manager.session_file and os.path.exists(manager.session_file) else ""
    if manager.role == "gm":
        return f"{shlex.quote(START_GM)}{session}"
    if manager.role == "pm":
        return f"{shlex.quote(START)}{session}"
    variable = "FACTORY_EM_EPIC" if manager.role == "em" else "FACTORY_EO_EPIC"
    return f"{variable}={shlex.quote(manager.epic)} FACTORY_PM_BRANCH={shlex.quote(manager.branch)} {shlex.quote(START)}{session}"


def refusal_inside_a_run(name):
    """The sentence that refuses to open a space in the person's own herdr from inside a Run, or
    None. A space herdr opens takes herdr's environment, not the caller's, so the guard in the
    launcher would never see the Run."""
    guard, error = run_command([os.path.join(BIN, "herdr-default-guard"), name], os.getcwd())
    return None if error is None else error


def wait_until_ready(label, opened_at, timeout=SESSION_TIMEOUT):
    """Waits until a started Manager has taken its pane's Notices. It records those already in the
    file as acted on, so a Notice left sooner would be lost; the status file beside the Notice
    file, written after the start, is the sign."""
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

    The record alone says whether it runs. project-manager/start writes there only just before it
    becomes pi, so a launcher still in its earlier steps is in the pane and not in the record: the
    wait before this is taken to be long enough for it to reach that line. When the record cannot be
    read, or herdr does not say which space the pane is in, nothing is closed.
    """
    try:
        manager = find(label)
    except Exception:
        return
    space = pane_place(pane)[0]
    if space and (manager is None or manager.pane != pane):
        run_command([find_herdr() or "herdr", "workspace", "close", space], os.getcwd())


def open_in_new_space(folder, label, command=START, asked_as="factory", timeout=SESSION_TIMEOUT):
    """Opens a Manager in a new herdr space that takes no focus, and returns once it is ready.

    When the Manager does not start, the space is closed again, because a place is offered at the end
    of every idle turn and each failed start would leave one more empty space behind."""
    refusal = refusal_inside_a_run(asked_as)
    if refusal:
        raise ManagerStartRefused(refusal)
    opened_at = time.time()
    created, error = run_command(
        [find_herdr() or "herdr", "workspace", "create", "--cwd", folder, "--label", os.path.basename(folder), "--no-focus"], os.getcwd()
    )
    if error is not None:
        raise ManagerNotStarted(error)
    try:
        pane = json.loads(created)["result"]["root_pane"]["pane_id"]
    except (ValueError, KeyError, TypeError):
        raise ManagerNotStarted(f"herdr made a space but named no pane for {label}")
    try:
        _typed, error = run_command([find_herdr() or "herdr", "pane", "run", pane, command], os.getcwd())
        if error is not None:
            raise ManagerNotStarted(error)
        wait_until_ready(label, opened_at, timeout)
    except ManagerNotStarted:
        _close_unstarted_space(label, pane)
        raise


def ask_to_restart(manager, why):
    """Leaves a request the Manager itself acts on once it is quiet; see the top of this module."""
    os.makedirs(RESTART_REQUESTS, exist_ok=True)
    with open(os.path.join(RESTART_REQUESTS, str(manager.pid)), "w", encoding="utf8") as handle:
        handle.write(why.strip() + "\n")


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
        sys.exit("usage: factory restart <label>|--all [<why>]")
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
        sys.exit("usage: factory managers [--json]")
    up = sorted(running(), key=lambda each: (each.project, each.epic, each.role))
    if argv:
        print(json.dumps([asdict(manager) for manager in up], indent=2))
        return
    for manager in up:
        on = f"{manager.login}/{manager.model} {manager.thinking_level}".strip(" /") or "no answer yet"
        print(f"{manager.label}  {manager.state}  {on}")
    if not up:
        print("no Manager runs on this Mac")
