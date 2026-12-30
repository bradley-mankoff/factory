"""The build order: how waiting starts are ranked, and the words that say why each stands where it does.

Levels are compared one after another, and a tie goes to the next:

1. The project's level: its root Bead's priority, P2 when the root Bead names none.
2. The Epic's level: the priority of the nearest Epic above the piece.
3. The Epic's place in its level: how many Epics of its project stand before it there (`epic_place`).
4. The piece's own level.
5. Who asked first.

A piece directly under the root Bead, with no Epic of its own, counts as its own Epic. A level nobody
has answered for counts as P2 until it is answered for. The look that starts a Run (`bin/run-slots`)
and the waiting list behind `factory runs` both take the order from here, so the two cannot drift
apart.

A request carries its three levels as `project_priority`, `epic_priority` and `piece_priority`, each
with a `<level>_known` flag saying whether Beads has answered for it, `own_epic` when the piece counts
as its own Epic, `epic_place` for the Epic's place in its level, and `asked_at`.

That record is shared with the version before (docs/adr/008-versions-side-by-side.md): a request
written without `epic_place` counts as first in its level, and nothing else in it changes.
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
        # No Epic identified yet: -1 names no place in `why`, while the order still counts it
        # first (see `epic_place`); an identified Epic's place is set where Beads answer for it.
        "epic_place": -1 if answered else 0,
        "piece_priority": DEFAULT_PRIORITY,
        "piece_known": answered,
    }


def priority_level(value):
    """A level as written, or DEFAULT_PRIORITY when it is missing or no level a person can set."""
    return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 4 else DEFAULT_PRIORITY


def epic_place(request):
    """An Epic's place in its level, as how many of its project's Epics stand before it there.

    A waiting request written by the version before carries no `epic_place`: it counts as first
    in its level, as that record is shared between the two versions (docs/adr/008-versions-side-by-side.md).
    A request no Epic was identified for carries -1, which counts the same way for the order and
    names no place in `why`, there being no Epic whose place it could be.
    """
    place = _place_or_none(request.get("epic_place"))
    return place if place is not None else 0


def _place_or_none(value):
    """A place as written, or None where the words name no place: missing, -1, or no whole number 0 or more."""
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def place_name(place):
    """A place in a level as its words: 0 is `1st`, then `2nd`, `3rd`, `4th` and so on."""
    number = place + 1
    if 10 <= number % 100 <= 20:
        suffix = "th"
    elif number % 10 == 1:
        suffix = "st"
    elif number % 10 == 2:
        suffix = "nd"
    elif number % 10 == 3:
        suffix = "rd"
    else:
        suffix = "th"
    return f"{number}{suffix}"


def queue_key(request):
    """Where a waiting request stands, best first: project, Epic, the Epic's place, piece, then who asked first."""
    return (
        priority_level(request["project_priority"]),
        priority_level(request["epic_priority"]),
        epic_place(request),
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
        # An Epic Beads has answered for stands at a place in its level, and the words name it: a
        # level nobody has answered for has no known place to name. The piece that is its own Epic
        # is no Epic of its project's order, so it has no place there either.
        epic_part = named("its Epic", "epic")
        place = _place_or_none(request.get("epic_place"))
        if request["epic_known"] and place is not None:
            epic_part += f", {place_name(place)} in its level"
        parts += [epic_part, named("the piece", "piece")]
    return f"Its {', '.join(parts[:-1])} and {parts[-1]}."
