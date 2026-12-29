# The Factory

This repo is the source of the Factory. `scripts/install.sh` copies or links it to where it is read, and nothing runs from this folder. `docs/design.md` is the map of its parts and the rules they follow: read it first. `GLOSSARY.md` holds the words, and every file uses them so.

## Where words go

Say each thing once, in the one place its reader looks:

- **How a program works, and why it does it so**: at the top of that program. A comment beside a line says why, never what.
- **What an agent must do**: in its file under `project-manager/` or `prompts/`, in as few words as do the job. Markdown an agent reads is code, and every line is read again in every session (the Human, 2026-12).
- **A choice between real alternatives, with its reason**: `docs/adr/`.
- **What a word means**: `GLOSSARY.md`, in two or three sentences.
- **Which parts there are**: `docs/design.md`.
- **Status, plans and evidence**: Beads.

When you change how something works, change what is written about it in the same commit. Do not write it down in a second place. Tests check what the code does, and that whatever the instructions name exists. No test compares wording.

## Rules

- **One reader for each question.** Before you read Archon, herdr, a Bead's labels, the Profile or a session file, look for the module in `bin/factory_core/` that answers it, and use or extend that.
- **Write new, keep no compatibility.** When a part is replaced, the old part goes in the same change. Take nothing from the retired Factory in `~/Developer/archive/`. The one exception is a record that versions of the Factory share, because a Run finishes on the version it started with (`docs/adr/008-versions-side-by-side.md`): it changes in two steps. One version adds the new form, bears with it missing, and leaves the record so that the version before can still read and write it. A later one takes the old form away. Where that cannot be done, raise `shared_records` in `scripts/install.sh`, and that install waits until no Run is going or paused.
- **Judgment in models, mechanics in scripts.** Reading a field, comparing two values or checking that a record exists is a short script, never a model call (the Human, 2026-11-17). What needs judgment is guidance in instructions, never a gate whose job is to restrict which changes are allowed.
- **Fix the source.** Prevent a problem where the work is made, not with a later step that cleans up after it.
- **Fast checks.** Run the tests you can reach while you work, `node --test tests/<file>`. In a Run, the Run checks the finished work itself and sends the builder back when it fails, so the builder does not run the same check by hand first. Work outside a Run ends with `scripts/check --reach`. The full check judges the Epic. Never copy `.code-review-graph/` into a test's folder: it is 192 MB.
- **Running another program from Python**: read `docs/conventions/running-other-tools.md` first.
- **Prefer real parts in a test.** A stand-in for `bd`, `archon` or `herdr` answers as the real one does, and lives in `tests/` once for all tests.
- **Plain voice** in every file, Bead and commit message.
- **This repo is public, and so is its history.** Commits carry GitHub's private address. Nothing of an employer's, and no person's name, address or private path, goes in a file, a commit's message or author, a branch or a pull request. A branch that ever held any is squashed before it is pushed or merged, and `tests/core-names.test.ts` looks for it.

## Beads and git

- `bd prime` when a session starts, unless pi did it for you, and `bd ready` for what can start. `bd edit` opens an editor and hangs: use `bd update` with flags.
- `bd update <id> --claim` before you start, `bd comments add` for evidence, `bd close <id> --reason "..."` when it is done and checked, and the Bead's id in the commit message.
- The Beads database is backed up to a private repo with `bd dolt push`, and stays private. `github.com/bradley-mankoff/factory-history` is frozen: push nothing there.
- `bd init` writes hooks for Claude Code into `.claude/settings.json`. Delete them: no session of the Factory runs there.
- `reference/` is copied evidence and no part of the Factory. Planning and engineering skills adapted from Matt Pocock's are the Factory's own now and do not follow his releases.

## Size

The Human wants the Factory lean, and named 5,000 lines as the target (2026-11-29). `scripts/size` counts what ships, says at its top what counts, and is the only place the number stands. Leave a file smaller than you found it when you can.
