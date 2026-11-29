# The Factory

This repo is the source of the Factory: the skills, the Project Manager's definition, FactoryClaw's routing and skills, the node prompts, the clean pi setup for Runs and the core Workflows. The core Workflows live in `workflows/factory/`, and `scripts/install.sh` copies them into the Workflow library, the Archon home's global workflows folder, beside the person's own groups, which install never writes to. `scripts/install.sh` copies or links them to where they are read; nothing runs from this folder directly.

- `2026-10-16-factory-stack.md` is the spec and the source of truth. When work finds the spec wrong, change the spec in the same commit.
- `GLOSSARY.md` holds the words; use them in every file. It also lists the earlier Factory's words, which this repo replaces.
- `map/paths.txt` lists every Factory path on this Mac with a line on what it is; `map/render` builds the page from it. A change that adds, moves or removes such a path updates `map/paths.txt` in the same commit.
- `reference/` is copied evidence, chiefly the Archon and pi spike in `reference/archon-pi-spike/RESULTS.md`. Read it before writing Workflows or pi setup; it is not part of the Factory.
- Matt Pocock's skills, which several Factory skills and node prompts adapt, are cloned at `~/Developer/reference/mattpocock-skills`. What the Factory has adapted (its planning skills, its engineering skills `tdd` and `codebase-design`, and `prompts/`) is its own and no longer follows his releases (the Human, 2026-10-19); read his clone for ideas, not to sync. The Project Manager loads the Factory's own `tdd` and `codebase-design`; review happens in Runs, whose spec and standards review prompts are Factory assets under `prompts/` (fac-0r6.3). Only `domain-modeling` and `prototype` stay his, unadapted, in `~/.agents/skills` (fac-6a7.5).

## Rules

- **Greenfield.** Write everything here new. The earlier Factory, `~/Developer/graph_engineering`, was deleted on 2026-11-18 and is archived in `~/Developer/archive/graph_engineering-2026-11-18/`: take no code from it, migrate nothing, keep no compatibility.
- **Judgment in models.** Write code only for what a model cannot do reliably. Prefer guidance in instructions to code that checks. A gate whose job is to restrict which changes are allowed is never proposed.
- **Scripts for mechanical checks.** A mechanical check (reading a field or a label, comparing two values, whether a record exists) is a short script, near instant and free, never a model call; models keep the judgment (the Human, 2026-11-17).
- **Fix the source.** Prevent a problem in the instructions that create the work, not with a later fix that cleans up after it.
- **Fast checks.** A quick check finishes in seconds. Run anything long in the background and let the check read its saved result.
- **Toy repos are gone.** `~/Developer/personal_code/factory-toy-calc` and `factory-toy-todo` served the first end-to-end Runs, left the project list on 2026-10-28, and were deleted locally on 2026-10-31. Try things in a scratch repo.
- **Plain artifact voice** for every file, Bead and commit message (`~/AGENTS.md` has the short form).

## Beads and git

Track all work in Beads (`bd`); markdown holds specs and decisions, never status.

- `bd prime` at session start: the `pi-beads` pi package adds its output to the first prompt; without it, run it yourself. `bd ready` shows what can start.
- `bd update <id> --claim` before starting, `bd comments add <id> "..."` for evidence, `bd close <id> --reason "..."` when done and checked. Edit fields with `bd update` flags; `bd edit` opens an editor and hangs.
- `bd remember "..."` for a lesson about this repo.
- Commit when a Bead's work is done and checked, with the Bead id in the message. The remote is the public repo `github.com/bradley-mankoff/factory` (set up 2026-10-17, public since 2026-11-09), whose history carries only GitHub's private address. The Beads database is backed up to the private repo `github.com/bradley-mankoff/factory-beads`, the Dolt remote `origin` (`bd dolt push`); it stays private because many Beads describe the other Mac. The git history from before the public rewrite is archived in the private repo `github.com/bradley-mankoff/factory-history`, frozen since 2026-11-08: push nothing there, release tags included (the Human, 2026-11-12). Commit often. The MVP was pushed on 2026-10-21 at the Human's word; push again when the Human says.

## Size

The whole Factory stays under 5,000 lines, and the count covers only lines that are not core pi, core Archon, core Beads, core herdr or any other tool the Factory uses, and that the Factory needs in order to work. It counts what `scripts/install.sh` copies or links into place, and what those files run, minus comments, docstrings and blank lines (the Human, 2026-11-29). Material internal to building, debugging, maintaining and shipping the Factory is never shipped to someone who pulls it, so it never counts: the spec, this `AGENTS.md`, the READMEs other than `workflows/factory/README.md` (a Project Manager reads that one to pick a Workflow), the `Makefile`, `.gitignore`, `docs/`, `map/`, `scripts/size` and `scripts/check`. The count also leaves out `reference/` (copied evidence), `tests/` (evidence that the code works, left out so the count never argues against writing a test; the Human, 2026-11-08), `.beads/` (the database) and the Beads integration files `bd init` wrote (`.agents/skills/beads/`). Core pi, core Archon, core Beads and core herdr are used, not maintained, and never count, nor do conveniences the Factory merely uses: the menu bar apps, the herdr click-open and sidebar plugins, micro, the markdown preview viewer, and the control-click and paste setup in ghostty, pi, hammerspoon and tua. What counts is this repo's own files, never those files as they live inside each project folder. Untracked files git does not ignore count when they sit in a counted area, so new work counts before it is committed. Nothing enforces the target. No file stores the count: run `scripts/size`, which also groups the count by where install puts each part, and the Factory map's core view draws that same count; a commit never has to rewrite a number and parallel Runs never collide on one.

```bash
scripts/size
```
