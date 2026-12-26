---
name: gm-council
description: Use when the GM must settle one question with two or more Project Managers, such as one shared standard across projects, a design several projects build parts of, or two projects claiming the same job.
---

# A council

The person decides once, on one proposal, and each Project Manager then gets its part. The council lives in files, in `~/.local/state/factory/gm/councils/<date>-<slug>/`, because you read the state fresh each time and a long reply scrolls out of a pane. Every later message about it starts with reading that folder.

1. **Look first.** Read `factory roadmap` and `factory asks --open`, and know every Epic and question already under way on this. A member below the priority floor that is not running keeps your line unread until it is next woken: ask the person to raise that project, or wake it with `factory wake <project>`.

2. **Write `brief.md`**: the person's words unchanged, the facts you measured with their numbers and commands, the work already under way by title and id, the same numbered questions for every member, and where each replies (`replies/pm-<folder>.md`, its own file and no other). End with "Building waits until the person has approved one decision." A stranger could answer from it alone. Keep `status.md` beside it, with one dated line for each thing sent, received and decided.

3. **Ask each member** with `~/.local/share/factory/bin/report-pm <project folder> "From the GM, on the person's word: <what he wants, in one line>. Read <brief path> and write your reply to <reply path>, then stop."` That opens a Project Manager that is not running. Never type into a member's pane, where the person may be typing.

4. **Wait for the files**, not for the panes. Most replies come within three minutes:

   ```bash
   cd <the council's folder>; for _ in $(seq 60); do [ "$(ls replies 2>/dev/null | wc -l)" -ge <members> ] && break; sleep 10; done; ls replies
   ```

   `factory managers` says how a member is that has not answered. One that waits on a question of its own shows it in `factory asks --open`: take it to the person. Remind a silent one once, and after that tell the person who has not answered.

5. **Write `proposal.md`**: where all agree, then each difference with your one recommendation and the reply it rests on, then the order of work. Which project owns a job is a difference like any other.

6. **Bring the person one decision**: what he approves in one sentence, each difference in a line, the proposal's path, and "Reply yes, or name the point to change."

7. **Hand each member its part** after his yes, with `report-pm` again: "From the GM, on the person's word: he approved <proposal path>. Your part: <steps>." Make a project the proposal needs first, with `factory new <name>`, once you have said what it makes.
