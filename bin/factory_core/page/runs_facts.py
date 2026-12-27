"""The Runs going on this Mac, for the two screens that show them: the lines on the main page, and the
Runs page, where each stands under the Epic that holds its Bead and that Epic's project, whichever pane
started it. name_of is the one place that names a Run, and a build waiting to start, for both.
"""
from typing import NamedTuple
from urllib.parse import parse_qs

from factory_core import epics, record, runs
from factory_core.page.reading import beads_by_id, beads_of_projects, name_order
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
    """What the record holds of each Run's AI steps, from each step's first moment: {run: {step: row}}."""
    found = {}
    for row in record.read(
        f"SELECT run, node, login, model, thinking_level, started_at FROM sessions WHERE kind = 'run-step' AND run IN ({', '.join('?' * len(going))}) ORDER BY started_at",
        [run.id for run in going],
    ) if going else []:
        found.setdefault(row["run"], {})[row["node"]] = row
    return found


def _on(step):
    """What a step runs on as the person asked to read it, login/model/thinking level, "" where the
    record names nothing yet."""
    return "/".join(part for part in (step.get("login"), step.get("model"), step.get("thinking_level")) if part)


def _by_project_and_id(beads):
    """Each project's Beads by id, by the project's name, from its Beads as they were read."""
    return {project: beads_by_id(rows) for project, rows in beads.items()}


def _facts(going, by_project):
    """Each Run going as both screens show it, the ones that wait on the person first."""
    known = _steps_known(going)
    found = []
    for run in going:
        steps = known.get(run.id, {})
        done = run.steps.index(run.step) if run.step in run.steps else 0
        children = []
        for place, name in enumerate(run.steps):
            step = steps.get(name, {})
            child = {"id": name, "title": name}
            if _on(step):
                child["detail"] = f"· {_on(step)}"
            if name == run.step:
                child["value"] = {"text": "now", "since": step.get("started_at") or run.started_at}
            elif place < done:
                child["value"] = {"text": "done"}
            children.append(child)
        found.append({
            **name_of(run.bead, run.workflow, run.asked, by_project.get(run.project, {}))._asdict(),
            "id": run.id, "project": run.project, "waiting": run.status == "paused", "since": run.started_at,
            "detail": " · ".join(part for part in (run.step, _on(steps.get(run.step, {}))) if part),
            "steps": children,
        })
    return sorted(found, key=lambda run: not run["waiting"])


def run_lines_by_project(going, beads):
    """The main page's Run lines, by project, named from each project's `beads`. None show while Archon
    cannot say which Runs are `going`."""
    lines = {}
    for run in _facts(going or [], _by_project_and_id(beads)):
        lines.setdefault(run["project"], []).append({name: run[name] for name in ("id", "epic_id", "epic", "waiting", "title", "detail", "note")})
    return lines


def _keeps(kept, project, epic_id):
    """Whether a page opened with the filter `kept` shows what belongs to this project and Epic."""
    return all({"project": project, "epic": epic_id}[name] == value for name, value in kept.items())


def _starts_waiting(starts, kept, by_project):
    """The section naming the builds that wait for their turn, in order, and why none may start now
    where something holds them back; none when nothing waits."""
    items = []
    for place, start in enumerate(starts, start=1):
        # Until Archon has said what a resumed Run is, or where it cannot, only what the queue calls the start names it.
        name = name_of(start["bead"], start["workflow"], start["asked"] or start["what"], by_project.get(start["project"], {}))
        if _keeps(kept, start["project"], name.epic_id):
            items.append({
                "id": f"waiting-{place}", "title": name.title, "note": name.note,
                "subtitle": " · ".join(part for part in (start["project"], name.epic) if part),
            })
    return [{"kind": "groups", "id": "waiting", "title": "Waiting to start", "subtitle": runs.held_back(), "items": items}] if items else []


def _run_item(run, asked):
    """One Run as the page's renderer draws it. `asked` holds the Runs an open question waits for."""
    item = {"id": run["id"], "title": run["title"], "note": run["note"], "value": {"text": "", "since": run["since"]}, "children": run["steps"]}
    if run["detail"]:
        item["detail"] = run["detail"]
    if run["waiting"] and run["id"] in asked:
        item["actions"] = [{"id": "open-ask", "label": "Answer its question on the main page", "kind": "link", "serverLink": True, "url": f"../#ask-{run['id']}"}]
    return item


def _project_section(place, project, going, asked):
    """One project's Runs: those of no Epic first, then each Epic by name with its Runs inside it."""
    items = [_run_item(run, asked) for run in going if not run["epic_id"]]
    held = {run["epic_id"]: run["epic"] for run in going if run["epic_id"]}
    for epic_id in sorted(held, key=lambda each: (name_order(held[each]), each)):
        items.append({"id": f"epic-{epic_id}", "title": held[epic_id], "children": [_run_item(run, asked) for run in going if run["epic_id"] == epic_id]})
    return {"kind": "groups", "id": f"runs-{place}", "title": project or "Unknown project", "items": items}


def runs_page(query, questions):
    """The Runs page as the one renderer draws it, or None when Archon cannot say, and the filter its
    address names, in the words a person reads, or None. `questions` gives the Runs an open question on
    the main page waits for, each of which links to it."""
    named = parse_qs(query or "")
    kept = {name: named[name][0] for name in FILTERS if named.get(name)}
    going, starts = runs.going(), runs.waiting()
    projects_named = {run.project for run in going or []} | {start["project"] for start in starts} | {kept.get("project", "")}
    by_project = _by_project_and_id(beads_of_projects(projects_named))
    shown = dict(kept)
    if "epic" in kept:
        _id, epic = _epic_named(kept["epic"], by_project.get(kept.get("project"), {}))
        shown["epic"] = epic or kept["epic"]
    if going is None:
        return None, shown or None
    facts = [run for run in _facts(going, by_project) if _keeps(kept, run["project"], run["epic_id"])]
    asked = questions() if any(run["waiting"] for run in facts) else set()
    projects = sorted({run["project"] for run in facts}, key=name_order)
    return {
        "title": "Runs", "generatedAt": record.now(), "label": {"text": f"▶ {len(facts)}" if facts else "Nothing is building"},
        "sections": [
            _project_section(place, project, [run for run in facts if run["project"] == project], asked) for place, project in enumerate(projects)
        ] + _starts_waiting(starts, kept, by_project),
    }, shown or None
