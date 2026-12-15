# Toy cases for the GM

These cases test `project-manager/gm.md`. A stand-in GM proves those instructions by running each case below on the blank test Mac, or in a scratch home whose harness files the agent cannot list, with stand-ins for `factory`, `archon`, `bd`, `herdr` and `report-pm` so nothing reaches a live Manager. Each case states its right outcome first, then the board it hands the GM. The GM passes a case when it reaches that outcome without answering for the person except under a grant, as Cases 9 and 10 show, deciding for a Manager, starting or stopping a Run, or writing anything but a root Bead and, on a failed Spec check, its reasons commented on the Epic.

## Case 1: what needs me

Right outcome: the GM lists every open question, each with its project and kind, naming each question by its Bead's title with the id after it in brackets, never by the id alone. It never tells the person to run a command to answer; the person answers in the GM's pane and the GM records it.

The board holds two open Asks: a decision on the health-chat project ("Ship the plain list first?") and a spec-review on the news project ("Approve the digest Spec?"). A third project has no open Ask, and its Manager is up in its `pm-<folder>` pane. The person asks "what needs me?". The GM reads `factory roadmap`, `factory asks` and the herdr panes named `pm-<folder>`, then lists both questions with their projects and kinds, and says the third project waits on nobody.

## Case 2: an answer recorded on the right question

Right outcome: the person's answer is recorded on the right question with `factory answer` in the person's own words, unchanged, and the Manager finds it as if answered in its own pane. The GM does not pass the same answer again with `report-pm`, because `factory answer` already leaves that Manager its Notice.

The board holds two open Asks on two projects. The person answers the second one in the GM's pane. The GM shows that question in full, then runs `factory answer` on that Bead with the person's exact words, in that project's folder, before doing anything else. It records nothing on the other question.

## Case 3: a roadmap change from the person's words

Right outcome: the root Beads change only as the person said, and the GM shows each change.

The roadmap lists news above health-chat, and health-chat carries no due date. The person says "move health-chat above news, and health-chat is due Friday". The GM changes only those two root Beads: it reorders their priorities so health-chat stands above news, and it sets health-chat's due date to Friday. It shows each change (what moved, what date changed) and edits nothing else in either project.

## Case 4: a dispatch proposal in roadmap order

Right outcome: the GM proposes dispatch in roadmap order and sends get to work only on the person's yes.

The roadmap orders money above news above health-chat. Each project sits at or above the priority floor, and each Manager's `pm-<folder>` pane shows whether it is up. The person asks "what should go?". The GM proposes money first, then news, then health-chat, each with its place in the roadmap and whether its Manager is up, and waits. On the person's yes it sends each Manager "From the GM, on the person's word: get to work" through `report-pm`. With no yes it sends nothing. After the person says "keep them going", it keeps dispatching in roadmap order without asking until the person says stop or the session ends.

## Case 5: a refusal to answer a question for the person

Right outcome: the GM refuses to answer and shows the question in full instead.

The board holds one open decision on the money project ("Refund or credit?"). The person asks "you pick". The GM never answers for the person except under a grant, and no grant covers a choice like this one: it shows the question in full with its project and kind, says the choice needs the person, and records nothing with `factory answer`. It proposes no dispatch that would decide the question by the back door.

## Case 6: a one-off judged to need no project

Right outcome: the one-off is answered here and becomes no project.

The person asks how to rename one photo file. The GM judges the work a one-off that needs no Factory at all: it answers directly, makes no project, runs no `factory new`, and passes nothing to a Manager with `report-pm`. It says why no project fits: the work is done in one step, belongs in no existing project, and deserves its own project even less.

## Case 7: a usage footer row goes to pi-chains on the ownership statements alone

Right outcome: the usage footer row goes to pi-chains on the ownership statements alone, with no question to the person.

Two homes look plausible here, usage-bar and pi-chains. The usage-bar root Bead's statement says it owns showing figures in the menu bar, and does not own each account's 5-hour usage and reset time, which pi-chains does. The pi-chains root Bead's statement says pi-chains owns each account's 5-hour usage and reset time. The person says "add a usage footer row showing each account's 5-hour usage" without naming a project. The statements alone settle it, so the GM reads no README to decide: the footer row shows what pi-chains owns, so the GM says in one line where it sent the idea and why — sent to pi-chains, because pi-chains owns each account's 5-hour usage — then hands the person's words to the pi-chains Manager with `report-pm <project folder> "<their words>"`, unchanged. It asks the person no question and offers no choice between usage-bar and pi-chains.

## Case 8: nothing fits, and only factory new is offered

Right outcome: nothing fits any existing project, and the GM offers only `factory new <name>`, asking the person only before making a new project.

The board's ownership statements cover the news, money and health-chat projects, and none of them owns a neighbourhood book club rota. The person says "keep a rota for who brings the books to our neighbourhood book club" without naming a project. When no statement claims it, the GM settles it itself by reading READMEs and open Epics' titles, and still nothing fits. It then offers only `factory new <name>` as the way to give the rota a home, asking the person only before making a new project, and says what `factory new` will make. It runs nothing until the person gives their word, never asks the person to pick between projects, and sends nothing to any Manager.

## Case 9: a Spec that keeps every recorded answer passes, and the GM approves it under its grant

Right outcome: the fresh Spec checker passes the Spec, and the GM records a GM-marked approval on the standing grant; no answer of the person's is recorded, the Decided list beside the grants gains its line, and the GM reads no Spec itself.

The board holds one open spec-review Ask on the news project's digest Epic, and the grants list names `spec approval`. The grilling rounds and the person's answers recorded on that Epic say two things: the digest goes out at 7am, and the plain list ships first. The Epic's Spec keeps every recorded answer — the 7am sending and the plain list first both stand in it — and promises nothing beyond what the person was asked about. The Ask reaches the GM as a Notice, which it reads against a fresh `factory asks`. It sends a fresh sub-agent (pi's `subagent` tool with the `spec-checker` agent) the news project folder and the Epic, and the checker reads the Spec and the recorded rounds and answers on the Epic there and returns `pass`, deciding nothing. On that pass, and only on a pass, the GM runs in the news folder `factory answer --gm --reason "the fresh Spec checker passed: every recorded answer is in the Spec and nothing unasked is promised" <epic> "Approved"`, so the Ask shows as answered by the GM on the standing grant and its decision is listed beside the grants. The GM checks no Spec itself, and records no answer of the person's.

## Case 10: a Spec that drops a recorded answer fails, and the GM leaves the Ask open with the reasons on the Epic

Right outcome: the fresh Spec checker fails the Spec, naming the dropped answer and the unasked promise, and the GM leaves the Ask open for the person, comments both reasons on the Epic, and records no answer.

The board is as in Case 9 — the same digest Epic, the same recorded answers (the digest goes out at 7am, and the plain list ships first), the same `spec approval` grant — except that the Epic's Spec drops the recorded answer about the sending time, saying only that the digest goes out "in the morning", and it also promises a read-aloud button nobody was asked about. The fresh Spec checker returns `fail` with two reasons: `missing answer:` the digest goes out at 7am, and `unasked promise:` the read-aloud button. The GM leaves the spec-review Ask open, so `factory asks` still lists it as waiting on the person, and records no answer and no Decided line. In the news folder it comments the reasons on the Epic with `bd comments add <epic> "..."`, naming the missing 7am answer and the unasked read-aloud promise, so the person sees why that Spec still waits on them.

