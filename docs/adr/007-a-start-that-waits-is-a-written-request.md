# ADR 007: A start that waits is a written request, and a look every twenty seconds starts it

Status: decided on 2026-12-27 by the Human, in the Epic fac-as77.172.

## What was wrong

Each start of a Run left a background process, its holder, which waited for its turn and then stood for the Run as long as it built. The Factory knew of a start only through that process. On 2026-12-27 all 21 waiting starts vanished in one moment, very likely because an agent ended every process of that name, and a restart of the Mac would have lost them in the same way. The day before, five Runs built with a limit of four, because one holder had ended while its Run went on.

## Decision

A start that has to wait is one written file, and no process stands for it. A login job looks every twenty seconds, reads the priorities and starts the first in the build order when there is room. How many Runs build is read from Archon. `bin/run-slots` says how.

## What was passed over

- **Bringing dead holders back.** It keeps a place in line that nobody needs: the order can be worked out again in about a second whenever a place is free.
- **Archon's own queue.** It knows only priority or none, where the build order compares project, Epic and piece, and it wants a trigger file for each kind of start.

ADR 003 says that the Factory has no poller, because two earlier ones held judgment as code. This look holds none: it compares written priorities and counts Runs.

## What it costs

A free place stays empty for up to twenty seconds, and no Run that waits starts on a Mac whose login job factory.run-look does not run.
