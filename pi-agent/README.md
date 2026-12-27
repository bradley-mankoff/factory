# The two pi folders

The Factory's agents never load the person's own `~/.pi/agent`. `scripts/install.sh` sets up two folders of the Factory's, says at each step why, and merges into them what this folder holds. Nothing secret stands here.

- **Runs** use `~/.local/share/factory/pi-agent/`. Each project's `.archon/.env` names it as `PI_CODING_AGENT_DIR`, which Archon reads once when it starts. Runs run on the pi that Archon bundles (the build set).
- **Managers** use `~/.local/share/factory/pm-agent/`, which `project-manager/start` names. They run on the Factory's own, newer pi (the Manager set).

Both sets are pinned at the top of `scripts/install.sh`.

| Here | Becomes |
|---|---|
| `settings.json` | the thinking levels both start from; `project-manager/agent-settings.json` adds the Managers' own. Neither names packages: the one list in `bin/factory_core/addons.py` does, and install writes each folder's package list from it |
| `claude-bridge.json` | the Claude bridge's settings, on a Mac that chose Claude (`--claude`, kept as `CLAUDE=yes` in its Profile). Claude Code's own opening prompt is off, so pi's prompt is all a model gets |
| `antigravity-bridge.json` | the Gemini bridge's settings, for Managers alone, on a Mac with Google's `agy`. In a Run every `agy` command would run twice |
| `agents/` | the Scout and the Spec checker, which a Manager sends |

Install adds, in both, links to the Chains file and to the person's own `auth.json`: a link and not a copy, because a second refresh token would make the other one stale. An expired login is renewed by the person with `/login` in his own pi.

A Mac adds add-ons of its own through the one `ADDONS` setting in its Profile: one add-on on each line, its source then the pis that load it (`managers`, `runs`, `person`). A local package folder is installed as pi install takes it; an extension file is linked into each named folder's `extensions/`. None is part of the core, and install writes nothing into the person's own pi.

## Worth knowing

- Every agent in a Run loads `AGENTS.md` from this folder and from every folder above the worktree, so what the person writes in his home folder reaches each of them.
- Extensions are on or off for a whole step of a Workflow, with `pi: {enableExtensions: false}`, and cannot be listed. One meant for some steps looks for a marker in the prompt, as pi-flows does.
- The extensions the Factory writes itself are in `project-manager/`, each with its reasons at its top. Install links each into the folder it is for, some into both, and takes away the link of one that was renamed or dropped.
- Name no `xai/` model for Runs until it has been tried again: Archon's pi could not refresh that login when last tested, under Archon 0.12.1.
- The Claude bridge is the Factory's fork of `elidickinson/pi-claude-bridge`, because Archon's compiled program cannot find Claude's SDK by its name. Go back to the original once upstream issue 308 is settled.

A probe that prints which logins the Runs have, and no secret:

```bash
python3 -c 'import json,os; d=json.load(open(os.path.expanduser("~/.local/share/factory/pi-agent/auth.json"))); print({k: v.get("type") for k, v in d.items()})'
```
