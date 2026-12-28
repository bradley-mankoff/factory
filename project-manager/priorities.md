# Priorities

## How the build order works

Levels are compared one after another; a tie goes to the next level.

1. The project's level; an Epic at P0 counts as if its project were P0.
2. The Epic's level; a Bead at P0 counts as if its Epic were P0, which never changes the project's level.
3. The Bead's own level.
4. Who asked first.

So an Epic is ranked against the other Epics of its project, and a Bead against the other Beads of its Epic: copying the Epic's level onto every Bead says nothing. The project's level is the person's own, set on his word.

## What each level means

> **P0 is an emergency.** Something is broken now, and until it is fixed the person cannot work, loses data or money, or something private is exposed. It jumps the line, so everything else waits for it. Wanted soon, important, late or annoying is not P0. If you have to argue for it, it is P1. Say on the Bead what breaks until it is done.

- **P1:** Something is broken but can be worked around, the person asked for it next, or other work waits for it.
- **P2:** It makes the project itself work better. This is the level where nothing else is said.
- **P3:** It improves what exists.
- **P4:** Something new that nobody waits for.

Spread the work over the levels: one that holds most of a project's Epics says nothing. What must come first inside a level is recorded as a wait with `bd dep add`, not as a higher priority.
