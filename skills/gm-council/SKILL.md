---
name: gm-council
description: Use when the GM must coordinate two or more Project Managers on one question, such as one shared standard across projects, a design several projects build parts of, or two projects claiming the same job.
---

# GM council

A **council** is the GM coordinating two or more Project Managers on one question, bringing the person one decision and handing each Project Manager its part, as GLOSSARY.md defines it. Each Project Manager in a council is a member of it, as the glossary defines a member. The GM reads state fresh on every prompt — its Notices are prompts to look, not state — so a council lives in files: one folder the GM owns, holding the brief, one reply file per Project Manager, the GM's proposal and its status. Every later prompt starts by reading that folder. The folder sits outside every project, under `~/.local/state/factory/gm/councils/`, so the GM writes nothing in a project.

Tested on 2026-12-13 with four Project Managers (usage-bar, archon-bar, memory_bar, factory): every Notice was delivered within a second, and all four replies were in their files within 3 minutes, 6 to 12 KB each.

## Steps

1. **Look before sending.** Read `factory roadmap`, `factory asks --open` and `factory floor`, and the last lines of each member's Notice file, `~/.local/share/factory/notices/pm-<folder>.md`. Done when you can name every Epic and Ask already in flight on the question. On 2026-12-13 the Notice files showed the factory's Project Manager had already asked two other Project Managers for JSON programs under Epic fac-as77.24, which the brief then had to name. A member below the priority floor whose Project Manager is not running gets its Notice held unread: ask the person to raise it or to wake it first.

2. **Write the brief** at `~/.local/state/factory/gm/councils/<date>-<slug>/brief.md`: the person's words unchanged, the facts you measured with their numbers and commands, the work already in flight by title and id, the same numbered questions for every member, and where to reply (`replies/pm-<folder>.md`, each member writing only its own file, then stopping). End it with "Building waits until the person has approved one decision." Done when a stranger could answer from the brief alone. Start `status.md`, which gets one dated line for each Notice sent, each reply received, the proposal, the person's answer and each part handed out.

3. **Send one Notice per member** with `~/.local/share/factory/bin/report-pm <project folder> "From the GM, on the person's word: <one line of what the person wants>. Read <brief path> and write your reply to <reply path>, then stop."` It opens a Project Manager that is not running, in a space that takes no focus, and leaves the Notice only once that session can read it. Keep the line on one line: a line break becomes a space.

4. **Wait for the replies.** Find each member's pane id in `herdr pane list` under the label `pm-<folder>`, after step 3 has opened any that were not running. Wait on every member at once with `python3 -I ~/.local/share/factory/skills/gm-council/scripts/watch-panes.py 600 <pane id>...`, which holds one herdr event subscription for 600 seconds (ten minutes: the 2026-12-13 trial's replies were all in within three minutes, and ten minutes leaves a slower member time to settle before you look again) and prints one line per message: `ack` alone when herdr accepts the subscription, `error <json>` when herdr refuses it (the watcher then exits 1 at once instead of waiting the ten minutes out), `error cannot connect to herdr at <path>: <reason>` when no herdr socket answers (the watcher then exits 1 at once), `error invalid JSON from herdr` when herdr sends a line that is not a JSON object (the watcher then exits 1 at once), and `HH:MM:SS <json>` for each status change, with the event's data cut to 300 characters so each event stays one short line you can scan, the pane and the reply file holding the full detail. A usage error or bad seconds exits 2 before it connects. Alternatively, wait on each member in turn with `herdr agent wait <pane id> --until idle --until done --timeout <ms>`. A settled pane is a signal to look, not a reply: done means the reply file exists. A member that settles `blocked` without a reply file is asking its own question; read it in `factory asks --open` and bring it to the person; their answer goes on that Ask with `factory answer`, as for any Ask. A member with no reply file 15 minutes after settling gets one more Notice naming the missing file; after that, tell the person which member has not answered.

5. **Write the proposal** in `proposal.md`: first where every member agrees, then each difference with the GM's one recommendation and the reply section it rests on, then the order of work. A difference over which project owns a job is a recommendation like any other, naming the Epic or review it changes. Done when every difference has exactly one recommendation.

6. **Bring the person one decision** in the GM's pane, in plain voice, with the proposal's path: what they approve in one sentence, the differences as one line each, and "Reply yes, or name the point to change."

7. **After the yes, hand each member its part** with `report-pm` again: "From the GM, on the person's word: the person approved <proposal path>. Your part: <steps and ids from the proposal>." Run any project-making step (`factory new <name>`) the proposal names first, after saying what it makes. Record the yes and each Notice in `status.md`. Each Project Manager then routes its part as an Idea: an open Epic's Owner plans it, or a new Epic's Owner does, and the Project Manager plans it itself only for an Epic opened before Owners existed.

## Channels weighed on 2026-12-13

| Channel | Use | Reason |
| --- | --- | --- |
| `report-pm` Notice | every message to a Project Manager | delivered as its own message, never through the text box, and opens a Project Manager that is not running |
| One reply file per member | every answer from a Project Manager | survives scrolling and compaction, and no two writers share a file |
| `herdr agent wait`, `events.subscribe` | knowing when to look | event driven; one subscription covers every member |
| `herdr agent prompt`, `pane send-text` | never for a Project Manager | types into the text box, where the person may be typing, and bypasses the Notice record |
| `herdr agent read`, `pane read` | a glance at a stuck pane | returns the last screen only; a long reply scrolls out of it |
