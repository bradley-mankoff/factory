"""The Runs going on this Mac, for the two screens that show them: the lines on the main page, and the
Runs page, which groups them by the project and the Manager that started them.
"""
from factory_core import managers, record, runs
from factory_core.page.reading import name_order
from urllib.parse import parse_qs

# What a Runs page's address can keep, by project and by the Manager's label. The information icons on
# the main page open it with these names.
FILTERS = ("project", "pane")


def _steps_known(going):
    """What the record holds of each Run's AI steps, from each step's first moment: {run: {step: row}}.

    A row is kept under the name a Run's steps carry. The work step keeps one session through
    all rounds, so its row's start is the first round's; the spec review has a new session
    each round, and ordered by their start, the latest stands.
    """
    found = {}
    for row in record.read(
        f"SELECT run, node, login, model, thinking_level, started_at FROM sessions WHERE kind = 'run-step' AND run IN ({', '.join('?' * len(going))}) ORDER BY started_at",
        [run.id for run in going],
    ) if going else []:
        found.setdefault(row["run"], {})[runs.step_name(row["node"])] = row
    return found


def _on(step):
    """What a step runs on as the person asked to read it, login/model/thinking level, "" where the
    record names nothing yet."""
    return "/".join(part for part in (step.get("login"), step.get("model"), step.get("thinking_level")) if part)


def runs_going():
    """Every Run going, the ones that wait on the person first, or None when Archon cannot say."""
    going = runs.going()
    if going is None:
        return None
    known, epics = _steps_known(going), {manager.label: manager.epic for manager in managers.every()}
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
                # Archon's start first: the record's may be an earlier round's.
                child["value"] = {"text": "now", "since": run.step_started_at or step.get("started_at") or run.started_at}
            elif place < done:
                child["value"] = {"text": "done"}
            children.append(child)
        found.append({
            "id": run.id, "project": run.project, "pane": run.pane, "waiting": run.status == "paused", "since": run.started_at,
            "title": " · ".join(part for part in (run.workflow, epics.get(run.pane), run.bead) if part) or "Run",
            "detail": " · ".join(part for part in (runs.step_label(run), _on(steps.get(run.step, {}))) if part),
            "steps": children,
        })
    return sorted(found, key=lambda run: not run["waiting"])


def run_lines_by_project():
    """The main page's Run lines, by the project that started each. None show while Archon cannot say."""
    lines = {}
    for run in runs_going() or []:
        lines.setdefault(run["project"], []).append({name: run[name] for name in ("id", "pane", "waiting", "title", "detail")})
    return lines


def filter_in(query):
    """The project and Manager an address keeps, or None when it names neither."""
    named = parse_qs(query or "")
    return {name: named[name][0] for name in FILTERS if named.get(name)} or None


def starts_waiting(kept):
    """The section naming the builds that wait for their turn, in order, and why none may start now
    where something holds them back; none when nothing waits."""
    projects = {manager.label: manager.project for manager in managers.every()}
    items = [
        {"id": f"waiting-{place}", "title": " · ".join(part for part in (start["workflow"], start["bead"]) if part) or start["what"], "detail": start["pane"]}
        for place, start in enumerate(runs.waiting(), start=1)
        if all({"pane": start["pane"], "project": projects.get(start["pane"])}[name] == value for name, value in (kept or {}).items())
    ]
    return [{"kind": "groups", "id": "waiting", "title": "Waiting to start", "subtitle": runs.held_back(), "items": items}] if items else []


def runs_page(kept, questions):
    """The Runs page as the one renderer draws it, or None when Archon cannot say. `kept` is its filter,
    and `questions` gives the Runs an open question on the main page waits for, each of which links to it."""
    going = runs_going()
    if going is None:
        return None
    going = [run for run in going if all(run[name] == value for name, value in (kept or {}).items())]
    asked = questions() if any(run["waiting"] for run in going) else set()
    groups = {}
    for run in going:
        item = {"id": run["id"], "title": run["title"], "value": {"text": "", "since": run["since"]}, "children": run["steps"]}
        if run["detail"]:
            item["detail"] = run["detail"]
        if run["waiting"] and run["id"] in asked:
            item["actions"] = [{"id": "open-ask", "label": "Answer its question on the main page", "kind": "link", "serverLink": True, "url": f"../#ask-{run['id']}"}]
        groups.setdefault((run["project"], run["pane"]), []).append(item)
    return {
        "title": "Runs", "generatedAt": record.now(), "label": {"text": f"▶ {len(going)}" if going else "Nothing is building"},
        "sections": [
            {"kind": "groups", "id": f"runs-{place}", "title": project or "Unknown project", "subtitle": pane, "items": groups[project, pane]}
            for place, (project, pane) in enumerate(sorted(groups, key=lambda group: (name_order(group[0]), name_order(group[1]))))
        ] + starts_waiting(kept),
    }
