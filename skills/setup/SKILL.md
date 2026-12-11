---
name: setup
description: "Change the Factory's setup from any Project Manager pane: models through the Chains file, and every other guided choice through its setup command. Use when asked to change a model, or to revisit any choice the guided first run made."
---

Run this skill when the person wants to change how the Factory is set up, from any Project
Manager pane. The guided first run lives in SETUP.md, and each of its steps is one
`~/.local/share/factory/release/scripts/setup <step> --yes` command, run after the
person's yes. That installed copy is the Factory's own folder, so the command works on a
Mac that keeps no clone of the Factory's repo. Name the step that owns each choice, so a
change in any pane runs the same command the first run did. Never re-run a step unasked:
each Profile key carries a default, and an update never overwrites the Profile, so a change
touches only the key the person asked about.

## Models

Models live in the Chains file, `~/.config/factory/chains.json`: each role's ordered models
and thinking levels, the one place a model is changed. The six roles are the Project
Manager (`pm`, which plans the project and starts its Runs), the Epic Manager (`em`,
which builds one Epic, starting its Runs), the GM (`gm`, which looks after the whole
Mac: admin, the roadmap and questions about the Factory), the spec review, the work
agent and the Scout.

To show the person what each role runs on, run:

```bash
~/.local/share/factory/release/scripts/setup models --yes
```

It prints one line per role with its model and names the Chains file. To change a role,
run:

```bash
~/.local/share/factory/release/scripts/setup models --yes --edit
```

It opens that file; the change applies at the next install. In a Manager pane, `/chains`
edits the pane's own file instead, so the edit reaches only that pane, and `/chains
--holistic` edits the Mac-wide file, so one edit reaches every Project Manager.

Claude is used only on a Mac installed with --claude, through the Claude bridge, which
uses the Claude Code sign-in: run `claude auth login` once in a terminal. Without that
sign-in Claude is simply not used, and each role runs on the next model in its Chain,
with no other harm. With no sign-in at
all, the models step sends the person to pi's own `/login` first.

## The other choices

Each step runs through the installed setup command, after the person's yes:

- Connect GitHub and set the commit email: `~/.local/share/factory/release/scripts/setup github --yes`, or with
  `--email <address>` to commit with a real address after its warning. A skip leaves
  every project on this Mac, and `factory publish` later moves a local project to GitHub.
- Pick the folder new projects go in: `~/.local/share/factory/release/scripts/setup projects --yes [--path <folder>]`,
  `~/Projects` unless the person picks another.
- Tick the Factory's add-ons and the vetted extensions: `~/.local/share/factory/release/scripts/setup addons` shows the
  two lists, and `~/.local/share/factory/release/scripts/setup addons --yes` with `--on <name>` and `--off <name>`
  records the changes. Nothing outside the Factory installs unless the person ticks it.
- Reach the Factory from a phone: `~/.local/share/factory/release/scripts/setup phone --yes --heeler` sets up Heeler,
  and `--none` leaves the phone off.
