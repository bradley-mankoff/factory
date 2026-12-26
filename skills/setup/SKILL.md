---
name: setup
description: "Change how the Factory is set up: which models each role runs on, the GitHub account, the projects folder, the add-ons and the phone. Use when asked to change a model, or to revisit a choice the guided first run made."
---

Each choice is one step of the installed setup command, run after the person's yes and only for what he asked about:

```bash
~/.local/share/factory/release/scripts/setup <step> --yes
```

An update never overwrites his choices, so no step has to be run again.

## Models

Which models a role runs on is its Chain, in `~/.config/factory/chains.json`. The roles and what each does: `setup models` without `--yes` lists them.

- **In a Manager's pane** `/chains` changes them for that pane alone, and `/chains --holistic` for the whole Mac.
- **From a terminal**, or while a role without a model blocks every Manager: `setup models --yes`, with one answer a role on its standard input, its models separated by commas, or let him answer at its prompts. It offers only models this Mac is signed in to. `--edit` asks again for every role and then opens the file.

Say before he answers that an answer replaces that role's whole Chain, so he names every model he wants there, the ones to fall back on included, and that a blank keeps it as it is.

Claude runs only on a Mac installed with `--claude`, and uses the Claude Code sign-in (`claude auth login`, once). Never name pi's own `anthropic/` models: Anthropic can bill those as extra usage. Without any sign-in the step sends him to pi's `/login` first.

## The rest

- **GitHub** and the address commits carry: `setup github --yes`, with `--email <address>` for a real one, which it warns about. Without GitHub every project stays on this Mac, and `factory publish <name>` moves one later.
- **Where new projects go**: `setup projects --yes --path <folder>`.
- **Add-ons**: `setup addons` shows both lists, and `setup addons --yes` with `--on <name>` or `--off <name>` changes them. They take effect at the next install: `~/.local/share/factory/release/scripts/install.sh`.
- **The phone**: `setup phone --yes --heeler`, or `--none`.
- **Everything else** about this Mac: `factory settings`.
