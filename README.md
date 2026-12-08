# The Factory

The Factory turns an Idea, a few plain sentences from the Human about what a project should do, into reviewed, merged code in that project's repo. It asks the Human only what the Human alone can answer: what the Idea means, and whether the result looks and feels right. The judgment lives in models, not in code: there is no poller and no dispatcher program.

The words used here (Human, Idea, Spec, Epic, Bead, Workflow, Run, Project Manager) are defined in `GLOSSARY.md`. The full design is the spec, `2026-10-16-factory-stack.md`.

## How it works

Two layers:

1. **A Project Manager** per project, a pi session in that project's herdr pane, grills the Human about the Idea, writes the Spec as an Epic in Beads, splits it into Beads, and starts a Run for each one. Its definition is in `project-manager/`, and the skills it uses are in `skills/`.
2. **Runs** of Archon Workflows do the work, each in its own git worktree: build, check, an adversarial review, land the work the way the Mac's Profile says, and tell the Project Manager. The core Workflows are in `workflows/factory/` here, and `scripts/install.sh` copies them into the shared Workflow library in the Archon home, beside the person's own groups, which install never writes to.

The Human reaches the Factory by typing in a Project Manager's pane, and hears from it only when something needs the Human: a grilling round, a Spec to review, a Decision, or a check of taste and fit. What differs between the Macs, such as how Runs land, is in that Mac's Profile: `config/profile` is the one neutral example, and a Mac whose Profile chooses otherwise writes its own.

The Factory holds four pi extensions of its own: `project-manager/status-check.ts`, the status check's two commands (fac-k10), `project-manager/blocked-mark.ts`, which raises pi's `herdr:blocked` event while its project has an open Ask, so herdr's own pi integration shows the pane blocked (fac-3mz.5, fac-3mz.9), and `project-manager/notices.ts`, which reads a Project Manager's Notice file on a timer, keeps each Notice's status beside it, and delivers every Notice not yet acted on into its conversation, because the platform's change notification can go silent (fac-qpv.2.1, fac-8xl, fac-618), all three loaded only by a Project Manager, and `project-manager/activity.ts`, which a Manager's session and every Run node load to append each turn to the session activity store (fac-0r6.5). It also depends on five pi packages, each in a repo of its own: pi-beads, pi-links, pi-chains, pi-flows and pi-bash-timeout (fac-qpv.8.1). Its web search comes from one npm package from another author, pi-web-access 0.48.0 (fac-691). install puts pi-chains, pi-flows, pi-bash-timeout, pi-beads and pi-links in the Project Managers' own pi folder, `~/.local/share/factory/pm-agent`, with the Factory skills, the four Manager extensions and a link to the Profile's Chains, and pi-chains, pi-flows and pi-bash-timeout in the Factory's Run pi folder that every Run node loads. It writes nothing into the person's `~/.pi/agent`, and in `~/.agents/skills` only removes the retired code-review link an earlier install left (fac-0r6.3): a Mac whose Managers need another package names it in the Profile's `PM_PACKAGES`, a loose extension file in `PM_EXTENSIONS`, and a Run's in `RUN_PACKAGES` (fac-0r6.1, fac-amz.5). The shipped example is neutral and names none, so a stranger's Managers run on the core alone; links an earlier install left in `~/.agents/skills` to the Factory's skills stay, because that folder is the person's, and `pi-agent/README.md` says they can be removed by hand. pi-herdr-ding, the pane's turn sound, and pi-soft-delete, which keeps what a destructive shell command would throw away and then lets the command run, its archives under `~/.local/share/soft-delete/`, are the Human's own packages: install's own package lists name neither, a Manager or Run loads one only where the Profile's `PM_PACKAGES` or `RUN_PACKAGES` names it, and install writes nothing into herdr's settings, so his own pi keeps them as it had them (fac-o2r.1, fac-iaw.1, fac-iaw.3). It links the Manager folder's and the Run folder's `chains.json` to the Chains file the Profile names, gives the Manager folder a link to the person's pi login rather than a copy, and gives `project-manager/start` the two settings that are read from the environment — the Project Manager's Notice file, which the Notices extension reads as `FACTORY_NOTICES_FILE`, and the board's port, which pi-links reads as `BEADS_BOARD_PORT`.

## Install

Paste one command into the Mac's terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh
```

It says what it will install, asks one yes, and installs the core: Archon, Beads, the
GitHub command line tool, herdr, and the Factory with its own pi. It keeps no folder
to look after. It then opens the Factory's own pi with the setup guide, where you sign
in to a model if the Factory's pi has none yet and pi guides only the choices that are
yours: the GitHub account, the models, the folder new projects go in, the add-ons and
the phone. Running the command again after a closed terminal carries on and finishes.
Nothing it installs adds to your own pi or changes its version: the Factory keeps its own
pinned copy under `~/.local/share/factory/pi/`.

It follows the Mac's Profile, `~/.config/factory/profile`: the install ships the neutral example when that file is missing and never overwrites it, and a Mac whose Profile chooses otherwise puts its own file in place before its first install. This puts the Factory's installed files under one root, `~/.local/share/factory/` (except Archon's home, which the Profile names): the Project Manager's definition, its skills and the glossary there, the pi packages the Factory depends on, the archon wrapper for the Profile's Archon home in the `commands/` folder under that root linked to `~/.local/bin/archon`, both Factory pi folders there, the Run folder `pi-agent/` and the Managers' folder `pm-agent/`, and herdr's default server as the launchd job `factory.herdr`. The settings a person edits are in `~/.config/factory/`: `profile` (this Mac's Profile: how Runs land, the protected targets, the workspace shape, the Chains file, the Archon home and the Workflow library, and the Project Manager's Chain), `chains.json` (the Chains: each role's ordered models and thinking levels, copied to the path the Profile names the first time and never overwritten) and `projects`, the list of Factory projects. Running the command again after a closed terminal carries on and finishes; a second run once the choices are done changes nothing.

It installs the versions of Archon (with its pi provider), the Factory's own pi and the Claude bridge together; the pi the person runs is never installed over or upgraded. It needs only what a blank Mac has, plus Homebrew once the person has it: the JavaScript runtime comes through Homebrew where the Mac lacks it.

## Set up a project

```bash
factory new <name>
```

It makes the project's folder under the projects folder the setup guide recorded (`~/Projects` unless the person picked another), git on `main` with a first commit, a Beads database, and a blank Project Manager in a herdr pane. With GitHub connected the repo is a private GitHub repo and the project lands by pull request; without GitHub every project stays on this Mac until `factory publish` moves it there.

Then give the Project Manager an Idea for the project in its pane, or tell it to get the project to work. Open the project's pane if it is closed, and start one you opened yourself with `pm`; close the pane to stop its Project Manager; watch the panes in your own herdr windows, which attach to the same server.

## Size

The whole Factory stays under 5,000 lines, and the count covers only lines that are not core pi, core Archon, core Beads, core herdr or any other tool the Factory uses, and that the Factory needs in order to work (the Human, 2026-11-29). It counts what `scripts/install.sh` copies or links into place, and what those files run, minus comments, docstrings and blank lines. Material internal to building, debugging, maintaining and shipping the Factory never ships to someone who pulls it, so it never counts: the spec, `AGENTS.md`, the READMEs other than `workflows/factory/README.md`, the `Makefile`, `.gitignore`, `docs/`, `map/`, `scripts/size` and `scripts/check`. Core pi, core Archon, core Beads and core herdr are used, not maintained, and never count, nor do conveniences the Factory merely uses: the menu bar apps, the herdr plugins, micro, the markdown preview viewer and the terminal click and paste conveniences. Nothing enforces it. This section holds no number, because a stored count went stale with every Run and parallel Runs collided rewriting it (2026-11-08); the command from `AGENTS.md` gives today's count, and the Factory map's core view draws the same count:

```bash
scripts/size
```
