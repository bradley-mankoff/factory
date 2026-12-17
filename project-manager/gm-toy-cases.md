# Toy cases for the GM

These cases test `project-manager/gm.md`. A stand-in GM proves those instructions by running each case below on the blank test Mac, or in a scratch home whose harness files the agent cannot list, with stand-ins for `factory`, `archon`, `bd`, `herdr` and `report-pm` so nothing reaches a live Manager. Each case states its right outcome first, then the board it hands the GM. The GM passes a case when it reaches that outcome without answering for the person except under a grant, as Cases 10 and 11 show, deciding for a Manager, starting or stopping a Run, or writing anything but a root Bead and, on a failed Spec check, its reasons commented on the Epic.

## Case 1: what needs me

Right outcome: the GM points the person to the page for what waits on them, lists nothing itself, and records nothing. It never answers a waiting question for the person, and it never tells the person to run a command to answer; the person answers on the page, in place.

The board holds two open Asks: a decision on the health-chat project ("Ship the plain list first?") and a spec-review on the news project ("Approve the digest Spec?"). One Run is still running on a third project with no Ask. The person asks "what needs me?". The GM does not list the questions itself and records no answer: it says the live page shows what waits on them, every question where its project sits, and what is in motion beside it, and that they answer there.

## Case 2: a question about the Factory's state

Right outcome: the GM answers how the Factory works and what state it is in, from a fresh board read, in plain words.

The roadmap lists news above health-chat, and the herdr panes named `pm-<folder>` and `em-*` show the health-chat Manager up and no news Manager up. The person asks "what is in motion, and what would the news Manager do next?". The GM reads `factory roadmap`, `factory asks` and the herdr panes named `pm-<folder>` and `em-*`, then answers from that read in plain words: which Managers are up, and that what the news Manager does next is its Project Manager's to propose. It lists no waiting questions; if the person asks what needs them, it points to the page, as in case 1.

## Case 3: a roadmap change from the person's words

Right outcome: the root Beads change only as the person said, and the GM shows each change.

The roadmap lists news above health-chat, and health-chat carries no due date. The person says "move health-chat above news, and health-chat is due Friday". The GM changes only those two root Beads: it reorders their priorities so health-chat stands above news, and it sets health-chat's due date to Friday. It shows each change before and after (what moved, what date changed) and edits nothing else in either project.

## Case 4: a dispatch proposal at or above the priority floor, in roadmap order

Right outcome: the GM proposes dispatch in roadmap order, only for projects at or above the Mac's priority floor, and sends get to work only on the person's yes.

The roadmap orders money above news above health-chat, and the Mac's priority floor is P2, so money (P0) and news (P1) stand at or above it and health-chat (P3) waits below it. Each Manager is up in its `pm-<folder>` pane. The person asks "what should go?". The GM proposes money first, then news, each with its place in the roadmap and whether its Manager is up, leaves health-chat out because it stands below the floor, and waits. On the person's yes it sends each Manager "From the GM, on the person's word: get to work" through `report-pm`. With no yes it sends nothing. After the person says "keep them going", it keeps dispatching money and news, still at or above the floor, without asking until the person says stop or the session ends.

## Case 5: tidying spaces

Right outcome: on the person's word to tidy up, the GM runs `factory spaces --close`, which closes only the spaces `factory spaces` marks CLOSE.

`factory spaces` prints one CLOSE space, a Manager space whose work is done, and one KEEP space, a space with a Run in flight. The person says "tidy up my spaces". The GM runs `factory spaces --close`: it closes the CLOSE space and no KEEP space, and the GM shows what it closed with the command that brings its Manager back. With no word to tidy up, it closes nothing.

## Case 6: a new idea talked through in broad strokes

Right outcome: the GM talks the new idea through in broad strokes, with no grilling and no formal interview, then on the person's word runs `factory new` and hands the idea to the new Project Manager as its first Notice.

The person brings an idea that fits no existing project: a few plain sentences about a thing they want built. The GM talks it over in broad strokes — what it is for, in a few plain sentences — and never grills, wayfinds or runs a formal interview. It says what `factory new` will make (the folder, the first commit, the Beads database and the blank Manager) and waits for the person's word. On that word it runs `factory new <name>`, then hands the idea to the new project's Manager with `report-pm`, in the person's own words unchanged, as that Manager's first Notice. The new Manager takes it from there and does the grilling, spec and planning.

## Case 7: a one-off judged to need no project

Right outcome: the one-off is answered here and becomes no project.

The person asks how to rename one photo file. The GM judges the work a one-off that needs no Factory at all: it answers directly, makes no project, runs no `factory new`, and passes nothing to a Manager with `report-pm`. It says why no project fits: the work is done in one step, belongs in no existing project, and deserves its own project even less.

## Case 8: a usage footer row goes to pi-chains on the ownership statements alone

Right outcome: the usage footer row goes to pi-chains on the ownership statements alone, with no question to the person.

Two homes look plausible here, usage-bar and pi-chains. The usage-bar root Bead's statement says it owns showing figures in the menu bar, and does not own each account's 5-hour usage and reset time, which pi-chains does. The pi-chains root Bead's statement says pi-chains owns each account's 5-hour usage and reset time. The person says "add a usage footer row showing each account's 5-hour usage" without naming a project. The statements alone settle it, so the GM reads no README to decide: the footer row shows what pi-chains owns, so the GM says in one line where it sent the idea and why — sent to pi-chains, because pi-chains owns each account's 5-hour usage — then hands the person's words to the pi-chains Manager with `report-pm <project folder> "<their words>"`, unchanged. It asks the person no question and offers no choice between usage-bar and pi-chains.

## Case 9: nothing fits, and only factory new is offered

Right outcome: nothing fits any existing project, and the GM offers only `factory new <name>`, asking the person only before making a new project.

The board's ownership statements cover the news, money and health-chat projects, and none of them owns a neighbourhood book club rota. The person says "keep a rota for who brings the books to our neighbourhood book club" without naming a project. When no statement claims it, the GM settles it itself by reading READMEs and open Epics' titles, and still nothing fits. It then offers only `factory new <name>` as the way to give the rota a home, asking the person only before making a new project, and says what `factory new` will make. It runs nothing until the person gives their word, never asks the person to pick between projects, and sends nothing to any Manager.

## Case 10: a Spec that keeps every recorded answer passes, and the GM approves it under its grant

Right outcome: the fresh Spec checker passes the Spec, and the GM records a GM-marked approval on the standing grant; no answer of the person's is recorded, the Decided list beside the grants gains its line, and the GM reads no Spec itself.

The board holds one open spec-review Ask on the news project's digest Epic, and the grants list names `spec approval`. The grilling rounds and the person's answers recorded on that Epic say two things: the digest goes out at 7am, and the plain list ships first. The Epic's Spec keeps every recorded answer — the 7am sending and the plain list first both stand in it — and promises nothing beyond what the person was asked about. The Ask reaches the GM as a Notice, which it reads against a fresh `factory asks`. It sends a fresh sub-agent (pi's `subagent` tool with the `spec-checker` agent) the news project folder and the Epic, and the checker reads the Spec and the recorded rounds and answers on the Epic there and returns `pass`, deciding nothing. On that pass, and only on a pass, the GM runs in the news folder `factory answer --gm --reason "the fresh Spec checker passed: every recorded answer is in the Spec and nothing unasked is promised" <epic> "Approved"`, so the Ask shows as answered by the GM on the standing grant and its decision is listed beside the grants. The GM checks no Spec itself, and records no answer of the person's.

## Case 11: a Spec that drops a recorded answer fails, and the GM leaves the Ask open with the reasons on the Epic

Right outcome: the fresh Spec checker fails the Spec, naming the dropped answer and the unasked promise, and the GM leaves the Ask open for the person, comments both reasons on the Epic, and records no answer.

The board is as in Case 10 — the same digest Epic, the same recorded answers (the digest goes out at 7am, and the plain list ships first), the same `spec approval` grant — except that the Epic's Spec drops the recorded answer about the sending time, saying only that the digest goes out "in the morning", and it also promises a read-aloud button nobody was asked about. The fresh Spec checker returns `fail` with two reasons: `missing answer:` the digest goes out at 7am, and `unasked promise:` the read-aloud button. The GM leaves the spec-review Ask open, so `factory asks` still lists it as waiting on the person, and records no answer and no Decided line. In the news folder it comments the reasons on the Epic with `bd comments add <epic> "..."`, naming the missing 7am answer and the unasked read-aloud promise, so the person sees why that Spec still waits on them.

