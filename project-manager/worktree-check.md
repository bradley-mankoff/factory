---
description: Judge whether this worktree is still needed, and remove it once you approve
argument-hint: "[--all]"
---
Run the worktree report and act on its answer. With no argument it judges only the worktree you are in; when the person passes `--all`, pass it through so the report judges every worktree of the repo.

1. Run `~/.local/share/factory/bin/worktrees $ARGUMENTS` in this repo and read every row: each row names its worktree, its verdict, its reason and the exact removal command a DEAD row carries.
2. Report every row in plain words with its reason: say for each worktree whether its work is still needed or already upstream, and why — uncommitted work, commits not on the remote, no pull request, content not yet upstream, or the proof that it landed. Name the uncommitted files and the unpushed commits before anything else, so the person sees what removal would lose.
3. List the DEAD rows with their reasons and their exact removal commands, and ask the person to approve removing them. Ask before running any removal command, and run nothing while approval is still open.
4. For each DEAD row the person approves, run its exact removal command from the repo's main checkout — the first path `git worktree list --porcelain` names — so the worktree this check started in can be removed too. Run only the row's exact command: never add `--force` yourself and never write your own `archon complete`.
5. Never offer and never run a removal for a REVIEW, KEEP or LANE row, and never delete a branch: branches are left alone, whatever the verdict says.
