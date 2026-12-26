# ADR 003: Reasons kept from the first design document

Status: recorded on 2026-12-25, when `docs/design.md` replaced the first design document. That document had grown to 236 KB, and these reasons stood nowhere else. Its text is in this repo's history at `2026-10-16-factory-stack.md`.

- **There is no poller and no dispatcher.** Two earlier systems grew around polling programs that held judgment as code, and became hard to manage.
- **The Factory has planning skills of its own.** Matt Pocock's, which they are adapted from, publish plans to GitHub issues or scratch files, and the Factory's plans live in Beads.
- **Runs use a pi folder of their own.** In the person's own folder, the tools of personal extensions ignore a step's `allowed_tools`, and personal skills leak into the work.
- **A destructive shell command is copied, not refused.** In one week 250 refusals would have prevented no damage.
- **Scouts and Runs keep no memory.** Beads holds what a project decided, and travels with the repo.
- **Jev was retired.** Over 21 Runs it ranked approved work above withheld work less often than chance would (AUC 0.37).
- **Herdsman is not used.** Archon runs steps side by side, and nothing else needs child panes.
- **Warming the prompt cache in the background is off.** From pi 1.5.1 its default sends billed calls between turns.
- **No session of the Factory runs in Claude Code.** The person's own hands-on work runs in pi too, and Claude Code is kept for the Claude bridge alone.
- **There is no cap on cost or tokens**, and that is accepted. pi has none to set, and Archon's `maxBudgetUsd` does nothing with pi.
- **There are no triage labels and no triage skill.** Work comes from the Human, or from an agent acting for him, and is treated alike.
