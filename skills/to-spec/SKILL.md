---
name: to-spec
description: Turn the grilling conversation about an Idea into a Spec, stored as the description of the Epic the grilling ran on, with no further interview. Use when grilling an Idea has finished, or when asked to write a spec, a PRD or the Epic for an Idea or a conversation.
license: MIT. Adapted from Matt Pocock's to-spec skill, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Write down what the conversation already settled, and what you know of the code. Do not interview the Human again. Use the words of the project's `GLOSSARY.md`, and respect its decision records.

1. **Read the convention pages**: the project's in `docs/conventions/`, and those all projects share in `~/.agents/skills/conventions/`, where these folders exist. They are locked: never add to one or change it, and do not ask the Human to. Then read the code the Idea touches, if you have not, and look there for how the project already does each thing the Epic needs, such as running a program, storing a record or drawing a list. Read the `## Shared design` part of the project's other open Specs too (`bd list --type epic --limit 0` lists the Epics, `bd show <id>` prints one).

2. **Choose the seams** the work will be tested at, with the `codebase-design` and `tdd` skills. Prefer a seam that exists, and the highest one: the fewer the better, and one is best. Do not ask the Human about them.

3. **Write the Spec into the Epic**, with the template below:

   ```bash
   bd update <epic id> --stdin <<'SPEC'
   <the whole Spec>
   SPEC
   ```

   One Spec is one Epic, whole in its description, and never a file in the repo. Give the Epic its short name if it has none: `bd update <epic id> --set-metadata short_name="..."`, two to four words that say what it is about, because that is all its tab shows.

   Name the pages its work must follow, by their paths: `bd update <epic id> --set-metadata pages="docs/conventions/<page>.md,~/.agents/skills/conventions/<page>.md"`, or `pages=none`. Every Run then shows its agents their text, so the Spec and the Beads do not repeat it. They are shown the Spec's `## Shared design` part the same way, so keep that heading as it is.

4. **Have it reviewed**, as `factory settings SPEC_REVIEW --here` says:

   - `ask`: put it to the Human with `factory ask <epic id> spec-review "<the question>"`, shown in full in this pane and framed so one word answers it. Make each change he asks for in the Epic, and ask again.
   - `self`: approve it yourself, and ask him only where you want his judgment.
   - `auto`: ask nothing.

   Without a question, say in this pane that the Spec is written and where it can be read.

5. Go on with the `to-beads` skill, which splits it.

<spec-template>

## Problem Statement

The problem the project's users face, from their point of view.

## Solution

The solution, from their point of view.

## User Stories

A numbered list that covers every aspect of the Idea, each in this form:

1. As a <actor>, I want <feature>, so that <benefit>

## Shared design

One line for each thing the Epic needs that two Beads could otherwise do differently, or that a builder could do in a second way beside the project's own. The line names the existing way by its function, file or command, or, where none fits, the one new way and why; every Bead then uses it. Shared means within this project.

A line, too, for each place where the Epic departs from a convention page, and why.

This is the one part of a Spec where names from the code are right. With nothing to share, write "None".

## Implementation Decisions

The modules that are built or changed and the interfaces of those that change, what the Human made clear, schemas and contracts, and the decisions made without asking him, each marked as the Manager's own with its reason, so that he can overturn it.

Leave out file paths and code, which go stale. The one exception here is a snippet from a prototype that states a decision better than prose, trimmed to that and named as a prototype's.

## Testing Decisions

The seams from step 2, similar tests in the code already, and how each criterion is judged: the test, fixture, command or observation that shows it met. A test checks behaviour from outside, never how the code does it. Where something must stay as it is, name the behaviour, one real input, its published result, what it is compared with and the check that compares them: "`<behaviour>` for `<real input>` still gives `<result>`, compared with `<fixture>` by `<check>`."

## Out of Scope

What this Spec does not cover. Behaviour it does not name is out of scope, and nothing checks it.

## Further Notes

Anything else.

</spec-template>
