# ADR 004: One reader for each question, and agents that speak for themselves

Status: decided on 2026-12-25 by the GM, standing in for the Human that day, after an architecture review of the Factory at version 0.14.7. Beads carry the work under the Epics that review named.

## What was wrong

Fourteen programs each worked out for themselves which Runs were going, which Managers ran and which branch an Epic was on. They read Archon's list, pane labels, process ids and the text on a pane's screen, each in its own way, so two screens could show two answers and one fix had to be made many times. Every rule was also told a second time in the design document, the glossary, the role files and tests that compared the wording.

## Decision

1. **Each question has one reader**, a module in `bin/factory_core/`, and every other program imports it or runs its `factory` verb.
2. **An agent writes down how it is.** A Manager's launcher and its extension keep its row in `record.db`: which Manager, which pane, which process, busy or idle, which model. Nothing reads a screen to learn it.
3. **A Manager restarts itself** when it is told that what it runs on has changed. It alone can know that nobody is typing in it. This took away the program that typed into panes, and most of the watchdog: 14 of the 18 faults it had ever logged were Managers running old code.
4. **Anything that needs a quiet Mac takes one turn in the Run queue** (`factory upkeep`), in place of three separate waits that could each starve.
5. **A script decides which project goes next** (`factory wake`), so no agent has to be woken for it. Project news goes to one feed that each reader reads when it wants to.
6. **A yes or no is passed as one.** The lists of words that once guessed at it are gone.
7. **There is one build Workflow.** It reads the Bead's `demo` label. A second copy with a gate had drifted from the first.
8. **A rule is written once**, at the top of the program that follows it. The role files say what each agent does. Tests check behaviour, and that every command, path, skill and Workflow the instructions name exists; none compares wording.

## What it costs

A Manager that was started before this version is not in the record, so it has to be started again once by hand. The turn log from before stays readable as `activity.db`, and history begins anew in `record.db`.

## What to reconsider

An agent that runs all day, such as a chief of staff, can be added without changing any of this: it reads the same verbs with `--json`, reads news under its own name, and acts through the same commands. Where it runs is open.
