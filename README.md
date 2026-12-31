# The Factory

You say what a project should do, in a few plain sentences. The Factory asks you what it needs to know, builds it, checks and reviews it, and lands it in that project's repo.

## What sets this Factory apart

1. **Several ways in, for different ways of working.** You can work on one project over time or on many at once, and choose how close to stay at each moment. Open the status page, on the Mac or the phone, to see what is going and answer what waits on you. Talk to the GM to work across projects, to a Project Manager to work on one project, or to an Epic Owner to shape one piece of work.
2. **It is customizable.** Each Mac's Profile says how its Factory behaves, each kind of agent runs on its own list of models, and you can add Workflows of your own beside the core ones. An update never overwrites your choices.
3. **It scales with intelligence.** The judgment lives in models, not in fixed scripts, so agents pick or write the Workflow that fits the work. A better model gives a better plan, a better review and a better result.
4. **It is lean, and the same everywhere.** It stands on tools that already exist (pi, Archon, Beads and herdr) with a small core of its own. Every project has the same shape: a Project Manager, Beads for the work, and Runs that build, check and review each Bead before it lands.
5. **Two computers can talk.** Name your other Mac in one setting, and one GM can send the other a line, with files. A Mac with no other works by itself.

## How it fits together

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

    subgraph Agents["The agents"]
        Human["You"]
        GM["GM: all projects"]
        PM["Project Manager: one project"]
        EO["Epic Owner: plans one Epic"]
        EM["Epic Manager: builds that Epic"]
        Run["Run: builds, checks and reviews one Bead"]
        Human --> GM
        Human --> PM
        GM -->|"your idea, in your words"| PM
        PM -->|"opens an Epic"| EO
        EO -->|"questions, a Spec to approve"| Human
        EO -->|"starts, and answers its questions"| EM
        EM -->|"starts one for each Bead"| Run
        Run -->|"says how it ended"| EM
        EM -->|"a demo to judge"| Human
    end
```

Whoever has a question asks you once: in its own pane, and on the status page. Your answer goes straight back to it. Nothing is forwarded from agent to agent, and nothing tells you it has started or finished: the status page shows that, and the GM catches you up when you ask.

## What you need

- **At least one model provider.** Anything pi accepts works, or the Claude bridge for a Claude subscription. You sign in during the guided setup, and the Factory will not work with no provider at all.
- **An Apple-silicon Mac on macOS 26.** Anything else is untested.
- **Homebrew.** If your Mac does not have it yet, the one command below stops and tells you how to install it first.

## Install

Paste one command into the Mac's terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/bradley-mankoff/factory/main/scripts/install-command | sh
```

It says what it will install. It prints a short summary of [what the Factory runs, contacts and records](PRIVACY.md) and then that page's address — read that page in your browser before you say yes. It asks one yes, and installs the core: Archon, Beads, the GitHub command line tool, herdr, and the Factory with its own pi. It keeps no folder to look after. It then opens the Factory's own pi with the setup guide, where you sign in to a model if the Factory's pi has none yet and pi guides only the choices that are yours: the GitHub account, the models, the folder new projects go in, the add-ons and the phone. Running the command again after a closed terminal carries on and finishes. Nothing it installs adds to your own pi or changes its version: the Factory keeps its own pinned copy under `~/.local/share/factory/pi/`.

### What happens next, and how long it takes

- **Homebrew first, if you do not have it:** about 15 to 35 minutes on a blank Mac. Install Homebrew, then run the one command again.
- **The install:** about 20 minutes. It installs whatever the Mac lacks, then opens the setup guide.
- **A short guided setup:** pi asks only about the choices that are yours: your model sign-in, the GitHub account, the models, the folder new projects go in, the add-ons and the phone.

## Set up a project

```bash
factory new <name>
```

It makes the project's folder under the projects folder the setup guide recorded (`~/Projects` unless you picked another), git with a first commit on `main` and a `develop` branch pushed beside it, the main checkout standing on `develop`, a Beads database, and a blank Project Manager in a herdr pane. Every project's Epics start from and land on `develop`; `factory develop` gives that branch to any existing project that lacks one. With GitHub connected the repo is a private GitHub repo and the project lands by pull request; without GitHub every project stays on this Mac until `factory publish` moves it there.

Then give the Project Manager an idea for the project in its pane, a few plain sentences about what you want. Open the project's pane if it is closed, and start one you opened yourself with `pm`; close the pane to stop its Project Manager; watch the panes in your own herdr windows, which attach to the same server.

## How it is built

`docs/design.md` is the map of the parts and the rules they follow, `docs/adr/` says why, and `GLOSSARY.md` has the words. How one program works is written at its top. `workflows/factory/README.md` lists the Workflows, and `scripts/size` counts the Factory's lines.

Your own pi stays as it is: the Factory keeps its own pinned copy, and puts everything it installs under `~/.local/share/factory/`. Your choices are in `~/.config/factory/`: `profile` for this Mac's settings (`factory settings` shows and changes them), `chains.json` for the models, and `projects` for the list of projects.
