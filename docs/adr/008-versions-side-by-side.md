# ADR 008: A new version goes in beside the old one, and each Run finishes on the one it started with

Status: decided on 2026-12-26 by the Owner of Epic fac-as77.169, with the Human's yes. It replaces point 4 of ADR 004 for everything but a change of Archon.

## What was wrong

An install overwrote the programs that a going Run calls at each step, and a refresh did the same to the extensions it loads. So each of them waited until no Run was going, and no Run could start meanwhile. By the 200 newest Runs of that day, the slowest Run going had about 2 hours left in half the cases and nearly 8 or more in a quarter. Build places stood empty that long.

## Decision

1. **Each version of the Factory has a folder of its own**, and one link names the version in use. A Run's Workflow names its own version's folder. Archon keeps that Workflow from the Run's start, so the Run stays on its version after a gate and after a resume.
2. **The Runs' extensions live in sets.** A refresh works on a copy and moves one link. A step keeps the set it loaded, and the next step takes the newest.
3. **A link moves by a rename**, so no moment has none.
4. **A shared record changes in two steps.** One version adds the new form while the version before can still read and write the record. A later version takes the old form away.
5. **An install waits for an empty Mac only** when it changes Archon, or when it says it cannot share records with the version before.

## What it costs

A repair does not reach a Run that is going: cancel it and start it anew with `--adopt`. Old versions take a few megabytes each until they are deleted. A change to a shared record needs care that this repo otherwise does without.

## What was passed over

- Holding starts back only when every going Run is near its end: that moment often takes hours to come.
- A copy of the whole pi folder for each Run: it also holds the logins and sessions that all Runs share.
