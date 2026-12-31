"""The Epics screen's facts and its move: one project's open Epics between the bars P0 to P4,
read through `ordered_epics` and moved through `place_epic` in `factory_core/projects.py` — the
one order the Run queue and `factory place` also take, so the page, the queue and the command
cannot drift apart. A move names the Epic, the level it lands in, and the Epic directly above
it there (`after`), or the level's start (`first`): the places a dragged row lands. Nothing
here holds an order of its own.
"""
from urllib.parse import parse_qs

from factory_core.build_order import priority_level
from factory_core.page.reading import name_order, project_beads, repo_named
from factory_core.projects import PlaceRefused, listed_repos, ordered_epics, place_epic, project_name


def project_names():
    """Every project on this Mac's list, by name, from A to Z.

    The first folder listed under a name stands for it, as `repo_named` picks it, so a name
    stands once in the drop-down.
    """
    by_name = {}
    for repo in listed_repos():
        by_name.setdefault(project_name(repo), repo)
    return sorted(by_name, key=name_order)


def epics_page(query):
    """The Epics page's facts for the project its address names (`?project=<name>`), or none.

    Without a project the facts name only the drop-down's projects. With one, its Epics that
    are not closed, in the project's order (by level, then place in `epic_order`, then when
    made) — a deferred Epic among them as an ordinary row — each with its full title and its
    level. A project no folder on the list has, and a project's Beads that could not be read,
    are said in `message` beside no Epics, never read as a project with none.
    """
    named = parse_qs(query or "").get("project", [None])[0]
    facts = {"projects": project_names(), "project": None, "epics": None, "message": None}
    if not named:
        return facts
    repo = repo_named(named)
    if repo is None:
        return {**facts, "message": f"No project named {named} is on this Mac's project list."}
    beads = project_beads(repo)
    if beads is None:
        return {**facts, "project": named, "message": f"{named}'s Epics could not be read, so they are not shown."}
    epics = [
        {
            "id": bead["id"],
            "title": bead["title"] if isinstance(bead.get("title"), str) and bead["title"] else bead["id"],
            "level": priority_level(bead.get("priority")),
        }
        for bead in ordered_epics(beads)
    ]
    return {**facts, "project": named, "epics": epics}


def place_epic_move(payload):
    """Moves one Epic to where a dropped row landed, from the person alone.

    The payload names the project, the Epic, its new level (P0 to P4 as its number), and
    either the Epic directly above it there (`after`) or the level's start (`first` true).
    The move goes through `place_epic`, which reads Beads afresh under the order's lock and
    refuses — changing nothing — a closed Epic, the root Bead, a project with no root Bead,
    and a neighbour closed or no longer in the level. Returns (status, message): the place
    it landed in on a save, or why nothing changed.
    """
    if not isinstance(payload, dict):
        return 400, "The move must name a project, an Epic and where it goes, so nothing was changed."
    project, epic_id = payload.get("project"), payload.get("id")
    level, after, first = payload.get("level"), payload.get("after"), payload.get("first", False)
    if not isinstance(project, str) or not project or not isinstance(epic_id, str) or not epic_id:
        return 400, "The move must name a project, an Epic and where it goes, so nothing was changed."
    if not isinstance(level, int) or isinstance(level, bool) or not 0 <= level <= 4:
        return 400, "A level is P0 to P4, so nothing was changed."
    if after is not None and (not isinstance(after, str) or not after):
        return 400, "The move must name the Epic above it, or where it goes, so nothing was changed."
    if not isinstance(first, bool):
        return 400, "The move must say whether it goes at a level's start, so nothing was changed."
    if after is not None and first:
        return 400, "The move takes a place after an Epic or at a level's start, not both, so nothing was changed."
    repo = repo_named(project)
    if repo is None:
        return 404, f"No project named {project} is on this Mac's project list."
    try:
        _old, new = place_epic(repo, epic_id, level, after=after, first=first)
    except PlaceRefused as refused:
        # One line on the page, however bd worded the failure behind it.
        why = " ".join(str(refused).split()).rstrip(".")
        return 409, f"{why[:1].upper()}{why[1:]}."
    return 200, f"Moved to {new}."
