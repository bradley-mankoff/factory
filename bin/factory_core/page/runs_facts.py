"""The Runs going on this Mac, for the two screens that show them: the lines on the main page, and the
Runs page, where each stands under the Epic that holds its Bead and that Epic's project, whichever pane
started it. name_of is the one place that names a Run, and a build waiting to start, for both.
"""
import copy
import threading
from typing import NamedTuple
from urllib.parse import parse_qs

from factory_core import epics, record, runs
from factory_core.page.chains_screen import factory_roles
from factory_core.page.reading import archon_timeout_seconds, beads_by_id, beads_of_projects, name_order
from factory_core.projects import is_root_bead

# What a Runs page's address can keep, by project and by Epic id. The information icons on the main
# page open it with these names.
FILTERS = ("project", "epic")


class Name(NamedTuple):
    """What a person reads of a Run: what it builds, the Epic that holds it, and its ids apart from both."""

    title: str
    epic_id: str
    epic: str
    note: str


def _epic_holding(bead, by_id):
    """The nearest Epic up from a Bead, itself included, or None. A project's root Bead is no such Epic."""
    seen = set()
    while bead and bead["id"] not in seen:
        if bead.get("issue_type") == "epic":
            return None if is_root_bead(bead) else bead
        seen.add(bead["id"])
        bead = by_id.get(bead.get("parent"))
    return None


def _epic_named(bead_id, by_id):
    """The id of the Epic that holds a Bead and the name a person knows it by, both "" where none does."""
    epic = _epic_holding(by_id.get(bead_id), by_id)
    if epic is None:
        return "", ""
    held = epics.as_data(epic)
    return held["id"], held["short_name"] or held["title"] or held["id"]


def name_of(bead_id, workflow, asked, by_id):
    """The Name of the work on a Bead of the Beads given: the Bead's title, or its id where they do not hold it.

    Work on an Epic itself goes by its Workflow in plain words, because the Epic's own name stands above
    it, and work on no Bead by the first line of what was asked.
    """
    bead, plain = by_id.get(bead_id), workflow.removeprefix("factory-").replace("-", " ")
    plain = plain[:1].upper() + plain[1:]
    if bead and bead.get("issue_type") == "epic":
        title = plain or bead.get("title") or bead_id
    elif bead_id:
        title = (bead or {}).get("title") or bead_id
    else:
        title = asked.partition("\n")[0].strip() or plain or "Run"
    note = " · ".join(part for part in (bead_id, workflow) if part and part != title)
    return Name(title, *_epic_named(bead_id, by_id), note)


def _steps_known(going):
    """What the record holds of each Run's AI steps, from each step's first moment: {run: {step: row}}.

    A row is kept under the name a Run's steps carry. The work step keeps one session through
    all rounds, so its row's start is the first round's; the spec review has a new session
    each round, and ordered by their start, the latest stands.
    """
    found = {}
    for row in record.read(
        f"SELECT run, node, role, login, model, thinking_level, started_at FROM sessions WHERE kind = 'run-step' AND run IN ({', '.join('?' * len(going))}) ORDER BY started_at",
        [run.id for run in going],
    ) if going else []:
        found.setdefault(row["run"], {})[runs.step_name(row["node"])] = row
    return found


def current_step_logins(going):
    """The login each going Run's current step runs on, from the record, one per Run that has one.

    A step that is over contributes nothing: only the row of the step the Run
    is on now is read, so a login a finished step ran on is not in use. Where
    Archon cannot say which Runs are going (`going` None) there are none to
    read, and the caller says the Runs' providers are not known.
    """
    if not going:
        return []
    known = _steps_known(going)
    logins = []
    for run in going:
        login = (known.get(run.id, {}).get(run.step, {}) or {}).get("login")
        if login:
            logins.append(login)
    return logins


def _on(step, with_login=True):
    """What a step or a Manager runs on as the person asked to read it: login/model/thinking level, or
    model/thinking level alone where `with_login` is false, as the main page shows it. "" where the
    record names nothing yet."""
    parts = (step.get("login"), step.get("model"), step.get("thinking_level")) if with_login else (step.get("model"), step.get("thinking_level"))
    return "/".join(part for part in parts if part)


def _known_role(role, roles):
    """The role a recorded session names, where it stands checked or unchecked, else None.

    `roles` is the Factory's roles as `factory_roles` reads them now, or None where
    that list could not be read. None and "" — a session that recorded no role —
    give None, as does a recorded role the answered list does not hold, such as one
    a retired Chain still names in a session row: the screen shows the model
    without a link for those. Where the list itself never arrived (`roles` None)
    the recorded role stands as recorded, unchecked: an answer that never arrived
    is missing, never read as none (docs/conventions/running-other-tools.md
    rule 2), and the Chains page opens safely folded at a name it does not hold,
    so one failed read cannot take every link on both pages away with it."""
    if not isinstance(role, str) or not role:
        return None
    return role if roles is None or role in roles else None


def _by_project_and_id(beads):
    """Each project's Beads by id, by the project's name, from its Beads as they were read."""
    return {project: beads_by_id(rows) for project, rows in beads.items()}


def _facts(going, by_project, with_login=True):
    """Each Run going, with what both screens show of it: each step's `on` beside its `role`,
    and the Run's own `on` and `role` from the step it is on now, each role the one its
    session recorded where the Factory has it or where the list of its roles could not
    be read — then it stands unchecked — else None (`_known_role`)."""
    known = _steps_known(going)
    roles = factory_roles() if going else None
    found = []
    for run in going:
        steps = known.get(run.id, {})
        done = run.steps.index(run.step) if run.step in run.steps else 0
        shown = []
        for place, name in enumerate(run.steps):
            step = steps.get(name, {})
            entry = {"name": name, "on": _on(step, with_login), "role": _known_role(step.get("role"), roles), "state": "now" if name == run.step else "done" if place < done else "next"}
            if name == run.step:
                # Archon's start first: the record's may be an earlier round's.
                entry["since"] = run.step_started_at or step.get("started_at") or run.started_at
            shown.append(entry)
        found.append({
            **name_of(run.bead, run.workflow, run.asked, by_project.get(run.project, {}))._asdict(),
            "id": run.id, "project": run.project, "paused": run.status == "paused", "since": run.started_at,
            "step": runs.step_label(run), "on": _on(steps.get(run.step, {}), with_login), "role": _known_role(steps.get(run.step, {}).get("role"), roles), "steps": shown,
        })
    return found


# The Run lines last read for each project, by project name: while Archon cannot say which Runs are
# going, the lines last shown keep their project's place on the page (its counts say the Runs are
# not known), as an unfinished gates read keeps the gates last shown (fac-as77.24.16).
_LAST_RUN_LINES = {}


_LAST_RUN_LINES_LOCK = threading.Lock()


def run_lines_by_project(going, beads):
    """The main page's Run lines, by project, named from each project's `beads`,
    beside whether `going` was read at all: (lines, known). While Archon cannot say which Runs are
    going (`going` None) the lines last shown stand and known is False, so no count is made from
    them. A line shows what the Run builds and what its step runs on only — its
    step, its model and thinking level, no login — and no Bead id and no Workflow name, which the Runs page keeps.
    The step, the `on` words and the step session's `role` stand as separate fields, as a step
    entry and a Manager's facts carry them, so the screen can link the `on` words alone to
    that role on the Chains page and leave the step's name plain text. Whether a paused Run
    waits for the person is not known here: `group_into_epics` says it from the questions."""
    global _LAST_RUN_LINES
    if going is None:
        with _LAST_RUN_LINES_LOCK:
            return copy.deepcopy(_LAST_RUN_LINES), False
    lines = {}
    for run in _facts(going, _by_project_and_id(beads), with_login=False):
        lines.setdefault(run["project"], []).append({
            "id": run["id"], "epic_id": run["epic_id"], "title": run["title"],
            "paused": run["paused"], "step": run["step"], "on": run["on"], "role": run["role"],
        })
    with _LAST_RUN_LINES_LOCK:
        _LAST_RUN_LINES = copy.deepcopy(lines)
    return lines, True


def _keeps(kept, project, epic_id):
    """Whether a page opened with the filter `kept` shows what belongs to this project and Epic."""
    return all({"project": project, "epic": epic_id}[name] == value for name, value in kept.items())


def _starts_waiting(starts, kept, by_project):
    """The builds that wait for their turn, in order, each with its place among all of them."""
    found = []
    for place, start in enumerate(starts, start=1):
        # Until Archon has said what a resumed Run is, or where it cannot, only what the queue calls the start names it.
        name = name_of(start["bead"], start["workflow"], start["asked"] or start["what"], by_project.get(start["project"], {}))
        if _keeps(kept, start["project"], name.epic_id):
            found.append({"place": place, "project": start["project"], "epic": name.epic, "title": name.title, "note": name.note})
    return found


def _run_shown(run, asked):
    """One Run as the page gets it. It `asks` while an open question waits for it, and `asked` holds those Runs."""
    state = "building" if not run["paused"] else "asks" if run["id"] in asked else "paused"
    return {"state": state, **{name: run[name] for name in ("id", "title", "note", "since", "step", "on", "role", "steps")}}


def _project_shown(project, going, asked):
    """One project's Runs: those of no Epic, and each Epic by name with its own."""
    held = {run["epic_id"]: run["epic"] for run in going if run["epic_id"]}
    return {
        "name": project or "Unknown project", "runs": [_run_shown(run, asked) for run in going if not run["epic_id"]],
        "epics": [
            {"id": epic_id, "name": held[epic_id], "runs": [_run_shown(run, asked) for run in going if run["epic_id"] == epic_id]}
            for epic_id in sorted(held, key=lambda each: (name_order(held[each]), each))
        ],
    }


def runs_page(query, questions):
    """The Runs page's facts: each project's Runs, the builds that wait for their turn and why none of them may
    start now, and the filter the page's address names, in the words a person reads, or None. Where Archon
    cannot say what is going, `projects` is None and `message` says so. `questions` gives the Runs an open
    question on the main page waits for."""
    named = parse_qs(query or "")
    kept = {name: named[name][0] for name in FILTERS if named.get(name)}
    going, starts = runs.going(timeout=archon_timeout_seconds()), runs.waiting()
    projects_named = {run.project for run in going or []} | {start["project"] for start in starts} | {kept.get("project", "")}
    by_project = _by_project_and_id(beads_of_projects(projects_named))
    shown = dict(kept)
    if "epic" in kept:
        _id, epic = _epic_named(kept["epic"], by_project.get(kept.get("project"), {}))
        shown["epic"] = epic or kept["epic"]
    if going is None:
        return {"projects": None, "message": "Archon could not be read, so which Runs are going is not known right now.", "filter": shown or None}
    facts = [run for run in _facts(going, by_project) if _keeps(kept, run["project"], run["epic_id"])]
    asked = questions() if any(run["paused"] for run in facts) else set()
    waiting = _starts_waiting(starts, kept, by_project)
    return {
        "projects": [
            _project_shown(project, [run for run in facts if run["project"] == project], asked)
            for project in sorted({run["project"] for run in facts}, key=name_order)
        ],
        "starts": waiting, "held_back": runs.held_back() if waiting else "", "message": None, "filter": shown or None,
    }
