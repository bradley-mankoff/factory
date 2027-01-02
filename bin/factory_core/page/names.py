"""The names of Epics and of the pieces being built, in plain words, on each screen's facts.

Laid over the facts as they are answered, never into the stored build, so a version that became
ready since the last poll shows at the next one. plain.py says when a name is reworded. A
reworded name carries what was written as `original_name` or `original_title`, which the
screens open behind their Original button; any other name carries neither.
"""
from factory_core.page.reading import repo_named
from factory_core.plain import name_shown


def _named(row, field, bead, repo):
    """A copy of one row with its `field` as shown now, and what was written beside it where that differs."""
    written = row.get(field)
    # A screen with no name for a Bead shows its id, which is a code and no name to reword.
    shown = written if written == bead else name_shown(written, bead, repo)
    return {**row, field: shown, f"original_{field}": written} if shown != written else dict(row)


def _run(run, repo):
    """One Run's line. Its `bead` names the Bead whose title the line shows, "" where the title is
    no Bead's; it is for this module alone and goes no further."""
    bead = run.get("bead")
    row = _named(run, "title", bead, repo) if bead else dict(run)
    row.pop("bead", None)
    return row


def _epic(epic, repo):
    """One Epic's section with its own name and its Runs' titles."""
    row = _named(epic, "name", epic["id"], repo)
    row["runs"] = [_run(run, repo) for run in epic.get("runs") or []]
    return row


def _project(project, name, repo_of):
    """One project's Runs and Epic sections, as the main and Runs pages both hold them."""
    repo = repo_of(name)
    return {
        **project,
        "runs": [_run(run, repo) for run in project.get("runs") or []],
        "epics": [_epic(epic, repo) for epic in project.get("epics") or []],
    }


def _start(start, repo_of):
    """One build waiting to start, with its title and its Epic's name."""
    repo = repo_of(start["project"])
    row = _run(start, repo)
    epic_id = row.pop("epic_id", "")
    return _named(row, "epic", epic_id, repo) if epic_id else row


def named_main(facts):
    """The main page's facts with their names as shown now."""
    return {**facts, "projects": [_project(project, project["project"], repo_named) for project in facts.get("projects") or []]}


def named_runs(facts):
    """The Runs page's facts with their names as shown now."""
    if facts.get("projects") is None:
        return facts
    return {
        **facts,
        "projects": [_project(project, project["name"], repo_named) for project in facts["projects"]],
        "starts": [_start(start, repo_named) for start in facts.get("starts") or []],
    }


def named_epics(facts):
    """The Epics page's facts with their titles as shown now."""
    if not facts.get("epics"):
        return facts
    repo = repo_named(facts["project"])
    return {**facts, "epics": [_named(epic, "title", epic["id"], repo) for epic in facts["epics"]]}
