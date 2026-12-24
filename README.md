# The Factory

## What sets this Factory apart

1. **Several ways in, for different ways of working.** You can work over time on one project, or across many projects at once, and you choose how engaged to be at each moment. A GM sits over all your projects, a PM (Project Manager) leads each project, an Epic Owner plans each new Epic inside a project, and an EM builds that Epic under its Owner. Open the live page to see everything that waits on you across projects and what is in motion. Talk to the GM, who sits over all your projects (it starts at login, hears at once when a project runs out of work, catches you up in one report whenever you ask in any words, keeps the roadmap as one root Bead per project, dispatches work continually as core duty, changes priorities in words, does project admin, routes an idea that names no project to the right Manager, and approves a Spec under a grant you have given it), to work across projects, to a PM to work on one project, or to an EM to work on one Epic.
2. **It is customizable.** Each Mac's Profile says how its Factory behaves, each role runs on its own Chain of models, and you can add your own Workflows beside the core ones. One Mac's choices never overwrite another's.
3. **It scales with intelligence.** The judgment lives in models, not in fixed scripts, so agents write their own Archon Workflows for the work at hand instead of forcing every job through one hard-coded path. A stronger model gets a better Workflow, a better review, and a better result.
4. **It is lean but structured, predictable and consistent.** The Factory is built on tools that already exist — pi, Archon, Beads and herdr — with a small core of its own on top. Every project has the same shape: a PM, Beads for the work, and Runs that build, check and review each Bead before it lands.
5. **Two computers can talk GM to GM.** With one line in each Mac's Profile naming the other Mac's ssh host (`GM_PEER`), one GM runs `factory gm-send "<line>" [files...]` and the line reaches the other Mac's GM as a Notice, with any named files or folders landing in that Mac's Downloads and their exact paths listed in the Notice — nothing is typed into a pane, and nothing is sent when the other Mac is not ready. The link comes with the Factory; a Mac with no peer named works exactly as a single-Mac Factory does.

## How it fits together

One diagram, both views at once: the nesting of the tools, and the chain of agents.

```mermaid
flowchart TD
    subgraph Tools["The tools, nested"]
        Terminal["Terminal"]
        subgraph Herdr["herdr panes"]
            subgraph Pi["pi in each pane"]
                Beads["Beads"]
                Archon["Archon"]
            end
        end
        Terminal --> Herdr
    end

    subgraph Agents["The agents, nested"]
        Human["Human"]
        GM["GM — over all projects"]
        subgraph PMs["PMs — one per project"]
            PM["PM"]
            subgraph EOs["Epic Owners — one per new Epic"]
                EO["Epic Owner"]
                subgraph EMs["EMs — one per Epic"]
                    EM["EM"]
                end
            end
        end
        subgraph RunBox["Each EM's work"]
            Run["Archon Run"]
        end
        Human --> GM
        GM --> PM
        PM -->|"routes a new Idea, opens a new Epic"| EO
        EO -->|"starts below it"| EM
        EM -->|"starts"| Run
        Run -->|"Notice back"| EM
        EM -->|"Epic ready to land, Epic wrong or a question or clash, or Run ended without landing"| EO
        EO -->|"starts the final review, whose Notice that the Epic landed goes to the PM"| PM
        EO -->|"questions to the Human in its own pane"| Human
        EM -->|"demo gates to the Human in its own pane"| Human
        PM -->|"questions to the Human in its own pane"| Human
    end
```

A question is never forwarded from one tier to the next to be answered instead. Whoever asks a question — an Epic Owner for its Epic's planning, an EM only for a demo gate, or a PM for routing or promotion — writes it once on a Bead and shows it in full in its own pane, which goes blocked (fac-as77.81.7). You answer in any pane or on the live page in place, and the answer goes back to the one that asked — except a rejected gate whose Epic's Epic Owner is running, whose Notice goes to that Owner instead (fac-as77.81.4). An answered Ask stays on the lists until the Manager that asked marks it acted on with `factory acted <bead id>` (fac-as77.126.1, fac-as77.126.3): once that Manager has acted on the answer, it runs that command, which writes a dated `Acted on <the answer's date>'s answer, <now>` comment naming the answer acted on, takes the answered Ask off `factory asks`, and can close the Bead in the same step with `--close "<reason>"` or mark every waiting answer with `--all` when it has acted on each. The live page shows every open question where its project sits, so you see everything that waits on you across projects in one place without visiting panes. By default the GM is not woken for each new question: the one-line event waits quietly in its kept store for the one catch-up report it gives when you ask. The GM can order related questions there and decide one under a grant you have given it, and it points you to the page for what waits on you. In the Profile the new-question, stuck and reaching-main settings ship off and requests between Project Managers ship on. Turning a kind on sends its news to the GM again: a new question or a stuck project wakes it between your messages, and the other two kinds arrive with your next message. Each build Run otherwise ends with a Notice to its EM only, so the EM always knows how the work ended — except a gated Run the Human rejected whose Epic's Epic Owner is running, whose ending Notice goes to that Owner instead, so the EM hears nothing of the rejection until the Owner tells it the next step (fac-as77.81.4); and an EM tells its Epic Owner only when its Epic is ready to land, when the Epic itself is wrong or leaves a question or clash it cannot decide, or when a Bead's Run ended without landing — its PM instead for an Epic opened before Owners existed (fac-as77.81.7).

## What you need

- **At least one model provider.** Anything pi accepts works, or the Claude bridge for a Claude subscription. You sign in during the guided setup, and the Factory will not work with no provider at all.
- **An Apple-silicon Mac on macOS 26.** Anything else is untested.
- **Homebrew.** If your Mac does not have it yet, the one command below stops and tells you how to install it first.

## Install

Paste one command into the Mac's terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh
```

It says what it will install, asks one yes, and installs the core: Archon, Beads, the GitHub command line tool, herdr, and the Factory with its own pi. It keeps no folder to look after. It then opens the Factory's own pi with the setup guide, where you sign in to a model if the Factory's pi has none yet and pi guides only the choices that are yours: the GitHub account, the models, the folder new projects go in, the add-ons and the phone. Running the command again after a closed terminal carries on and finishes. Nothing it installs adds to your own pi or changes its version: the Factory keeps its own pinned copy under `~/.local/share/factory/pi/`.

### What happens next, and how long it takes

- **Homebrew first, if you do not have it:** about 15 to 35 minutes on a blank Mac. Install Homebrew, then run the one command again.
- **The install:** about 20 minutes. It installs whatever the Mac lacks, then opens the setup guide.
- **A short guided setup:** pi asks only about the choices that are yours — your model sign-in, the GitHub account, the models, the folder new projects go in, the add-ons and the phone.

## Set up a project

```bash
factory new <name>
```

It makes the project's folder under the projects folder the setup guide recorded (`~/Projects` unless you picked another), git on `main` with a first commit, a Beads database, and a blank Project Manager in a herdr pane. With GitHub connected the repo is a private GitHub repo and the project lands by pull request; without GitHub every project stays on this Mac until `factory publish` moves it there.

Then give the Project Manager an Idea for the project in its pane — a few plain sentences about what you want — or tell it to get the project to work. Open the project's pane if it is closed, and start one you opened yourself with `pm`; close the pane to stop its Project Manager; watch the panes in your own herdr windows, which attach to the same server.

## How the Factory is built

For people who want to know how it is built: the design detail that used to open this page sits here, below everything a stranger needs to start.

The Factory turns an Idea, a few plain sentences from the Human about what a project should do, into reviewed, merged code in that project's repo. It asks the Human only what the Human alone can answer: what the Idea means, and whether the result looks and feels right. The judgment lives in models, not in code: there is no poller and no dispatcher program.

The words used here (Human, Idea, Spec, Epic, Bead, Workflow, Run, Project Manager) are defined in `GLOSSARY.md`. The full design is the spec, `2026-10-16-factory-stack.md`.

### How it works

Two layers:

1. **A Project Manager** per project, a pi session in that project's herdr pane, routes each new Idea to an open Epic's Owner when that Epic covers it, else opens a new Epic with its own Epic Owner. That Owner grills the Human about the Idea, writes the Spec as an Epic in Beads, splits it into Beads, and starts the Epic's Epic Manager below it, which starts a Run for each Bead and decides nothing (fac-as77.81.7). When the Owner lands the Epic through the final review, `bin/finish` leaves that landed review's Notice in the Project Manager's pane whether or not the landing closed the Owner's tab, and the Project Manager finishes the steps the Notice names. For an Epic opened before Owners existed, which has no Owner, the Project Manager plans it itself. Their definitions are in `project-manager/`, and the skills the planners use are in `skills/`.
2. **Runs** of Archon Workflows do the work, each in its own git worktree: build, check, an adversarial review, land the work the way the Mac's Profile says, and tell the Manager that started it. The core Workflows are in `workflows/factory/` here, and `scripts/install.sh` copies them into the shared Workflow library in the Archon home, beside the person's own groups, which install never writes to.

The Human reaches the Factory by typing in a Project Manager's pane, and hears from the Manager that owns a question only when something needs the Human: a grilling round or Spec to review from an Epic Owner (or a Project Manager for an Epic with no Owner), a Decision, or a demo gate's check of taste and fit from an Epic Manager. What differs between the Macs, such as how Runs land, is in that Mac's Profile: `config/profile` is the one neutral example, and a Mac whose Profile chooses otherwise writes its own.

The Factory holds thirteen pi extensions of its own: `project-manager/status-check.ts`, the status check's two commands (fac-k10), `project-manager/blocked-mark.ts`, which raises pi's `herdr:blocked` event while its project has an open Ask, so herdr's own pi integration shows the pane blocked (fac-3mz.5, fac-3mz.9), `project-manager/notices.ts`, which reads a Manager's Notice file on a timer, keeps each Notice's status beside it, and delivers every Notice not yet acted on into its conversation, because the platform's change notification can go silent (fac-qpv.2.1, fac-8xl, fac-618), `project-manager/pane-name.ts`, which keeps the pane named `pm-<folder>` (fac-mfes.2), `project-manager/activity.ts`, which a Manager's session and every Run node load to append each turn to the session activity store (fac-0r6.5), `project-manager/scout-lookups.ts`, which holds a Scout to its required lookups (fac-60v.20.6), `project-manager/out-of-work.ts`, which tells the GM when a Project Manager's project runs out of work (fac-as77.31.6), `project-manager/ask-reminder.ts`, which sends a Manager back to put a question-only ending in as an Ask (fac-mre8.36) and adds a line naming `factory acted <bead id>` to a Manager's own close of a Bead still carrying an answered Ask (fac-as77.126.2), `project-manager/model-roles.ts`, which warns at a Manager's start and refuses its prompts while any Factory role has no model (fac-as77.29.3), `project-manager/flow-check-heartbeat.ts`, which every Run node loads to report a checked node's still-running Flow checks as activity, so Archon's idle watchdog does not kill a finished node for silence while its checks run (fac-as77.95), `project-manager/tool-result-cap.ts`, which a Manager's session and every Run node load, and which stores a text tool result over 4KB whole in scratch space outside the working tree and shows a preview inside 4KB holding its first and last lines, its byte size, line count and the stored file's path, so a failed result keeps its ending visible (fac-as77.130.1, fac-as77.130.2), `project-manager/tool-less-ember.ts`, which a Manager's session and every Run node load, and which gives a tool-less request to a muse-sdk Ember model one placeholder tool declaration, direct or routed through a Chain to Ember, so the Muse host serves it under contributor mode instead of refusing Ember (fac-as77.132.4, fac-as77.132.6), and `pi-agent/triage-tools.ts`, the watchdog triage agent's one extension, which bin/watchdog loads with `-e` when it starts that agent, so the agent runs with read access plus tell-pm and report-pm and never a building tool. When the Profile's `WATCHDOG` line holds `record`, its `tell_pm` and `report_pm` run neither program: each writes its Notice to `~/Library/Logs/factory/watchdog-evidence.jsonl` and reports success to the agent, so a record pass starts the triage agent as today and delivers nothing (fac-as77.104.5, fac-as77.139.7). Its entry carries the fault identity the watchdog named when it started the agent, so later passes tie the agent's Notice to the one standing fault; the evidence file is only ever appended to, and `~/Library/Logs/factory/watchdog-evidence-faults.json` beside it lists one entry per fault sighted at the gate by a record-only watchdog pass: its fault id, kind, pane or Run, project and Bead, when it was first and last seen and how many times it was sighted (the same kind on the same pane or Run within 60 minutes is the same entry; a later sighting, or the first after an acting pass, is a new one). It also depends on five pi packages, each in a repo of its own: pi-beads, pi-links, pi-chains, pi-flows and pi-bash-timeout (fac-qpv.8.1). Its web search comes from one npm package from another author, pi-web-access 0.48.0 (fac-691), and the Gemini bridge, @estebanforge/pi-antigravity-bridge 1.23.12 from another author too, reaches the person's Google AI plan through Google's own `agy` program and is installed in the Managers' pi folder only on a Mac that has agy, because inside a Run every agy command runs twice (fac-as77.98, fac-as77.99.1). Install puts pi-chains, pi-flows, pi-bash-timeout, pi-beads and pi-links in the Project Managers' own pi folder, `~/.local/share/factory/pm-agent`, with the Factory skills, the eleven Manager extensions and a link to the Profile's Chains, and pi-chains, pi-flows and pi-bash-timeout in the Factory's Run pi folder that every Run node loads. It writes nothing into the person's `~/.pi/agent`, and in `~/.agents/skills` only removes the retired code-review link an earlier install left (fac-0r6.3): a Mac whose Managers need another package names it in the Profile's `PM_PACKAGES`, a loose extension file in `PM_EXTENSIONS`, and a Run's in `RUN_PACKAGES` (fac-0r6.1, fac-amz.5). The shipped example is neutral and names none, so a stranger's Managers run on the core alone; links an earlier install left in `~/.agents/skills` to the Factory's skills stay, because that folder is the person's, and `pi-agent/README.md` says they can be removed by hand. pi-herdr-ding, the pane's turn sound, and pi-soft-delete, which keeps what a destructive shell command would throw away and then lets the command run, its archives under `~/.local/share/soft-delete/`, are the Human's own packages: install's own package lists name neither, a Manager or Run loads one only where the Profile's `PM_PACKAGES` or `RUN_PACKAGES` names it, and install writes nothing into herdr's settings, so his own pi keeps them as it had them (fac-o2r.1, fac-iaw.1, fac-iaw.3). It links the Manager folder's and the Run folder's `chains.json` to the Chains file the Profile names, gives the Manager folder a link to the person's pi login rather than a copy, and gives `project-manager/start` the two settings that are read from the environment — the Project Manager's Notice file, which the Notices extension reads as `FACTORY_NOTICES_FILE`, and the board's port, which pi-links reads as `BEADS_BOARD_PORT`.

### How the install lays itself out

It follows the Mac's Profile, `~/.config/factory/profile`: the install ships the neutral example when that file is missing and never overwrites it, and a Mac whose Profile chooses otherwise puts its own file in place before its first install. This puts the Factory's installed files under one root, `~/.local/share/factory/` (except Archon's home, which the Profile names): the Project Manager's definition, its skills and the glossary there, the pi packages the Factory depends on, the archon wrapper for the Profile's Archon home in the `commands/` folder under that root linked to `~/.local/bin/archon`, both Factory pi folders there, the Run folder `pi-agent/` and the Managers' folder `pm-agent/`, and herdr's default server as the launchd job `factory.herdr`. The settings a person edits are in `~/.config/factory/`: `profile` (this Mac's Profile: how Runs land, the protected targets, the Chains file, the Archon home and the Workflow library, and the Project Manager's Chain), `chains.json` (the Chains: each role's ordered models and thinking levels; install ships no models, writing it blank the first time and never overwriting it, and `scripts/setup models` asks for each role's models) and `projects`, the list of Factory projects. Running the command again after a closed terminal carries on and finishes; a second run once the choices are done changes nothing.

It installs the versions of Archon (with its pi provider) and the Factory's own pi together, with the Claude bridge added only on a Mac installed with --claude; the pi the person runs is never installed over or upgraded. It needs only what a blank Mac has, plus Homebrew once the person has it: the JavaScript runtime comes through Homebrew where the Mac lacks it.

## Size

The Factory is lean, and its count covers only lines that are not core pi, core Archon, core Beads, core herdr or any other tool the Factory uses, and that the Factory needs in order to work (the Human, 2026-11-29). It counts what `scripts/install.sh` copies or links into place, and what those files run, minus comments, docstrings and blank lines. Material internal to building, debugging, maintaining and shipping the Factory never ships to someone who pulls it, so it never counts: the spec, `AGENTS.md`, the READMEs other than `workflows/factory/README.md`, the `Makefile`, `.gitignore`, `docs/`, `map/`, `scripts/size` and `scripts/check`. Core pi, core Archon, core Beads and core herdr are used, not maintained, and never count, nor do conveniences the Factory merely uses: the menu bar apps, the herdr plugins, micro, the markdown preview viewer and the terminal click and paste conveniences. Nothing enforces a line target. This section holds no number, because a stored count went stale with every Run and parallel Runs collided rewriting it (2026-11-08); the command from `AGENTS.md` gives today's count, and the Factory map's core view draws the same count:

```bash
scripts/size
```
