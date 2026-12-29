# ADR 006: A Bead is judged by the tests it can reach, and the whole check judges the Epic

Status: approved by the Human on 2026-12-26, on Epic fac-as77.185.

## What was wrong

In the seven days to 2026-12-26 this repo's whole suite ran about 340 times, for about 150 hours at about 25 minutes each. About 129 of those hours judged single Beads on their way to an Epic's branch, and the Epic's final review then ran the whole suite on the joined tree anyway.

## Decision

1. **A project may name a Bead check** beside its full check. It judges a Bead that lands on its Epic's branch, at every step of that Bead's Run.
2. **The full check judges the Epic**, in its final review, after the review approved and on the commit that would land -- once in each round that approves, and a round whose check fails is repaired and checked again on the repair commit, three rounds at most (fac-as77.206.3). Every Bead belongs to an Epic, and a build of one that does not is refused at its start, so nothing reaches develop or main without the full check.
3. **A project that names no Bead check changes nothing.** Most whole checks here take seconds.
4. **This repo's Bead check picks tests by the names they use.** A test here starts programs and imports nothing from them, so a list made from imports, the code map's included, misses it. The programs it starts stand in its text by name.

## What was passed over

- **A command the Epic Manager writes for each Bead.** 47 of 165 builds got none, so theirs ran the whole suite twice.
- **Following names a second step**, to tests that use a program that uses the changed one. On 126 landed Beads that picked 73 percent of the suite's processor time on average, against 35 percent for one step.
- **The whole suite before the Epic's two reviews**, where it ran at the time. It found a failing test before the reviews were spent, but it ran in vain for the 22 of 49 Epics a review then refused, and a second time whenever the second review changed a file, which it did for all 4 Factory Epics approved from 25 to 26 December. The two reviews together took less time than one run of the suite.

## What it costs

A break in a test the names do not lead to shows only in the Epic's final review, among all of the Epic's Beads. In the week measured, 25 Epics were reviewed for 126 landed Beads, so it is one Bead among about five. The test's name and the Epic's commits say which.

## What to reconsider

When the whole suite takes only a minute or two (Epic fac-as77.158 makes it cheaper), one check for everything is simpler, and this repo can drop its Bead check by removing one line.
