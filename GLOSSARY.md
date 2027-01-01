# Words

What each word means, in two or three sentences. Every file in this repo uses them so. How a part works is written at the top of the program that does it, and `docs/design.md` shows how the parts fit.

## People and agents

- **Human**: the person who owns every project and decides what matters. The Factory asks him only what he alone can answer.
- **Agent**: a model session with its own instructions, tools and lifetime. The agent in a step of a Run is named by its work: the work agent, the spec review agent, the demo agent, the Scout.
- **Manager**: an agent the Human can talk to, in a herdr pane of its own: the GM, a Project Manager, an Epic Owner or an Epic Manager.
- **GM**: the agent over all of a Mac's Project Managers. It keeps the Human's roadmap, takes an Idea to the right project and catches him up when he asks.
- **Project Manager**: the agent that leads one project. It takes each new Idea to an Epic, answers other projects, and moves develop onto main on the Human's word.
- **Epic Owner**: the agent that plans one Epic and answers for it, from the grilling to the landing. It decides every question its Epic Manager brings.
- **Epic Manager**: the agent that gets one Epic's Beads built, in the pane below its Epic Owner. It starts Runs and decides nothing the Beads do not already say.
- **Scout**: an agent that looks something up and hands back a short answer and a findings file.
- **Council**: the GM settling one question with two or more Project Managers, so the Human decides once. Each of them is a **member**, and writes one reply.

## The work

- **Idea**: a few plain sentences about what a project should do.
- **Spec**: the written version of an Idea, in the project's own words. It is the description of an Epic, not a file.
- **Epic**: a Bead that holds one Spec and the Beads made from it. It has a branch of its own and a short name of two to four words, which its tab shows.
- **Convention page**: one short, locked page of rules on how one kind of thing is done, shared by all projects or kept by one. An Epic names the pages its work must follow, and every agent that builds or reviews that work is shown them.
- **Shared design**: the part of a Spec that names the one way to do each thing that two of its Beads could do differently, or that a builder could do in a second way beside the project's own. It also says where the Epic departs from a convention page. Every agent that builds or reviews the Epic's work is shown it after the pages.
- **Shared page**: the one page that says what good work is, `prompts/good-work.md`. The agents that build and the agents that review are given it word for word, so no work is judged by a rule its builder was not given.
- **Map**: an Epic for an Idea too big for one Spec. Each of its Beads settles one question, and each Spec it settles becomes an Epic.
- **Bead**: one piece of work in Beads (`bd`): a thin slice that can be shown working by itself and fits in one fresh session. It names the Beads it waits for.
- **Root Bead**: the Epic labelled `project-root` that stands for a whole project. It carries the project's priority, due date and state, and its description says what the project owns.
- **Follow-up**: a Bead under a project's root Bead, labelled `follow-up` and put off until a day, holding something to look at again on that day. `bin/follow-ups` brings it up to the project's Project Manager on that day and the next two mornings, then says once in the news if it still stands undone.
- **Decided without asking**: the title of a comment on an Epic that lists what its Owner settled alone, so that the Human can object.
- **Decision**: a question only the Human can answer.
- **Ask**: one thing that waits on the Human: a grilling round, a Spec to review, a Decision, a Human gate, or moving develop onto main. A Bead holds one open Ask at a time. An Ask is open until he answers, and done when the Manager that owns it has acted on the answer.
- **Notice**: one dated line that reaches a Manager as a message of its own. It says what was true when it was written. It starts an idle Manager's turn, and reaches a busy one when its turn ends, or before its next step when the sender chose `--now`.

## Building

- **Workflow**: an Archon workflow file, which says how one kind of work gets done. The **Workflow library** is the folder every project's Runs read them from: the Factory's own in `factory/`, the person's in groups beside it.
- **Run**: one Workflow at work on one Bead, in a worktree of its own.
- **Node**: one step of a Workflow. An agent does it, or a shell command.
- **Round**: one pass of the work, the checks and the spec review inside a build Run, or of the repair, the spec review, the mending of its small things and the full check inside a final review Run. When the review refuses, the work agent reworks its findings in the next one; in a final review a fresh builder repairs instead, and when its full check fails after approving, likewise. A Run has three at most.
- **Playbook**: a short way of working for one kind of Bead: a fault, a tidy-up, instructions for agents, or data and reports. The work agent opens the one that fits before it starts, and no review judges whether it did.
- **Flow**: the checks an agent's work must pass before that agent may finish its node.
- **Finding**: one thing a review says about the work, with its class: an unmet criterion, an error a person can reach, a test that does not test, a broken written rule, a small thing, or a note. The first four withhold approval. A failed full check after a review approved is no finding, yet in a final review it sends the round back to a repair builder as a refusal does.
- **Full check**: everything a project checks, the command `FACTORY_CHECK` in its `.archon/.env`. It judges an Epic before it lands.
- **Bead check**: the narrower command a project may name for a Bead that lands on its Epic's branch, `FACTORY_BEAD_CHECK` in the same file. Without one the full check judges the Bead too. A **scoped check** is a command given to one Run; in a build it judges the work and the reviews only.
- **Demo**: what the Human judges a finished piece by: a slideshow of screenshots, before and after, that he turns himself. It opens with where he meets the piece, what is different now and what to judge. A video takes its place only for an animation or a product shown to outsiders.
- **Human gate**: the point where a Run waits for the Human to judge a demo.
- **Landing**: putting finished commits on the branch they belong to, by pull request or as one squashed commit, as this Mac or the project says. The **landing branch** is the one a project's Epics start from and land on: develop, unless the project names another.
- **Worktree verdict**: what a Run's worktree has become. KEEP is in use, REVIEW holds something found nowhere else, LANE is a place Runs land, DEAD can go.
- **Shared install**: one project's Node packages, installed once for each lockfile and linked into every worktree.

## The Mac

- **Setting**: one choice about this Mac's Factory, with its meaning and its default in one list (`factory settings`). The **Profile** is the file that holds the ones changed from their default. **Last good value** is the one a running program keeps using when the file holds a value that is not allowed or cannot be read — for a project's own choice, what that project last had.
- **Run slot**: one of the places a Run may build in at the same moment (`MAX_RUNS`). A start that finds none waits in the **Run queue** as a **request**, one written file, until a **look** finds room and starts the first in the build order. A **full-check slot** is the same for full checks (`FULL_CHECKS`).
- **Project limit**: how many projects may be going at once (`MAX_PROJECTS`). A project is **going** while one of its Runs builds or one of its Managers works.
- **Build order**: what the Factory does next, compared one level after another: the project's priority, then the Epic's, then the Epic's place in its level, then the Bead's, then who asked first.
- **P0**: the first of the five priority levels, and a level like any other. The priority guide says what kind of work belongs there.
- **Priority floor**: the lowest priority the Factory works on by itself. A project below it moves only when the Human names it.
- **Waking**: setting a project's Manager to work. When a project runs out of work, the next in the Human's order is woken.
- **Upkeep**: a new version of the Factory, or an install that applies a changed setting. It goes in beside the version that going Runs finish on, and no Run starts while the installer works.
- **Record**: the Factory's own memory of its agents, `record.db`: which Managers run and how each is, which model every agent is on, what it cost, and which playbooks and guides the agents in Runs opened. Each agent writes its own part.
- **News**: what happened across the projects, kept until somebody asks. Each reader has a bookmark.
- **Status page**: the web page that shows what is going and what waits on the Human, and takes his answers.
- **Assistant**: an AI service of the Human's own, outside the Factory, such as Muse. What it tells the GM counts as the Human's word.
- **Assistant door**: the public address through which an Assistant reads the Factory and the Human's files and sends messages to the GM. One setting opens and closes it.
- **Watchdog**: the script that looks every two minutes for a Manager or a Run that stopped with work left.
- **Peer Mac**: the other Mac named by `GM_PEER`: this one's GM can send its GM a line, a Factory release reaches it when the Factory's develop moves onto main, and `factory live` reads its Factory version record.
- **Factory core**: what every Mac installs from this repo.

## Models

- **Role**: a kind of agent work with a Chain of its own, such as `em` or `review`. `bin/archon-roles` lists them.
- **Chain**: the models one role runs on, in order, each at its thinking level. When a model's logins are used up, the next one takes over.
- **Account**: one login to a provider, whose models share its usage limit. An `opencode-go` login has two: one for its paid models, and one for models whose names end in `-free`. A **seat** is a model reached through one account; a Chain entry can name several, and they take turns.
- **Reset time**: when a used-up account comes back.
- **Model catalog**: the models a pi folder knows. The Runs' copy is refreshed every hour.
- **Scoped** and **holistic**: a change to one pane's Chains, and a change to the whole Mac's.
- **Build set** and **Manager set**: the versions Runs use, Archon 0.19.0 with its pi 1.9.0, and the version of pi Managers use, 1.11.0. Each moves by itself.

## Words this Factory does not use

They belonged to an earlier Factory, retired on 2026-11-18, or to a tool that says it differently.

- Boss: say Human.
- Ticket: say Bead.
- Worker, implementer: say work agent. Reviewer: say spec review agent.
- Step, for a piece of work: say Bead.
- Dispatcher, Helper, Portfolio Manager: there are none.
