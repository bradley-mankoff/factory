---
name: wayfinder
description: Chart the way from an Idea too big for one Spec to the Specs that will carry it, as a Map in Beads (an Epic whose child Beads each settle one question), and settle those questions one at a time until the way is clear. Use when grilling shows an Idea is too big for one Spec and the way to its Specs is not yet clear, when facing a huge, foggy effort, or when asked to work through a Map.
license: MIT. Adapted from Matt Pocock's wayfinder skill, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Grilling and one Spec is the usual way. Use this only when the Idea needs more than one Spec, or more than one session to settle, and the way there is still unclear.

A Map settles decisions and builds nothing. It is done when nothing is left to decide before its Specs can be written. The pull to start building is the sign that you have reached its edge.

## The Map

Your Epic becomes the Map. It is an index: it lists the decisions made and points at the Beads that hold their detail. Its open Beads are not listed, because `bd ready` finds them. Label it with `bd update <epic id> --add-label wayfinder:map`, and give it this description with `bd update <epic id> --stdin`:

```markdown
## Destination

The Specs this Map finds its way to, one line each with what it covers.

## Notes

The project's domain, the skills every session should load, and what the Human wants throughout.

## Decisions so far

- <title of a closed map Bead> (<id>): <the answer in one line>

## Not yet specified

Questions you can tell are coming but cannot yet state precisely.

## Out of scope

- <what> (<id of its closed map Bead, if any>): why it lies beyond the Destination.
```

## Its Beads

Each settles one question, sized to one session. It is of type `spike`, so nobody builds it, and its label says how it is settled:

```bash
bd create --silent --type=spike --parent=<map id> --no-inherit-labels --labels=wayfinder:<kind> --title="<the question in a few words>" --stdin <<'BEAD'
## Question

<The decision or fact this Bead settles.>
BEAD
```

- `grilling`: with the Human, by the `grilling` skill. The usual kind. Never answer your own question.
- `research`: a fact from outside your head. Read it yourself when that is short. Otherwise send a Scout with the `subagent` tool, or start `archon workflow run factory-research --detach "$FACTORY_PM_AGENT · <the question>"` and go on meanwhile.
- `prototype`: something cheap and rough for the Human to react to, by the `prototype` skill, when how it looks or behaves is the question.
- `task`: work that must happen before a decision can be made, such as signing up for a service to judge it. Do it yourself where you can; otherwise give the Human an exact list.

Add which Bead waits for which with `bd dep add <Bead id> <blocker id>` once all have ids. Those that can start: `bd ready --parent=<map id> --type=spike`.

A question you can state precisely is a Bead, even when it is blocked. One you cannot goes under **Not yet specified**, loosely, until an answer makes it precise. Work beyond the Destination is out of scope: close its Bead with that reason and add its line there.

## Chart it

1. **Name the Destination** by grilling. It fixes the scope, so it comes first.
2. **Grill again, across the whole Idea** and not deep on one thread, to find what is open and what can be settled now. When nothing is unclear there is no need for a Map: go back to one Spec.
3. Write the Map, create the Beads you can state now with their dependencies, and hand off the long research. Then stop: charting settles nothing.

## Work through it

Take one Bead at a time, the one the Human names or else the first that is ready, and claim it. Read the Map, not every Bead. Settle it as its label says, write the answer as a comment, close it, and add its line under **Decisions so far**. Then create the Beads the answer made precise, and change or close those it overturned. Write down all you learned before you take the next one, so a fresh session can go on from the Map alone.

## When the way is clear

No Bead is open and nothing stands under **Not yet specified**. For each Spec in the Destination, ask your Project Manager, with `tell-pm`, to open its Epic with an Epic Manager, and say what that Spec is to carry and that its Spec must name this Map, where the Spec checker finds the Human's answers. The new Epic Manager writes it. Then close the Map with a reason that names those Epics.

In everything the Human reads, name a Bead by its title with its id after it in brackets.
