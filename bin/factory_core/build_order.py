"""The build order: how waiting starts are ranked, and the words that say why each stands where it does.

Levels are compared one after another, and a tie goes to the next:

1. The project's level: its root Bead's priority, P2 when the root Bead names none. An Epic at P0
   counts as if its project were P0, for the builds of that Epic only.
2. The Epic's level: the priority of the nearest Epic above the piece. A piece at P0 counts as if
   its Epic were P0. That never changes the project's level.
3. The piece's own level.
4. Who asked first.

A piece directly under the root Bead, with no Epic of its own, counts as its own Epic, and at P0 it
does not raise its project. A level nobody has answered for counts as P2 until it is answered for.
The Run queue (`bin/run-slots`) and the waiting list behind `factory runs` both sort by this module,
so the two cannot drift apart. `project_level` answers for a whole project, so that waking can ask
the same rule about a project with a P0 Epic.

A queue entry written by this version carries its three levels as `project_priority`,
`epic_priority` and `piece_priority`, each with a `<level>_known` flag saying whether Beads has
answered for it, and `own_epic` when the piece counts as its own Epic. An entry written before this
version has none of the project fields: it carries a `bead_priority` and an `epic_priority` only.
Those starts go first, in the order they had, because their holders still run the old program, which
sorts by that old order; if each program thought the other's start was next, neither would ever
start. So this module puts every old entry ahead of every new one, and a new entry's `bead_priority`
stands at `OLD_PROGRAM_BEAD_PRIORITY`, one past the worst level a person can set, so the old program
sorts a new entry behind every start it still holds. The old program reads no other new field. The
words for such an entry say it goes ahead because it was queued before the update and name only the
Epic and piece levels the old program sorted by: it never asks for a project level, so no answer
about one is waited for.
"""
from typing import NamedTuple

# The level Beads has not answered for counts as, and a root Bead naming no priority counts as.
DEFAULT_PRIORITY = 2

# P5 is no level a person can set, so the old program, which sorts by `bead_priority` first, puts
# every start it still holds ahead of a new one.
OLD_PROGRAM_BEAD_PRIORITY = 5


class Levels(NamedTuple):
    """One waiting entry's three levels as written, what is known of them, and whose Epic it counts as."""

    project: int
    epic: int
    piece: int
    project_known: bool
    epic_known: bool
    piece_known: bool
    own_epic: bool
    new_program: bool


def default_levels(answered):
    """A queue entry's level fields with every level at DEFAULT_PRIORITY.

    `answered` is False for a start nobody has answered for yet, and True for one made where nobody
    ever can, whose levels are settled there.
    """
    return {
        "project_priority": DEFAULT_PRIORITY,
        "project_known": answered,
        "epic_priority": DEFAULT_PRIORITY,
        "epic_known": answered,
        "own_epic": False,
        "piece_priority": DEFAULT_PRIORITY,
        "piece_known": answered,
    }


def priority_level(value):
    """A level as written, or DEFAULT_PRIORITY when it is missing or no level a person can set."""
    return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 4 else DEFAULT_PRIORITY


def _order(entry):
    """Who asked first, as the entry writes it, or 0 when it writes nothing usable."""
    order = entry.get("order", 0)
    return order if isinstance(order, int) and not isinstance(order, bool) else 0


def _levels(entry):
    """An entry's levels: a new entry's own three, or an old entry's piece and Epic with no project answered for."""
    if "project_priority" in entry or "piece_priority" in entry:
        return Levels(
            project=priority_level(entry.get("project_priority")),
            epic=priority_level(entry.get("epic_priority")),
            piece=priority_level(entry.get("piece_priority")),
            project_known=bool(entry.get("project_known")),
            epic_known=bool(entry.get("epic_known")),
            piece_known=bool(entry.get("piece_known")),
            own_epic=bool(entry.get("own_epic")),
            new_program=True,
        )
    return Levels(
        project=DEFAULT_PRIORITY,
        epic=priority_level(entry.get("epic_priority")),
        piece=priority_level(entry.get("bead_priority")),
        project_known=False,
        epic_known=True,
        piece_known=True,
        own_epic=False,
        new_program=False,
    )


def project_level(project_priority, has_open_p0_epic=False):
    """A project's level: its root Bead's priority, P0 while it has an open Epic at P0.

    Waking asks this for a whole project, so there an open P0 Epic raises the project itself; in the
    Run queue it raises only that Epic's builds (`effective_levels`).
    """
    if has_open_p0_epic:
        return 0
    return priority_level(project_priority)


def effective_levels(project_priority, epic_priority, piece_priority, own_epic=False):
    """The three levels a start stands at, best first as a tuple: project, Epic, piece.

    An Epic at P0 counts as if its project were P0, unless the piece is its own Epic, which never
    raises its project. A piece at P0 counts as if its Epic were P0, which never raises its project.
    """
    epic = priority_level(epic_priority)
    piece = priority_level(piece_priority)
    return (
        project_level(project_priority, epic == 0 and not own_epic),
        0 if piece == 0 else epic,
        piece,
    )


def queue_key(entry):
    """Where a waiting entry stands, best first: old entries in their old order, then new ones in the build order.

    The era comes first, so the places after it are only ever compared between entries of one era:
    an old entry behind a sorted place, its piece, its Epic, then who asked first, as the old program
    sorted; a new entry behind a sorted place, then its project's, Epic's and piece's effective
    levels, then who asked first.
    """
    levels = _levels(entry)
    behind_sorted_places = not entry.get("sorted_place")
    if not levels.new_program:
        return (0, (behind_sorted_places, levels.piece, levels.epic, _order(entry)))
    project, epic, piece = effective_levels(levels.project, levels.epic, levels.piece, levels.own_epic)
    return (1, (behind_sorted_places, project, epic, piece, _order(entry)))


def every_level_known(entry):
    """True once a waiting entry's project, Epic and piece levels have each been answered for."""
    levels = _levels(entry)
    return levels.project_known and levels.epic_known and levels.piece_known


def why(entry):
    """Why a waiting entry stands where it does, in plain words naming its three levels.

    An unanswered level is said to count as P2 until it is answered for, without saying by whom,
    because a resumed Run's piece is Archon's to name and every other answer is Beads's. A P0 Epic
    or a P0 piece that lifted the start is said plainly, with what the lift does and does not do.
    An entry the old program wrote is said to go ahead because it was queued before the update,
    naming only the Epic and piece levels that program sorted by.
    """
    levels = _levels(entry)
    if not levels.new_program:
        return (
            "It was queued before the update, so it goes ahead of every start queued since. "
            f"Its Epic is P{levels.epic} and the piece is P{levels.piece}."
        )

    unanswered = f"counts as P{DEFAULT_PRIORITY} until it is answered for"

    def named(label, known, value):
        return f"{label} is P{value}" if known else f"{label} {unanswered}"

    parts = [named("project", levels.project_known, levels.project)]
    if levels.own_epic:
        parts.append(
            f"the piece is its own Epic at P{levels.piece}"
            if levels.piece_known
            else f"the piece counts as its own Epic and {unanswered}"
        )
    else:
        parts.append(named("its Epic", levels.epic_known, levels.epic))
        parts.append(named("the piece", levels.piece_known, levels.piece))
    words = f"Its {', '.join(parts[:-1])} and {parts[-1]}."
    if levels.epic_known and levels.epic == 0 and not levels.own_epic:
        words += " Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work."
    elif levels.piece_known and levels.piece == 0:
        if levels.own_epic:
            words += " The piece is P0, an emergency, and as its own Epic that does not raise its project."
        else:
            words += " The piece is P0, an emergency, so it goes ahead as if its Epic were P0, without raising its project."
    return words
