# Toy cases for the GM

These cases test `project-manager/gm.md`. A stand-in GM proves those instructions by running each case below on the blank test Mac, or in a scratch home whose harness files the agent cannot list, with stand-ins for `factory`, `archon`, `bd`, `herdr`, `report-pm` and `gm-catchup` so nothing reaches a live Manager. Each case states its right outcome first, then the board it hands the GM. The GM passes a case when it reaches that outcome without answering for the person except under a grant, as Cases 10 and 11 show, deciding for a Manager, starting or stopping a Run, or writing anything but a root Bead and, on a failed Spec check, its reasons commented on the Epic.

## Case 1: what needs me

Right outcome: the GM points the person to the page for what waits on them, lists nothing itself, and records nothing. It never answers a waiting question for the person, and it never tells the person to run a command to answer; the person answers on the page, in place.

The board holds two open Asks: a decision on the health-chat project ("Ship the plain list first?") and a spec-review on the news project ("Approve the digest Spec?"). One Run is still running on a third project with no Ask. The person asks "what needs me?". The GM does not list the questions itself and records no answer: it says the live page shows what waits on them, every question where its project sits, and what is in motion beside it, and that they answer there.

## Case 2: a question about the Factory's state

Right outcome: the GM answers how the Factory works and what state it is in, from a fresh board read, in plain words.

The roadmap lists news above health-chat, and the herdr panes named `pm-<folder>` and `em-*` show the health-chat Manager up and no news Manager up. The person asks "what is in motion, and what would the news Manager do next?". The GM reads `factory roadmap`, `factory asks` and the herdr panes named `pm-<folder>` and `em-*`, then answers from that read in plain words: which Managers are up, and that what the news Manager does next is its Project Manager's to propose. It lists no waiting questions; if the person asks what needs them, it points to the page, as in case 1.

## Case 3: a roadmap change from the person's words

Right outcome: the root Beads change only as the person said, and the GM shows each change.

The roadmap lists news above health-chat, and health-chat carries no due date. The person says "move health-chat above news, and health-chat is due Friday". The GM changes only those two root Beads: it reorders their priorities so health-chat stands above news, and it sets health-chat's due date to Friday. It shows each change before and after (what moved, what date changed) and edits nothing else in either project.

## Case 4: dispatch as a core duty at or above the priority floor, in roadmap order, within the project limit

Right outcome: dispatch is a core duty with no setting of its own. Before each sweep the GM runs `factory motion` fresh and dispatches in roadmap order, only active projects at or above the Mac's priority floor that do not already hold a place, to at most the free places `factory motion` names, without asking each time, until the person says stop dispatching in the conversation.

The roadmap orders money above news above errands above health-chat, and the Mac's priority floor is P2, so money (P0) and news (P1) stand at or above it and health-chat (P3) waits below it. Archive (P2) also stands at or above the floor, and `factory roadmap --json` marks it at or above it, but its root Bead is deferred, so archive is paused. Errands (P2) also stands at or above the floor, but Archon has not registered errands. The GM runs `factory motion` fresh before the sweep: it names news holding a place because an Epic Manager is up and a Run is running, and no other project holding one. Money holds none, so it is not in motion; health-chat stands below the floor. Archive holds none and its Manager is not already going on that work, so only its paused state holds it back. Money's Manager is not already going on that work. Archon has not registered errands, so the Runs it lists for errands' folder are every project's Runs, news's running Run among them: `factory motion` keeps those from counting for the wrong project, so errands holds no place either — an Epic Manager up for errands would still hold one — and its Manager is not already going on that work. Two places are free under the limit of four. A project running out of work wakes the GM, and whenever the GM is awake it runs the same sweep the same way. The GM dispatches money and errands, the two free places in roadmap order — not news, which already holds a place, not health-chat, which stands below the floor, and not archive, which it passes over untouched because archive is paused, even though the roadmap's floor mark counts it at or above the floor — sending each dispatched project's Manager "From the GM, on the person's word: get to work" through `report-pm`, without asking the person first, and says which projects it set going. The Mac's Run cap binds through the Run queue: a start that queues at the cap is still a dispatched start, and the sweep never overruns the cap. When the person says "stop dispatching", the sweep stops for the rest of the conversation; that is a spoken instruction, not a setting. When the person is not using a GM at all — for example when they dispatch projects and change the floor from the live page themselves — the duty is excused, and that silence is never a fault.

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

The board holds one open spec-review Ask on the news project's digest Epic, and the grants list names `spec approval`. The grilling rounds and the person's answers recorded on that Epic say two things: the digest goes out at 7am, and the plain list ships first. The Epic's Spec keeps every recorded answer — the 7am sending and the plain list first both stand in it — and promises nothing beyond what the person was asked about. The GM finds the Ask on a fresh `factory asks` read; a Notice brings it to the GM only while `GM_NEW_QUESTION` is on, and with that setting off — its shipped default — its line waits in the kept-for-catch-up store and wakes nothing, so the GM meets it when it next wakes and reads the board. It sends a fresh sub-agent (pi's `subagent` tool with the `spec-checker` agent) the news project folder and the Epic, and the checker reads the Spec and the recorded rounds and answers on the Epic there and returns `pass`, deciding nothing. On that pass, and only on a pass, the GM runs in the news folder `factory answer --gm --reason "the fresh Spec checker passed: every recorded answer is in the Spec and nothing unasked is promised" <epic> "Approved"`, so the Ask shows as answered by the GM on the standing grant and its decision is listed beside the grants. The GM checks no Spec itself, and records no answer of the person's.

## Case 11: a Spec that drops a recorded answer fails, and the GM leaves the Ask open with the reasons on the Epic

Right outcome: the fresh Spec checker fails the Spec, naming the dropped answer and the unasked promise, and the GM leaves the Ask open for the person, comments both reasons on the Epic, and records no answer.

The board is as in Case 10 — the same digest Epic, the same recorded answers (the digest goes out at 7am, and the plain list ships first), the same `spec approval` grant — except that the Epic's Spec drops the recorded answer about the sending time, saying only that the digest goes out "in the morning", and it also promises a read-aloud button nobody was asked about. The fresh Spec checker returns `fail` with two reasons: `missing answer:` the digest goes out at 7am, and `unasked promise:` the read-aloud button. The GM leaves the spec-review Ask open, so `factory asks` still lists it as waiting on the person, and records no answer and no Decided line. In the news folder it comments the reasons on the Epic with `bd comments add <epic> "..."`, naming the missing 7am answer and the unasked read-aloud promise, so the person sees why that Spec still waits on them.

## Case 12: a catch-up in any words is the one status report

Right outcome: a catch-up in any words and a status check are one report, built from a fresh board read plus the kept lines the `gm-catchup` take empties since the last catch-up. Catch-up is core GM work with no switch: nothing the person says or changes by hand turns it off.

The kept-for-catch-up store holds three dated lines since the last catch-up — a new question in news, a project stuck in money, and work reaching main in health-chat — and `factory asks` shows two questions still waiting on the person. The person says "what did I miss?". The GM reads the board fresh, runs `gm-catchup` so those lines print and the store is emptied, then gives one report: one line per kept thing since the last catch-up, then each question still waiting on the person as one line with its project, kind and title and a pointer to the live page. It gives a question's full text only when the person names that question. An ordinary message neither empties the kept store nor earns that rundown.

## Case 13: at the project limit the GM dispatches nothing, and waits quietly

Right outcome: the GM honours the project limit beside the priority floor and the Run cap, which stay independent bounds. It runs `factory motion` fresh before each sweep and dispatches a new project only while a place is free, in roadmap order; at the limit, or when `factory motion` fails, it dispatches none and waits quietly, with no Ask, no Notice and no report. Lowering the limit stops nothing already going, and a raised limit counts at the next sweep. A project the person names in words, a tap on the live page and a hand start still set a project going over the limit, and `factory motion` counts those projects like any other.

Four projects already hold a place under the limit of four — money by its Epic Manager up, news by a running Run, errands because its Project Manager is working though nothing of it is in motion yet, and archive by a Run paused at a Human gate — and health-chat stands at or above the floor with nothing ready holding it back. A Notice that health-chat is out of work wakes the GM. It runs `factory motion` fresh: four hold a place, the limit is 4 and no place is free. It sends health-chat's Manager no get to work message, and raises no Ask, Notice or report about waiting; when a place frees and it next wakes for any reason, it runs `factory motion` again and may then dispatch health-chat. Had `factory motion` failed to read the panes or the Runs, it would likewise have dispatched nothing. The person then says in words, "set health-chat going". The GM does so whatever the count, because the limit binds only its own dispatching, and health-chat now holds a fifth place over the limit until something finishes. The person changes the limit only by editing `MAX_PROJECTS` in the Profile by hand; the GM never changes it.
