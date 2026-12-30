---
name: write-workflow
description: Write a new Archon Workflow for the Factory, or fork one. Use when no Workflow in the library fits a Bead, or when one needs different steps, prompts or finishing checks.
---

# Write a Workflow

Write one only for a problem you can imagine in other projects too, judged from the problem and not by looking at them. Otherwise use the nearest one as it is.

## Where it goes

The library is `$LIBRARY`. Its `factory/` group is the installed Factory's: never edit it, because the next install replaces it. A Workflow of the person's own, or a fork, goes in a group of theirs beside it: `$LIBRARY/<group>/<name>/<name>.yaml`, with `fixtures/` and `flows/` in the same folder. The name says what it does; a fork is `<parent>-<what differs>`, and its `description:` says how it differs. Archon refuses a library that holds one file name twice, and a Workflow saved in a project's own `.archon/workflows/` hides from every other project.

Begin from the nearest one in `$LIBRARY/factory/`, by copying its folder. The YAML there is the reference: each step says why it is so. The `archon-cli` skill has the syntax.

## What has held here

- **An agent's prompt starts with the Factory's convention for its kind**, `$prompts.output.work`, `.task` or `.review_spec`, from a first step that runs `bin/node-prompts` as `factory-build`'s does. What is particular to this Workflow follows.
- **A review is its own step in a fresh session** (`context: fresh`). The spec review only reads, in a build and in the final review of an Epic alike; there a fresh builder on the work role repairs what a refusal or a failed full check named, in rounds inside the Run, and mends only the small things an approving review listed, in a fresh session likewise. Code that will be built on gets the spec review; a single `task` step gets none.
- **Name a role, never a model or a login**: `model: ["@work", medium]`, `["@landing", medium]` for the step that settles a clash, `["@review", large]`, `["@demo", medium]` or `["@scout", medium]`. The Mac's Chains decide the rest, and move down when a login runs out, so no step checks usage.
- **What an agent must have done before it may finish** is a file in `flows/` named after its step, one check a line: `changed-files`, `check-passes`, `closing-account`, `file-exists <path>`, `no-changes`. A failing check sends the agent back, twice at most. Reviews get none. A Bead that needs other checks gets a fork, never a sentence in the Bead.
- **Run the check with `bin/run-check checks` and `bin/run-check recheck`**, which know the base, the slots and what already passed.
- **Limit an agent with `idle_timeout`** in milliseconds. A `timeout:` on an agent's step does nothing, and neither do `hooks:` or `maxBudgetUsd` with pi. A loop has `max_iterations`.
- **Ask the Human with `wait: {attention: "...", form: approval}`**, and only about something a person judges by looking at it.
- **Land with `bin/land`**, never with steps of your own: it follows this Mac's way of landing and refuses protected branches.
- **End with a step that runs `bin/finish <name>`**, with `trigger_rule: all_done` and `always_run: true`, so every ending leaves a Notice. It must not read the output of a step that can fail, or Archon stops it too.
- **An agent's step gets no MCP tools.** One that needs them is a shell step running `pi -p ... < /dev/null` with a `timeout`; without that redirect pi waits for ever.
- An extension used in Runs calls what its handler is given, never `pi.*` inside a handler: Archon shares loaded extensions between steps, and the stale one blocks every tool after the first.

## Before you use it

`archon workflow test <name>` must pass. It calls no model and takes about a second. Write a fixture for each way through with `archon workflow run <name> --dry-run --stubs-init <folder>/fixtures/<case>.stubs.yaml "<bead id>"`, and fill in each step's answer. It also fails while any Workflow in the library is broken, which would stop every project, so commit nothing that fails.

Commit and push only your own group: `git -C $LIBRARY add <group>/`, never `-A`, then `pull --rebase` and `push`.
