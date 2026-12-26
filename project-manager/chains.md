---
description: Change which models this pane runs on, or with --holistic every Manager on this Mac
argument-hint: "[--holistic]"
---
Change the Chains with the Human, in an editor beside this pane. He passed: "$ARGUMENTS".

1. **Which file.** Without `--holistic` it is this pane's own, `$PI_CHAINS_FILE`. With it, the whole Mac's: the path the Profile's `CHAINS` names, `~/.config/factory/chains.json` unless changed. In the person's own pi, where `PI_CODING_AGENT_DIR` is `~/.pi/agent`, stop: the Factory never writes there.
2. **Edit a copy.** Copy the file with `mktemp`. When this pane has none yet, copy the Mac's and do not create this pane's until the save, so that an edit he gives up leaves the pane following the Mac's. Split this pane with `herdr pane split --direction right`, open the copy there in `micro`, and ask him to say when he is done.
3. **Save.** Run `~/.local/share/factory/bin/chains-gate <copy>`. When it refuses, show its error and leave the editor open. When it passes, move the copy onto the file, making its folder if need be.
4. Run `~/.local/share/factory/bin/refresh-models`, so that Runs know a model he named, and ask him to type `/reload` here.
