# The Factory

The Factory turns an Idea, a few plain sentences from the Human about what a project should do, into reviewed, merged code in that project's repo. It asks the Human only what the Human alone can answer: what the Idea means, and whether the result looks and feels right. The judgment lives in models, not in code: there is no poller and no dispatcher program.

The words used here (Human, Idea, Spec, Epic, Bead, Workflow, Run, Project Manager, FactoryClaw) are defined in `GLOSSARY.md`. The full design is the spec, `2026-10-16-factory-stack.md`.

## How it works

Three layers:

1. **FactoryClaw**, an OpenClaw agent the Human talks to on Telegram, carries messages between the Human and the Project Managers. Its routing and skills are in `factoryclaw/`.
2. **A Project Manager** per project, a pi session in that project's herdr pane, grills the Human about the Idea, writes the Spec as an Epic in Beads, splits it into Beads, and starts a Run for each one. Its definition is in `project-manager/`, and the skills it uses are in `skills/`.
3. **Runs** of Archon Workflows do the work, each in its own git worktree: build, check, an adversarial review, land the work the way the Mac's Profile says, and tell the Project Manager. The core Workflows are in `workflows/factory/` here, and `scripts/install.sh` copies them into the shared Workflow library in the Archon home, beside the person's own groups, which install never writes to.

The Human reaches the Factory only through FactoryClaw or by typing in a Project Manager's pane, and hears from it only when something needs the Human: a grilling round, a Spec to review, a Decision, or a check of taste and fit. What differs between the Macs, such as the outer layer and how Runs land, is in that Mac's Profile: `config/profile` is the one example, the personal Mac's, and a Mac whose Profile chooses otherwise writes its own.

The Factory holds four pi extensions of its own: `project-manager/status-check.ts`, the status check's two commands (fac-k10), `project-manager/blocked-mark.ts`, which raises pi's `herdr:blocked` event while its project has an open Ask, so herdr's own pi integration shows the pane blocked (fac-3mz.5, fac-3mz.9), and `project-manager/notices.ts`, which reads a Project Manager's Notice file on a timer, keeps each Notice's status beside it, and delivers every Notice not yet acted on into its conversation, because the platform's change notification can go silent (fac-qpv.2.1, fac-8xl, fac-618), all three loaded only by a Project Manager, and `project-manager/activity.ts`, which a Manager's session and every Run node load to append each turn to the session activity store (fac-0r6.5). It also depends on five pi packages, each in a repo of its own: pi-beads, pi-links, pi-chains, pi-flows and pi-bash-timeout (fac-qpv.8.1). Its web search comes from one npm package from another author, pi-web-access 0.48.0 (fac-691). install puts pi-chains, pi-flows, pi-bash-timeout, pi-beads and pi-links in the Project Managers' own pi folder, `~/.local/share/factory/pm-agent`, with the Factory skills, the four Manager extensions and a link to the Profile's Chains, and pi-chains, pi-flows and pi-bash-timeout in the Factory's Run pi folder that every Run node loads. It writes nothing into the person's `~/.pi/agent`, and in `~/.agents/skills` only removes the retired code-review link an earlier install left (fac-0r6.3): a Mac whose Managers need another package names it in the Profile's `PM_PACKAGES`, a loose extension file in `PM_EXTENSIONS`, and a Run's in `RUN_PACKAGES` (fac-0r6.1). The example Profile, which is the personal Mac's, names each package and extension file his own Managers loaded, so the move to `pm-agent/` takes nothing from him; links an earlier install left in `~/.agents/skills` to the Factory's skills stay, because that folder is the person's, and `pi-agent/README.md` says they can be removed by hand. pi-herdr-ding, the pane's turn sound, and pi-soft-delete, which keeps what a destructive shell command would throw away and then lets the command run, its archives under `~/.local/share/soft-delete/`, are the Human's own packages: install's own package lists name neither, a Manager or Run loads one only where the Profile's `PM_PACKAGES` or `RUN_PACKAGES` names it, and install writes nothing into herdr's settings, so his own pi keeps them as it had them (fac-o2r.1, fac-iaw.1, fac-iaw.3). It links the Manager folder's and the Run folder's `chains.json` to the Chains file the Profile names, gives the Manager folder a link to the person's pi login rather than a copy, and gives `project-manager/start` the two settings that are read from the environment — the Project Manager's Notice file, which the Notices extension reads as `FACTORY_NOTICES_FILE`, and the board's port, which pi-links reads as `BEADS_BOARD_PORT`.

## Install

A newcomer asks pi, in loose words, to set the Factory up, and the agent follows `SETUP.md`:
it installs Archon, Beads, the GitHub command line tool and herdr, one at a time, each after
a line on why the Factory uses it and the person's yes, offers to connect GitHub in the
browser with a skip that leaves every project on the Mac until they connect, and then
installs the Factory itself. It then sets the model roles, sends a person with no model
sign-in to pi's own `/login` and points them at the Chains file, picks the folder new projects
go in with `~/Projects` suggested, shows the Factory's own add-ons ticked and the vetted
extensions unticked, and offers Heeler with a reason and a yes, leaving the phone off on a no
and Telegram only when the person asks for it. A no stops the run and leaves the Mac as it was.
Each step is a command of its own,
`scripts/setup <archon|beads|gh|github|herdr|factory|models|projects|addons|phone>`, which
prints the same line or its lists and changes only after the yes; connecting is
`scripts/setup github --yes`, or `--skip`, and it sets the commit name and email from the
GitHub account, the private noreply address unless the person types a real one and is warned.
Nothing in setup adds to the person's own pi or changes its version: the Factory keeps its own
pinned copy under `~/.local/share/factory/pi/`.

```bash
scripts/install.sh
```

It follows the Mac's Profile, `~/.config/factory/profile`: install ships `config/profile`, the one example, which is the personal Mac's, when that file is missing and never overwrites it, and a Mac whose Profile chooses otherwise puts its own file in place before its first install. This puts the Factory's installed files under one root, `~/.local/share/factory/` (except Archon's home, which the Profile names): it copies the Project Manager's definition, its skills and `GLOSSARY.md` there, installs the pi packages the Factory depends on, writes the archon wrapper for the Profile's Archon home into the `commands/` folder under that root and links it to `~/.local/bin/archon`, sets up both Factory pi folders there, the Run folder `pi-agent/` and the Managers' folder `pm-agent/` (`pi-agent/README.md` explains them), starts herdr's default server as the launchd job `factory.herdr`, and, with the example Profile's outer layer, installs FactoryClaw's files into `~/.openclaw/workspace-factoryclaw/` with an exec allowlist of the four commands it runs. A Mac whose Profile chooses no outer layer gets no FactoryClaw or OpenClaw file, and install puts Archon's home and the Workflow library where that Profile names them. It also builds the Factory map, `~/.local/share/factory/map.html`: a collapsible page, opened in any browser, of every folder and file on this Mac that makes up or serves the Factory, built from `map/paths.txt`. The settings a person edits are in `~/.config/factory/`: `profile` (this Mac's Profile: how Runs land, the protected targets, the outer layer, the workspace shape, the Chains file, the Archon home and the Workflow library, and the Project Manager's Chain and FactoryClaw's model), `chains.json` (the Chains: each role's ordered models and thinking levels, copied from `config/chains.json` to the path the Profile names the first time and never overwritten) and `projects`, the list of Factory projects, each set up again on every run. Archon's tiers and @aliases are set to those Chain roles by `bin/archon-roles` on every install. Run it again after changing anything in this repo; a second run changes nothing.

It installs the versions of Archon (with its pi provider), the Factory's own pi and pi-claude-bridge written at its top, which are upgraded together; the pi the person runs is never installed over or upgraded. It needs npm and curl, and `scripts/setup` installs the core it needs, herdr, `bd` and `gh`, each after a yes. On the personal Mac it also needs OpenClaw with the FactoryClaw agent, and FactoryClaw must have had one Telegram chat with the Human; a Mac whose Profile chooses no outer layer needs neither.

## Set up a project

```bash
scripts/install.sh <path to the project's repo> "<its check command>"
```

The repo needs git, a GitHub remote and Beads (`bd init --role maintainer`: `bd` infers `contributor` in a fork, then reads the empty contributor planning store instead of the repo's own Beads). Setup writes the role into the repo's git config as well, so install repairs a fork whose Beads came from `bd init` without the flag, the next time it sets that project up (fac-3zx). This writes its uncommitted `.archon/.env` (the Factory's pi folder, the Project Manager's pane name, FactoryClaw's Telegram chat, the check command and the identity its Runs commit as), trusts the repo in the Factory's pi folder, and adds it to `~/.config/factory/projects` and to FactoryClaw's list of projects. The check command is needed the first time only.

Then send FactoryClaw an Idea for the project, or tell it to get the project to work; "stop <project>" stops its Project Manager. FactoryClaw opens the project's pane if it is closed, and finds one you opened yourself with `pm`; watch the panes in your own herdr windows, which attach to the same server.

## Size

The whole Factory stays under 5,000 lines, and the count covers only lines that are not core pi, core Archon, core Beads, core herdr or any other tool the Factory uses, and that the Factory needs in order to work (the Human, 2026-11-29). It counts what `scripts/install.sh` copies or links into place, and what those files run, minus comments, docstrings and blank lines. Material internal to building, debugging, maintaining and shipping the Factory never ships to someone who pulls it, so it never counts: the spec, `AGENTS.md`, the READMEs other than `workflows/factory/README.md`, the `Makefile`, `.gitignore`, `docs/`, `map/`, `scripts/size` and `scripts/check`. Core pi, core Archon, core Beads and core herdr are used, not maintained, and never count, nor do conveniences the Factory merely uses: the menu bar apps, the herdr plugins, micro, the markdown preview viewer and the terminal click and paste conveniences. Nothing enforces it. This section holds no number, because a stored count went stale with every Run and parallel Runs collided rewriting it (2026-11-08); the command from `AGENTS.md` gives today's count, and the Factory map's core view draws the same count:

```bash
scripts/size
```
