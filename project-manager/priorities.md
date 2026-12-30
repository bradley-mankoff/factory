# Priorities

## How the build order works

Levels are compared one after another; a tie goes to the next level.

1. The project's level.
2. The Epic's level.
3. The Epic's place in its level: how many of its project's Epics stand before it there.
4. The Bead's own level.
5. Who asked first.

So an Epic is ranked against the other Epics of its project, by level and then by place, and a Bead against the other Beads of its Epic: copying the Epic's level onto every Bead says nothing. Between two projects at one level, Epics at one level compare by place too: the first of one project goes before the third of the other. The project's level is the person's own, set on his word.

An Epic is placed only on his word, and only with `factory place <epic id> <level>`: an agent changes no Epic's level or place, and puts no Epic off, without his word, and never with `bd update` for an Epic's level. Who asks him for a new Epic's level: its Epic Owner, as one question in its first grilling round or alone when it needs no round, and its Project Manager when it opens no Owner for the Epic yet — one agent asks, never both, so he is not asked twice. A new Epic is made at P4 and stands at the end of it, its plan already under way, until he answers; on his answer the agent that asked places it at the end of that level. When he named the level with the Idea, it goes to the end of that level at once and he is not asked. An Epic you think stands wrongly, you ask him about.

## What each level means

> **P0 is an emergency.** Something is broken now, and until it is fixed the person cannot work, loses data or money, or something private is exposed. Wanted soon, important, late or annoying is not P0. If you have to argue for it, it is P1. Say on the Bead what breaks until it is done. Work that must go before other projects' work needs its project raised, and raising a project is the person's to do.

- **P1:** Something is broken but can be worked around, the person asked for it next, or other work waits for it.
- **P2:** It makes the project itself work better. This is the level where nothing else is said.
- **P3:** It improves what exists.
- **P4:** Something new that nobody waits for.

Spread the work over the levels: one that holds most of a project's Epics says nothing. What must come first inside a level is recorded as a wait with `bd dep add`, not as a higher priority.
