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
The look that starts a Run (`bin/run-slots`) and the waiting list behind `factory runs` both take the
order from here, so the two cannot drift apart. `project_level` answers for a whole project, so that
waking can ask the same rule about a project with a P0 Epic.

A request carries its three levels as `project_priority`, `epic_priority` and `piece_priority`, each
with a `<level>_known` flag saying whether Beads has answered for it, `own_epic` when the piece counts
as its own Epic, and `asked_at`.
"""

# The level Beads has not answered for counts as, and a root Bead naming no priority counts as.
DEFAULT_PRIORITY = 2


def default_levels(answered):
    """A request's level fields with every level at DEFAULT_PRIORITY.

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


def queue_key(request):
    """Where a waiting request stands, best first: its three levels, then who asked first."""
    levels = effective_levels(request["project_priority"], request["epic_priority"], request["piece_priority"], request["own_epic"])
    return (*levels, request["asked_at"])


def why(request):
    """Why a waiting request stands where it does, in plain words naming its three levels.

    An unanswered level is said to count as P2 until it is answered for, without saying by whom,
    because a resumed Run's piece is Archon's to name and every other answer is Beads's. A P0 Epic
    or a P0 piece that lifted the start is said plainly, with what the lift does and does not do.
    """
    epic, piece, own_epic = request["epic_priority"], request["piece_priority"], request["own_epic"]
    unanswered = f"counts as P{DEFAULT_PRIORITY} until it is answered for"

    def named(label, level):
        return f"{label} is P{request[f'{level}_priority']}" if request[f"{level}_known"] else f"{label} {unanswered}"

    parts = [named("project", "project")]
    if own_epic:
        parts.append(f"the piece is its own Epic at P{piece}")
    else:
        parts += [named("its Epic", "epic"), named("the piece", "piece")]
    words = f"Its {', '.join(parts[:-1])} and {parts[-1]}."
    if epic == 0 and not own_epic:
        words += " Its Epic is P0, an emergency, so it goes ahead of every project's ordinary work."
    elif piece == 0 and own_epic:
        words += " The piece is P0, an emergency, and as its own Epic that does not raise its project."
    elif piece == 0:
        words += " The piece is P0, an emergency, so it goes ahead as if its Epic were P0, without raising its project."
    return words
