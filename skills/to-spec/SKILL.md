---
name: to-spec
description: Turn the grilling conversation about an Idea into a Spec, stored as the description of the Epic the grilling ran on. Use when grilling an Idea has finished, or when asked to write a spec, a PRD or the Epic for an Idea or a conversation.
license: MIT. Adapted from Matt Pocock's to-spec skill, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Write down what the conversation already settled, and what you know of the code. Do not interview the Human again, except about a promise the check below finds he was never asked about. Use the words of the project's `GLOSSARY.md`, and respect its decision records.

A Spec states what holds now: when a sentence changes, rewrite it and put its history in a comment on the Epic, because the Spec is printed into every prompt of its Epic.

## What a Spec is checked for

Read this before your first grilling round. A fresh agent, the Spec checker, reads every Spec after you write it and before you approve it or put it to the Human, the ones he approves included. It looks for these three things:

1. **An answer the Human gave that the Spec leaves out or contradicts.**
2. **A promise he would notice and was never asked about.** He notices what he gets, waits for, pays, risks or must do himself. A choice listed as made without asking is still his when he would notice it. Restating the problem or the Idea is not by itself such a promise. The check names one only when it can say what he would see, wait for, pay, risk or have to do; where it cannot, the choice is the Epic Manager's.
3. **A place where the Spec pulls against another open Epic of the project, a recorded decision, or what the project owns.** Two Specs that do one thing in two different ways pull against each other. Where both have a part named `## Shared design`, those two parts are compared as well. A Spec does not fail for lacking that part, and it is not judged against the code.

Tests, file names, documents and internal choices are the Epic Manager's and are left out. A Spec with none of the three passes.

With no grilling round, the Human's words on the Epic count as his answers.

## Steps

1. **Read the convention pages**: the project's in `docs/conventions/`, and those all projects share in `~/.agents/skills/conventions/`, where these folders exist. They are locked: never add to one or change it, and do not ask the Human to. Then read the code the Idea touches, if you have not, and look there for how the project already does each thing the Epic needs, such as running a program, storing a record or drawing a list. Read the `## Shared design` part of the project's other open Specs too (`bd list --type epic --limit 0` lists the Epics, `bd show <id>` prints one).

2. **Choose the seams** the work will be tested at, with the `codebase-design` and `tdd` skills. Prefer a seam that exists, and the highest one: the fewer the better, and one is best. Do not ask the Human about them.

3. **Write the Spec into the Epic**, with the template below:

   ```bash
   bd update <epic id> --stdin <<'SPEC'
   <the whole Spec>
   SPEC
   ```

   One Spec is one Epic, whole in its description, and never a file in the repo. Give the Epic its short name if it has none: `bd update <epic id> --set-metadata short_name="..."`, two to four words that say what it is about, because that is all its tab shows.

   Name the pages its work must follow, by their paths: `bd update <epic id> --set-metadata pages="docs/conventions/<page>.md,~/.agents/skills/conventions/<page>.md"`, or `pages=none`. Every Run then shows its agents their text, so the Spec and the Beads do not repeat it. They are shown the Spec's `## Shared design` part inside the whole plan, before the pages, and the plan's introduction and `prompts/good-work.md` refer to the part by that heading, so keep that heading as it is.

4. **Have it checked, then reviewed.** First go through your own Spec for the three things above and settle what you find: put a left-out or contradicted answer right, ask the Human about a promise he was never asked about instead of writing it in as an assumption, and settle a pull with the Epic Manager of the other Epic. Then send the Spec checker, the `spec-checker` agent with the `subagent` tool, with this one fixed sentence: `Check the Spec of Epic <epic id> in the project folder <folder>.` `<folder>` is the project's own folder, its main checkout, not your Epic worktree. Do this for every Spec, before you approve it or put it to the Human. Record the verdict as a comment on the Epic.

   On a fail, settle each fault it names in the same way, and send the changed Spec to be read again, until it passes.

   After a pass, as `factory settings SPEC_REVIEW --here` says:

   - `ask`: put it to the Human with `factory ask <epic id> spec-review "<the question>"`, shown in full in this pane, once, and framed so one word answers it. Make each change he asks for in the Epic, and ask again.
   - `self`: approve it yourself, and ask him only where you want his judgment. Without a question, say in this pane that the Spec is written and where it can be read.

   No program enforces this order; it is how you work.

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
