# ADR 006: A Bead is judged by the tests it can reach, and the whole check judges the Epic

Status: decided on 2026-12-26 by the Epic Owner of fac-as77.185, after the Human said that running the whole test suite nearly every time was one of the most important things to stop.

## What was wrong

In the seven days to 2026-12-26 this repo's whole suite ran about 340 times, for about 150 hours at about 25 minutes each. About 129 of those hours judged single Beads on their way to an Epic's branch, and the Epic's final review then ran the whole suite on the joined tree anyway.

## Decision

1. **A project may name a Bead check** beside its full check. It judges a Bead that lands on its Epic's branch, at every step of that Bead's Run.
2. **The full check judges what lands anywhere else**: an Epic in its final review, and a Bead that has no Epic. Nothing reaches develop or main without it.
3. **A project that names no Bead check changes nothing.** Most whole checks here take seconds.
4. **This repo's Bead check picks tests by the names they use.** A test here starts programs and imports nothing from them, so a list made from imports, the code map's included, misses it. The programs it starts stand in its text by name.

## What was passed over

- **A command the Epic Manager writes for each Bead.** 47 of 165 builds got none, so theirs ran the whole suite twice.
- **Following names a second step**, to tests that use a program that uses the changed one. On 126 landed Beads that picked 73 percent of the suite's processor time on average, against 35 percent for one step.
- **The whole suite only after the Epic's two reviews.** It would save the run of an Epic that is then withheld, but a failing test would be found after both reviews were spent.

## What it costs

A break in a test the names do not lead to shows only in the Epic's final review, among all of the Epic's Beads. In the week measured, 25 Epics were reviewed for 126 landed Beads, so it is one Bead among about five. The test's name and the Epic's commits say which.

## What to reconsider

When the whole suite takes only a minute or two (Epic fac-as77.158 makes it cheaper), one check for everything is simpler, and this repo can drop its Bead check by removing one line.
