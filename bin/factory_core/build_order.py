"""The build order: how waiting starts are ranked, and the words that say why each stands where it does.

Levels are compared one after another, and a tie goes to the next:

1. The project's level: its root Bead's priority, P2 when the root Bead names none.
2. The Epic's level: the priority of the nearest Epic above the piece.
3. The piece's own level.
4. Who asked first.

A piece directly under the root Bead, with no Epic of its own, counts as its own Epic. A level nobody
has answered for counts as P2 until it is answered for. The look that starts a Run (`bin/run-slots`)
and the waiting list behind `factory runs` both take the order from here, so the two cannot drift
apart.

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


def queue_key(request):
    """Where a waiting request stands, best first: project, Epic and piece as written, then who asked first."""
    return (
        priority_level(request["project_priority"]),
        priority_level(request["epic_priority"]),
        priority_level(request["piece_priority"]),
        request["asked_at"],
    )


def why(request):
    """Why a waiting request stands where it does, in plain words naming its three levels.

    An unanswered level is said to count as P2 until it is answered for, without saying by whom,
    because a resumed Run's piece is Archon's to name and every other answer is Beads's.
    """
    piece, own_epic = request["piece_priority"], request["own_epic"]
    unanswered = f"counts as P{DEFAULT_PRIORITY} until it is answered for"

    def named(label, level):
        return f"{label} is P{request[f'{level}_priority']}" if request[f"{level}_known"] else f"{label} {unanswered}"

    parts = [named("project", "project")]
    if own_epic:
        parts.append(f"the piece is its own Epic at P{piece}")
    else:
        parts += [named("its Epic", "epic"), named("the piece", "piece")]
    return f"Its {', '.join(parts[:-1])} and {parts[-1]}."
