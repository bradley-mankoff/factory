---
name: to-beads
description: Split the Spec in one Epic into Beads that are thin vertical slices, each a child of the Epic with the Beads it waits for as native dependencies. Use when an Epic written by to-spec needs its Beads, or when asked to break an Epic, a Spec or a plan into Beads, tickets or issues.
license: MIT. Adapted from Matt Pocock's to-tickets skill, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Split the Spec in the Epic's description into Beads. Read the Epic first (`bd show <epic id>`), its comments, and the code it touches. Use the words of the project's `GLOSSARY.md`. The Human does not approve the split: the two limits below stand in for that.

## What makes a Bead

A Bead is a narrow but complete path through every layer the Spec touches, that can be shown or checked working by itself. It is built in a fresh session with its own reviews and landing, and has to be worth that:

- **Not too small.** It adds or changes behaviour somebody can see from outside the code, at the seam the Spec names, with at least one test there that fails before it and passes after. A helper, a flag that does nothing yet, tests alone or one layer alone belongs in the Bead whose behaviour it serves. So does work that only makes the change easier, unless it is too big for that; then it is a Bead of its own, and comes first.
- **Not too big.** A model starting fresh, with only the Bead and the repo, can write it, test it and see it pass in one session. More than about six criteria, two behaviours that could each be shown alone, or most of a large codebase to read, means it is two.

**Say what is asked, whole.** The Bead states its own requirement, without sending the reader to the Spec. Each criterion can be met and judged inside the Run, and names the test, fixture, command or observation that shows it. Never write "existing behaviour" or "every input the old code accepted": name one real input, its published result, what it is compared with and the check that compares them. Behaviour the Spec does not name is out of scope, and nothing checks it. Ask for words in a document only where the Bead changes what that one document says.

**A way the Beads share is built once.** Where the Spec's `## Shared design` part names a new way, the first Bead that needs it builds it, together with the behaviour it serves, and every other Bead that uses it waits for that one. No Bead repeats that part: every Run prints it with the plan at its start.

**Two labels change how a Bead is built:**

- `demo`, only where taste decides: a screen, a message or a layout the person will use himself, whose look or wording could well have gone another way. Behaviour with a right and a wrong answer, errors, and what runs behind the screen never get it, even when they can be seen. A change of speed is shown as numbers from before and after, in the Bead's criteria. The Run waits for the Human's yes before it lands. What he is shown goes under `## What the demo shows` and is not a criterion, because it is made after the work is judged, in this shape:

  ## What the demo shows

  - **Where**: The bottom line of pi, on your Mac.
  - **Now**: It names the sign-in your next message will use.
  - **Judge**: Is that the right amount of text in that corner?
  - **Slides**: A new pane before its first message, then the same pane after an answer.

  Slides are the rule; a fifth, rare line, `- **Form**: video`, is only for an animation or a full demo of a product shown to outsiders. Where, Now and Judge are one plain sentence each, written to a person who has read nothing: no ids, no code names. They are the question he is asked, word for word.
- `after-landing`, when somebody has a step to take once it has landed, such as installing it or checking it live. The Bead then stays open for that step, which goes under `## After landing` and is not a criterion either.

**A change that touches everything at once**, such as renaming a shared symbol, cannot be sliced so. Add the new form beside the old in one Bead, move the callers over in batches that each leave the tests passing, and delete the old form in a last Bead that waits for every batch.

## Create them

Blockers first, one command for each Bead in exactly this shape:

```bash
IFS= read -r -d '' acceptance <<'AC' || true
- [ ] <criterion>, judged by <the test, fixture, command or observation>
AC
bd create --silent --parent=<epic id> --no-inherit-labels --priority=<P0-P4> --title="<Bead title>" --acceptance="$acceptance" --stdin <<'BEAD'
## What to build

<The behaviour this Bead makes work, as its users meet it, not a list of changes by layer.>
BEAD
```

Add `--labels=demo`, `--labels=after-landing` or both with a comma. The quoted heredocs keep backticks, `$` and apostrophes as written, and macOS's bash fails on a heredoc inside `$(...)`, so read the id the command prints instead of capturing it. Without `--no-inherit-labels` the Bead would take the Epic's own labels.

Then add each Bead a Bead waits for with `bd dep add <Bead id> <blocker id>`, so `bd ready` leaves it out until those are closed. Do the same between Epics when one waits for another. Do not repeat blockers in the text.

Leave out file paths and code, which go stale. The one exception is a snippet from a prototype that states a decision better than prose, named as a prototype's.

After the split, go through each user story and each decision named in the Spec, and in a comment on the Epic name the Bead that carries it. Add a story or decision that has none to the Bead whose behaviour it serves, or give it a new one, so that nothing in the Spec is dropped.

End by listing the Beads with `bd children <epic id>`, and those that can start with `bd ready --parent=<epic id>`.
