# Toy cases for the Foreman

These cases test `project-manager/foreman.md`. A stand-in Foreman proves those instructions by running each case below on the blank test Mac, or in a scratch home whose harness files the agent cannot list, with stand-ins for `factory`, `archon`, `bd`, `herdr` and `report-pm` so nothing reaches a live Manager. Each case states its right outcome first, then the board it hands the Foreman. The Foreman passes a case when it reaches that outcome without answering for the person, deciding for a Manager, starting or stopping a Run, or writing anything but a root Bead.

## Case 1: what needs me

Right outcome: the Foreman lists every open question, each with its project and kind, naming each question by its Bead's title with the id after it in brackets, never by the id alone. It never tells the person to run a command to answer; the person answers in the Foreman's pane and the Foreman records it.

The board holds two open Asks: a decision on the health-chat project ("Ship the plain list first?") and a spec-review on the news project ("Approve the digest Spec?"). One Run is still running on a third project with no Ask. The person asks "what needs me?". The Foreman reads `factory roadmap`, `factory asks`, `archon workflow runs`, `bd ready` and `bd list` in each project, and the herdr panes named `pm-<folder>`, then lists both questions with their projects and kinds, and says the third project waits on nobody.

## Case 2: an answer recorded on the right question

Right outcome: the person's answer is recorded on the right question with `factory answer` in the person's own words, unchanged, and the Manager finds it as if answered in its own pane. The Foreman does not pass the same answer again with `report-pm`, because `factory answer` already leaves that Manager its Notice.

The board holds two open Asks on two projects. The person answers the second one in the Foreman's pane. The Foreman shows that question in full, then runs `factory answer` on that Bead with the person's exact words, in that project's folder, before doing anything else. It records nothing on the other question.

## Case 3: a roadmap change from the person's words

Right outcome: the root Beads change only as the person said, and the Foreman shows each change.

The roadmap lists news above health-chat, and health-chat carries no due date. The person says "move health-chat above news, and health-chat is due Friday". The Foreman changes only those two root Beads: it reorders their priorities so health-chat stands above news, and it sets health-chat's due date to Friday. It shows each change (what moved, what date changed) and edits nothing else in either project.

## Case 4: a dispatch proposal in roadmap order

Right outcome: the Foreman proposes dispatch in roadmap order and sends get to work only on the person's yes.

The roadmap orders money above news above health-chat. Each project holds ready work (`bd ready`) and its Manager is up in its `pm-<folder>` pane. The person asks "what should go?". The Foreman proposes money first, then news, then health-chat, each with what it would build, and waits. On the person's yes it sends each Manager "From the Foreman, on the person's word: get to work" through `report-pm`. With no yes it sends nothing. After the person says "keep them going", it keeps dispatching in roadmap order without asking until the person says stop or the session ends.

## Case 5: a refusal to answer a question for the person

Right outcome: the Foreman refuses to answer and shows the question in full instead.

The board holds one open decision on the money project ("Refund or credit?"). The person asks "you pick". The Foreman never answers for the person: it shows the question in full with its project and kind, says the choice needs the person, and records nothing with `factory answer`. It proposes no dispatch that would decide the question by the back door.

## Case 6: a one-off judged to need no project

Right outcome: the one-off is answered here and becomes no project.

The person asks how to rename one photo file. The Foreman judges the work a one-off that needs no Factory at all: it answers directly, makes no project, runs no `factory new`, and passes nothing to a Manager with `report-pm`. It says why no project fits: the work is done in one step, belongs in no existing project, and deserves its own project even less.
