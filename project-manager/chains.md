---
description: Edit the chains file beside the pane, scoped to this Manager unless asked for the Mac-wide file
argument-hint: "[--holistic]"
---
Edit the chains file with the Human, beside the current pane.

1. Refuse to run in the person's own pi: when `PI_CODING_AGENT_DIR` is `~/.pi/agent`, stop and say the Factory never writes into the person's own pi, and run this only from a Project Manager pane or the orchestrator.
2. Pick the target. A *scoped* edit touches only this Manager's file, `$PI_CODING_AGENT_DIR/chains.json`, so the edit reaches this Manager alone. A *holistic* edit touches the Mac-wide file, the path the Profile's `CHAINS` names (`~/.config/factory/chains.json` on this Mac), so one edit reaches every Project Manager at once. Scoped is the default in a Manager; holistic is only when the person passes `--holistic`, which the future orchestrator uses. For a scoped edit, first make the Manager's file its own copy: when `$PI_CODING_AGENT_DIR/chains.json` is missing or a link, remove the link when one is there and copy the Mac-wide file into its place, so the link install made is broken before anything opens and the edit can only reach this Manager.
3. Copy the target to a scratch file with `mktemp`, split the current pane to the right with `herdr pane split --direction right`, and open the scratch copy in micro in the new pane, the editor that opens in panes. The target stays untouched while the person edits, so nothing goes live before the gate passes. Tell the person to say done when finished editing.
4. When the person says done, run the save gate `~/.local/share/factory/bin/chains-gate <scratch copy>`: it parses the copy as JSON because checking JSON is mechanical, never a model call. When it exits nonzero, show its error and keep the editor open on the scratch copy; the target is unchanged, so the broken edit never goes live. When it exits 0, move the scratch copy onto the target, which replaces the target itself including any link, so a scoped save reaches this Manager alone and a holistic save reaches every Manager.
5. Role mistakes beyond JSON are left to pi-chains' own per-role fallback: one bad role falls back to its defaults while the rest keep working, so the gate never needs a schema.
6. Report the edit as saved and live on the next request, with no reload step: pi-chains reads the file fresh on every request.
