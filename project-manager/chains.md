---
description: Edit the chains file beside the pane, scoped to this Manager unless asked for the Mac-wide file
argument-hint: "[--holistic]"
---
Edit the chains file with the Human, beside the current pane.

1. Refuse to run in the person's own pi: when `PI_CODING_AGENT_DIR` is `~/.pi/agent`, stop and say the Factory never writes into the person's own pi, and run this only from a Project Manager pane or the orchestrator.
2. Pick the target. A *scoped* edit touches only this Manager's file, `$PI_CODING_AGENT_DIR/chains.json`, so the edit reaches this Manager alone. A *holistic* edit touches the Mac-wide file, the path the Profile's `CHAINS` names (`~/.config/factory/chains.json` on this Mac), so one edit reaches every Project Manager at once. Scoped is the default in a Manager; holistic is only when the person passes `--holistic`, which the future orchestrator uses.
3. Split the current pane to the right with `herdr pane split --direction right`, and open the target file in micro in the new pane, the editor that opens in panes.
4. On save, run the save gate `~/.local/share/factory/bin/chains-gate <file>`: it parses the file as JSON because checking JSON is mechanical, never a model call. When it exits nonzero, show its error, refuse the save, and keep the editor open. When it exits 0, the valid file saves.
5. Role mistakes beyond JSON are left to pi-chains' own per-role fallback: one bad role falls back to its defaults while the rest keep working, so the gate never needs a schema.
6. Report the edit as saved and live on the next request, with no reload step: pi-chains reads the file fresh on every request.
