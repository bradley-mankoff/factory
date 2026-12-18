---
description: Edit the chains file beside the pane, scoped to this pane unless asked for the Mac-wide file
argument-hint: "[--holistic]"
---
Edit the chains file with the Human, beside the current pane.

The person passed: "$ARGUMENTS".

1. Refuse to run in the person's own pi: when `PI_CODING_AGENT_DIR` is `~/.pi/agent`, stop and say the Factory never writes into the person's own pi, and run this only from a Project Manager pane or the orchestrator.
2. Pick the target. A *scoped* edit touches only this pane's file, `$PI_CHAINS_FILE`, which session start names as `$PI_CODING_AGENT_DIR/chains/<pane>.json`, so the edit reaches only this pane. A *holistic* edit touches the Mac-wide file, the path the Profile's `CHAINS` names (`~/.config/factory/chains.json` on this Mac), so one edit reaches every Project Manager at once. Scoped is the default in a Manager; the edit is holistic only when that text contains `--holistic`, which the future orchestrator uses, scoped otherwise. For a scoped edit, first make the pane's file its own copy: when `$PI_CHAINS_FILE` is missing, make its folder and copy the Mac-wide file into its place, so the pane starts from the shared routing and then diverges alone; when it exists, keep it. The Mac-wide file and every other pane are untouched.
3. Copy the target to a scratch file with `mktemp`, split the current pane to the right with `herdr pane split --direction right`, and open the scratch copy in micro in the new pane, the editor that opens in panes. The target stays untouched while the person edits, so nothing goes live before the gate passes. Tell the person to say done when finished editing.
4. When the person says done, run the save gate `~/.local/share/factory/bin/chains-gate <scratch copy>`: it parses the copy as JSON because checking JSON is mechanical, never a model call. When it exits nonzero, show its error and keep the editor open on the scratch copy; the target is unchanged, so the broken edit never goes live. When it exits 0, move the scratch copy onto the target, so a scoped save reaches only this pane and a holistic save reaches every Manager.
5. Role mistakes beyond JSON are left to pi-chains' own per-role fallback: one bad role falls back to its defaults while the rest keep working, so the gate never needs a schema.
6. Run `~/.local/share/factory/bin/refresh-models` before reporting the edit applied: it refreshes both Factory pi folders' model catalogs with the Factory's pi, so a model this edit names reaches the Runs' catalog at once rather than at the next hourly refresh, and it interrupts no running session (fac-as77.52).
7. Report the edit as saved and applied after one /reload, or in a new session: pi-chains reads the chains file once when the extension loads, so tell the person to run /reload after saving.
