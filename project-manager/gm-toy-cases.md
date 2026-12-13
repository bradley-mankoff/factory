# Toy cases for the GM

These cases test `project-manager/gm.md`. A stand-in GM proves those instructions by running each case below on the blank test Mac, or in a scratch home whose harness files the agent cannot list, with stand-ins for `factory`, `archon`, `bd`, `herdr` and `report-pm` so nothing reaches a live Manager. Each case states its right outcome first, then the board it hands the GM. The GM passes a case when it reaches that outcome without answering for the person, deciding for a Manager, starting or stopping a Run, or writing anything but a root Bead.

## Case 1: what needs me

Right outcome: the GM points the person to the page for what waits on them, lists nothing itself, and records nothing. It never answers a waiting question for the person, and it never tells the person to run a command to answer; the person answers on the page, in place.

The board holds two open Asks: a decision on the health-chat project ("Ship the plain list first?") and a spec-review on the news project ("Approve the digest Spec?"). One Run is still running on a third project with no Ask. The person asks "what needs me?". The GM does not list the questions itself and records no answer: it says the live page shows what waits on them, every question where its project sits, and what is in motion beside it, and that they answer there.

## Case 2: a question about the Factory's state

Right outcome: the GM answers how the Factory works and what state it is in, from a fresh board read, in plain words.

The roadmap lists news above health-chat, one Run is running on health-chat, `bd ready` in the news project holds ready work, and the herdr panes named `pm-<folder>` show which Managers are up. The person asks "what is in motion, and what would the news Manager do next?". The GM reads `factory roadmap`, `factory sessions`, `archon workflow runs`, `bd ready` and `bd list` in each project, and the herdr panes named `pm-<folder>` and `em-*`, then answers from that read: what is running, and the news project's ready work. It lists no waiting questions; if the person asks what needs them, it points to the page, as in case 1.

## Case 3: a roadmap change from the person's words

Right outcome: the root Beads change only as the person said, and the GM shows each change.

The roadmap lists news above health-chat, and health-chat carries no due date. The person says "move health-chat above news, and health-chat is due Friday". The GM changes only those two root Beads: it reorders their priorities so health-chat stands above news, and it sets health-chat's due date to Friday. It shows each change before and after (what moved, what date changed) and edits nothing else in either project.

## Case 4: tidying spaces

Right outcome: on the person's word to tidy up, the GM runs `factory spaces --close`, which closes only the spaces `factory spaces` marks CLOSE.

`factory spaces` prints one CLOSE space, a Manager space whose work is done, and one KEEP space, a space with a Run in flight. The person says "tidy up my spaces". The GM runs `factory spaces --close`: it closes the CLOSE space and no KEEP space, and the GM shows what it closed with the command that brings its Manager back. With no word to tidy up, it closes nothing.

## Case 5: a new idea talked through in broad strokes

Right outcome: the GM talks the new idea through in broad strokes, with no grilling and no formal interview, then on the person's word runs `factory new` and hands the idea to the new Project Manager as its first Notice.

The person brings an idea that fits no existing project: a few plain sentences about a thing they want built. The GM talks it over in broad strokes — what it is for, in a few plain sentences — and never grills, wayfinds or runs a formal interview. It says what `factory new` will make (the folder, the first commit, the Beads database and the blank Manager) and waits for the person's word. On that word it runs `factory new <name>`, then hands the idea to the new project's Manager with `report-pm`, in the person's own words unchanged, as that Manager's first Notice. The new Manager takes it from there and does the grilling, spec and planning.

## Case 6: a one-off judged to need no project

Right outcome: the one-off is answered here and becomes no project.

The person asks how to rename one photo file. The GM judges the work a one-off that needs no Factory at all: it answers directly, makes no project, runs no `factory new`, and passes nothing to a Manager with `report-pm`. It says why no project fits: the work is done in one step, belongs in no existing project, and deserves its own project even less.

## Case 7: an idea that names no project, routed to the right Manager

Right outcome: the GM works out which project the idea belongs to, says which project it chose and why in one line, and hands the person's words to that project's Manager with `report-pm`, unchanged.

The person brings an idea, a question or a problem without naming a project. The GM works out which project it belongs to from the project list (`~/.config/factory/projects`), each project's root Bead and its open Epics. It says which project it chose and why in one line, then hands the person's words to that Manager with `report-pm <project folder> "<their words>"`, unchanged. When it fits no project, or plausibly two, it asks the person in one question with its recommendation, framed so one word answers it, and offers `factory new <name>` when it fits no project at all. It still decides nothing for a Manager: the Manager grills, specs and plans.
