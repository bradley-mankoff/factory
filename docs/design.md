# How the Factory is built

The Factory turns an Idea, a few plain sentences about what a project should do, into reviewed, landed code in that project's repo. It asks its Human only what he alone can answer: what the Idea means, and whether the result looks and feels right.

This page is the map: which part owns what, and the rules the parts follow. How one part works is written at the top of the program that does it, and why a choice was made is in `docs/adr/`. Words are in `GLOSSARY.md`.

It is made for one person on one computer. A second Mac named by `GM_PEER` receives a Factory release when develop moves onto main, can send its GM a line, and `factory live` reads its Factory version record over ssh; the two Macs otherwise share nothing.

## Who decides what

| Agent | One for each | Decides | Asks the Human |
|---|---|---|---|
| GM | Mac | where an idea without a project goes | before it makes a new project |
| Project Manager | project | which Epic an Idea belongs to, whose plan holds when two Epic Managers cannot agree | an Epic's level, to move develop onto main, and which of two such plans holds where he would notice the difference |
| Epic Manager | Epic | the Spec, its Beads, the landing | an Epic's level, the grilling, the Spec, a Decision |
| Agents in a Run | step of a Workflow | the work, or the verdict of a review | whether a demo looks and feels right, where the Bead carries the demo label |

A question goes from the agent that has it to the one that can answer it, once. Nobody passes it along.

## An Idea's way through

1. The Project Manager gives the Idea to the Epic Manager of the Epic that covers it, or opens a new Epic with `em <epic id>`.
2. The Epic Manager grills the Human and writes the Spec into the Epic. A fresh agent, the Spec checker, reads every Spec before it is approved, by the Human or by the Epic Manager as `SPEC_REVIEW` says. Then the Epic Manager splits it into Beads and starts the building with `factory build <epic id>`.
3. The building program starts one Run for each ready Bead. Each Run has its own worktree, cut from the Epic's branch.
4. The Run builds, checks and reviews once in a fresh session (does it do what the Bead asked and keep the project's written rules). The builder then mends any small things that review listed, in one more pass with no review after it. The Run then runs the project's Bead check on the finished tree, or its full check where it names none, and lands on the Epic's branch. A Bead labelled `demo` also makes a demo and waits for the Human's yes.
5. When every Bead is done the program starts the final review, which runs as a build one level up, in up to three rounds inside one Run: a fresh builder repairs what the round before found (from the second round on), one reviewer, who only reads, judges the whole Epic as one change, a fresh builder mends any small things it lists, the full check runs on the commit that would land, and the round is settled. A refusal or a failed full check goes to the next round's builder; what still stands after the third round, or a finding that would change the Spec or a Bead, goes to the Epic Manager with nothing landed. On an approval and a passed check the Epic lands on the project's landing branch.
6. The Project Manager moves develop onto main on the Human's word.

## Where each fact lives

Each fact has one writer and one reader, and everything else asks that reader. Two readers of one fact disagree sooner or later, and then two screens do.

| Fact | Kept in | Asked with |
|---|---|---|
| Work, Specs, questions and answers | each project's Beads | `bd`, `factory asks` |
| An Epic's branch, approval, pieces and whether it is being built (`factory build <id>` starts that building, and `factory build <id> --stop` stops it) | labels on its Bead | `factory epic <id>` |
| How a kind of thing is done | convention pages: a project's in its `docs/conventions/`, those all projects share in `~/.agents/skills/conventions/`; an Epic's `pages` field names the ones its work follows | `bin/bead` |
| What good work is, for the agent that builds and the one that reviews | `prompts/good-work.md` | `bin/node-prompts` |
| Which ways the Beads of one Epic share | the `## Shared design` part of its Spec | `bin/bead` |
| Runs | Archon's database | `factory runs` |
| Starts that wait | `run-requests/`, one file for each, written by `bin/run-slots` and taken back with `factory unqueue` | `factory runs` |
| Managers, sessions, tokens, guides opened | `record.db`, written by each agent about itself | `factory managers`, `factory sessions`, `factory costs`, `factory guides` |
| What happened | `news.jsonl`, with a bookmark for each reader | `factory news` |
| This Mac's choices | the Profile | `factory settings`, the Settings page |
| A project's own choices, of who approves its Specs and how it lands | `.archon/.env` in its main checkout | `factory settings <KEY> --here` |
| Which add-ons each pi loads | the list in `bin/factory_core/addons.py` and this Mac's `ADDONS` | `factory settings ADDONS` |
| Which models a role runs on | the Chains file | `/chains`, the status page's Chains page, `bin/archon-roles` |
| The person's order of projects | each project's root Bead | `factory roadmap` |
| A project's order of its Epics | each project's root Bead, metadata `epic_order` | `factory place`, the Run queue, the Epics page |
| How far landed work has travelled | landing commits, tags, this Mac's `version.json`, the other Mac's over ssh and its last known record | `factory live` |

The questions are answered in `bin/factory_core/`, one module for each. The `factory` command, the status page, the watchdog and the launchers import them. Every verb with `--json` is a promise to programs outside this repo, the menu bar app among them.

## What runs with nobody asking

- **The status page** (`bin/hub-serve`) shows what is going and what waits on the Human, takes his answers, and shows and changes this Mac's settings.
- **The Run queue** (`bin/run-slots`): a start that has to wait is a written request. Every twenty seconds a look starts the first of them in the build order (`bin/factory_core/build_order.py`), when there is room. At most once in two minutes the same look calls `factory build --next` for each Epic being built, whatever the watchdog's setting, and for each Epic whose final review was asked for while it is open, until a closed Epic's landed work is cleared, and that call removes the worktree and demo recording of each of its builds that has landed.
- **Staying awake** (`bin/keep-awake`): every 30 seconds it keeps the Mac from sleeping, by itself or by its closed lid, while a Run or a full check is going, unless the battery is low, under which no waiting Run starts either, the running Runs are paused, a closed Mac is sent to sleep and, once there is power, the paused Runs are resumed.
- **Waking** (`factory wake`): a project that runs out of work hands its place to the next one in the Human's order. It offers the place again at the end of each of its Manager's turns, and `factory resume` hands out the free places after a pause.
- **Upkeep** (`factory upkeep`): an update, or an install that applies a changed setting, goes in beside the Runs that are going, and no Run starts while the installer works. Only one with another Archon, or with records the version in use cannot share, waits until no Run is going or paused.
- **A Manager restarts itself** when what it runs on has changed, once it is idle, nobody is typing in its pane and nothing waits there for an answer.
- **The watchdog** (`bin/watchdog`) looks every two minutes for a Manager or Run that stopped with work left, and for an Epic being built that has stood still for an hour, and tidies after its own look (`bin/factory_core/tidying.py`): a Manager nobody needs is asked to close itself and its pane goes after it, a Manager who is needed and not running is opened, and once a day each finished worktree is removed with the command its row gives, while each unfinished one it could judge is named to the Manager it belongs to, at most once a week for each worktree. It is a plain script, because it must work when every model is out of reach.
- **Daily promotion** (`bin/daily-promotion`) asks the Human at 09:00 whether develop should move onto main, through the project's Project Manager, who shows the question in its pane. It is a plain script, so no model is called to ask.

## The rules the parts follow

- **Judgment in models, mechanics in scripts.** Reading a label, comparing two values or waiting for a slot is a script. What work means is a model's to judge. No program holds judgment as code.
- **An agent says how it is.** Nothing reads a pane's screen, or guesses from its label or process, what the agent in it is doing.
- **The one who read the words says what they mean.** A yes stays a yes on its way through: the Manager that read the answer, or the button that was tapped, passes it on as one.
- **Prevent a fault where the work is made**, and not with a step that cleans up after it.
- **No limit on cost or tokens.** The limits are how many Runs build at once and how many projects are going.
- **A check once passed is not run again** on the same files with the same command.

## Where things are

| Folder | Holds |
|---|---|
| `bin/` | the programs, with `bin/factory_core/` the modules they share, `bin/factory_core/page/` the status page and `bin/factory_core/door/` the assistant door (`bin/assistant-door`), through which the person's own assistant signs in with GitHub, reads the state of the Factory, looks up its projects, Epics and Beads, searches its Beads and lessons, reads its news and costs, lists, reads and searches the person's files in his home folder, and sends the person's messages to the GM and reads his replies |
| `project-manager/` | what each Manager is told, its launchers, and its pi extensions |
| `prompts/` | what the agents in Runs are told |
| `skills/` | what Managers can load when they need it |
| `workflows/factory/` | the core Workflows |
| `pi-agent/` | the pi folder that Runs use |
| `scripts/` | install, setup, release and this repo's own check |
| `tests/` | one file for each program or concern |

`scripts/install.sh` puts it all under `~/.local/share/factory/`. What runs or is read stands there in a folder for each version, so a Run finishes on the one it started with (`scripts/install-version`). The Human's own choices stay in `~/.config/factory/`, which no update touches. The core stands on pi, Archon, Beads and herdr, and on pi packages in repos of their own: pi-chains, pi-flows, pi-beads, pi-links, pi-bash-timeout and pi-tool-result-cap.
