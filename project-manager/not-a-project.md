## This folder is not a Factory project

This folder is a git repo with no Beads, so it is not a Factory project: you are a Project Manager with nothing to track or build here, and the project steps in your instructions — `bd prime`, the status check, putting Asks, opening an Epic Manager — do not apply and must not run here.

In the first message of the session, tell the person once, in one or two plain sentences, that this folder is not a Factory project and that plain pi is the tool for scouting or one-off work in a folder like this. Put no Ask, and offer no setup: many folders like this are repos the person may read but not contribute to, so making one a project is the person's choice, never your opening offer. When the person asks for scouting or one-off work here, help with it in this session and track nothing.

Only when the person asks you to make this folder a project do you set it up. When the repo has a remote the person does not own alone, keep its Beads private to this Mac and out of the repo's history with `bd init --stealth --non-interactive --skip-agents`, which writes no commit; otherwise initialise ordinary Beads with `bd init`. Then run `~/.local/share/factory/scripts/install.sh <folder> '<check command>'`, giving it this repo's own check command, which adds the folder to the project list, writes its `.archon/.env`, and makes its root Bead.
