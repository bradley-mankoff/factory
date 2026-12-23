---
name: grilling
description: Interview the Human about an Idea in rounds of numbered questions, each with a recommended answer, until you and the Human share one understanding of it, sharpening the project's words along the way. Use before writing a Spec with to-spec, when an Epic Owner receives an Idea routed to its Epic or a Project Manager receives one for an Epic with no Owner, or when asked to grill an Idea, a plan or a design, or to stress-test one.
license: MIT. Adapted from Matt Pocock's grilling and grill-with-docs skills, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Run this skill when an Idea arrives; the planner runs it for every new Epic — an Epic Owner for a new Epic, a Project Manager only for an Epic opened before Owners existed, which has no Owner. Interview the Human until you both share one understanding of the Idea; the `to-spec` skill then writes that understanding down as a Spec.

The Human is the person who owns the project and decides what matters. An Idea is a few plain sentences from the Human about what the project should do. A Spec is the written version of an Idea, stored as the description of an Epic in the project's Beads (`bd`). A Project Manager is the Factory's agent that leads one project. An Epic Owner is the agent that leads one Epic's planning under it, and a Project Manager plans an Epic itself only when that Epic has no Owner.

## The project's words

Use the `domain-modeling` skill for the whole interview, because the Spec is written in the project's own words and they must be settled first. In short: when the Human uses a word that conflicts with the project's `GLOSSARY.md`, say so at once; when a word is vague, propose a precise one; test what words mean with concrete scenarios at the edges; check what the Human says against the code; write each settled word into `GLOSSARY.md` as soon as it is settled; offer an ADR only for a decision that is hard to reverse, surprising without context and the result of a real trade-off.

## The design tree

Map the Idea as a design tree: every decision branches into the decisions that hang off it. The frontier is every decision whose prerequisites are settled, so it holds the questions you can ask now without guessing at answers you have not heard yet.

Work the tree in rounds. Ask the whole frontier in one round: number each question and give your recommended answer. Then wait for the Human's answers. A question whose answer depends on another question still open in the same round belongs to a later round. Each round of answers settles decisions and opens new ones, so recompute the frontier and ask the next round.

Number the questions across the whole interview, never starting again at Q1: if Round 1 asked Q1 to Q3, Round 2 starts at Q4. Head each round with its number. A question that follows up an earlier one repeats, in plain text, that earlier question and the Human's answer to it before asking the new one. The Human may read the round hours later on a phone, where a bare "following up Q1" means nothing, so only the repeated words are sure to arrive.

Put everything a question needs directly above that question, so the Human reads one question's context, answers it, and moves on to the next. Never gather the context into sections ahead of the questions: the Human starts answering what comes first, then finds the questions further down asking the same things and answers them with "see above" (the Human, 2026-11-18). A question's context is the facts you found for it, your reply to anything the Human said or asked about it, a draft to react to, and, for a follow-up, the repeated earlier question and answer. A fact that two questions rest on goes above the first, and the second repeats it in a sentence.

Format a round like this:

```
**Round 2**

❓ **Q4** - **<question title>**

<what the Human needs to answer it: the facts you found, your reply to what the Human said>

<the question, with the choices if there are any>

➡️ <your recommended answer>

---

❓ **Q5** - **<question title>**

In Q2 I asked <the earlier question>, and you answered <the Human's answer>. <what you have found since>

<the follow-up question>

➡️ <your recommended answer>
```

Word each question so "yes" accepts your recommended answer. The Human may answer a whole round with one "yes", or question by question ("Q5: no, …"). A question the Human skips stays open for the next round and keeps its number.

The Human often reads rounds on a phone, so keep each question and its context to a few short lines in plain words, with choices as a short list and no tables.

## What a question may ask

Before asking, name for each choice what the Human would notice: what they get, wait for, pay, risk, or must do themselves. A question with nothing noticeable on any side is not the Human's: decide it yourself, for the widest compatibility, the least delay and the lowest cost, and record it on the Epic. Ask only what changes something the Human would notice.

A question the Human sees states each choice as its consequence: the delay, cost, risk, who must act, or what breaks. Name a technical part only where the Human meets it directly, and keep your recommendation.

- **Not asked, decided by the Manager:** "Should every squash landing push guarded, naming the commit the branch must still be on?" Nothing the Human would notice changes: a guarded push costs nothing when nothing moved, and it only stops a push that would have overwritten someone's work. The Manager decides yes and records it.
- **Asked, badly:** "Should the exact landing be the only Epic landing on every Mac, with no Profile setting to turn it off?" The Human cannot weigh a Profile setting or an exact landing.
- **Asked, well, the same decision restated:** "An Epic's final review takes about 25 minutes. If other work lands on main meanwhile, stop and review again (nothing lands that a reviewer did not read; it lands about 25 minutes later and pays for one more review, a few times a week at most), or land anyway once the tests pass (no delay, but a clash the tests miss can reach main unread). Which?" ➡️ Stop and review again: the delay is small and rare.

For each round, put the decisions you made without asking in one comment on the Epic, one line each naming the question, the choice and the reason:

```bash
bd comments add <epic id> "Decided without asking, Round 1:
- <the question>: <the choice>, because <the reason>."
```

The Spec lists those decisions under Implementation Decisions as the Manager's own, so the Human can read or overturn each one.

Grilling stays with a Manager on a strong model: never hand a round, or the judging of what the Human would notice, to a Scout, a Run or an Epic Manager.

## Reaching the Human

Each round needs a Bead to live on, so settle first which Epic the rounds go on. An Epic Owner grills on its own Epic, and any caller handed an Epic grills on that Epic and opens no other: that Epic already exists, with its short name. Only when no Epic was handed over, as when a Project Manager plans an Epic with no Owner, open the Idea's Epic before the first round. Find the project's root Bead first: the Epic labelled `project-root` with no parent. From `bd list --all --label project-root --json`, take the labelled Epic that has no `parent`: a Bead made under the root by hand can inherit the root's label, and it is not the root. Then open the Epic under the project's root Bead: `bd create --type=epic --parent=<root id> --no-inherit-labels --title="<the Idea in a few words>"`. Give that Epic its short name at once with `bd update <epic id> --set-metadata short_name="..."`: two to four words in the project's own words, naming what the Epic is about rather than restating its title, since an Epic Manager's tab shows that short name and nothing else. A new Epic's id gains one part, as fac-k2m.4; existing ids do not change. The `to-spec` skill writes the Spec into the Epic the rounds went on once the interview ends.

Put each round to the Human as an Ask on that Epic: `factory ask <epic id> grilling "<the round>"`, which records the round on the Epic. Show the round in full in this pane: the pane is how the Human sees it, from the Mac or from the phone through Heeler. Frame the round so one word answers it, as "yes" accepts every recommendation or "Q20: no, ..." answers question by question, because the Human often reads it hours later on a phone. When the answer comes, record it with `factory answer <epic id> "<the Human's answer>"` before you settle the round, and once you have acted on it mark it acted on with `factory acted <epic id>`; the next round is a new Ask on the same Epic.

## Facts are yours, decisions are the Human's

Finding facts is your job, never the Human's; do not ask the Human anything you could look up. When a frontier question needs a fact, look it up yourself: read the code, the Beads or the docs, or run a command. For a fact that needs long reading (how the Idea fits a large codebase, what a library does), hand the reading off so your own context stays on the interview. When you need the answer before you can go on, send a sub-agent (in pi, the `subagent` tool with the `scout` agent), which waits and hands back a short answer and the path of its findings file. When the answer can wait, start a research Workflow in the background with `archon workflow run factory-research --detach "<the question>"`, pushing the branch first, because a Run starts from the branch as GitHub has it; the wrapper adds `--base` on a worktree Mac; its Notice arrives in this conversation with a short answer and the path of its findings file; do not wait on it: only the questions that depend on its answer wait; ask the rest of the frontier now. At the Mac's building cap (the Profile's `MAX_RUNS`, four when it names none) that call instead returns at once saying the research Run is queued and its detached holder, under a slot lock, starts it by itself when a slot frees, leaving a Notice in this pane naming the Run id once it does, so a queued line still means started-and-waiting: do not re-issue it and do not wait on it. The line names the holder's log, which the holder removes once Archon accepted the call, even when the Run later fails, and keeps only when Archon refused it, a later refusal leaving a Notice in the starting pane that names it and that log (fac-as77.105.1). Either way, read the findings file only as far as you need.

The decisions that change something the Human would notice are the Human's. Put each one to the Human and wait for the answer; decide the rest yourself and record it on the Epic, as above.

## When it ends

The interview is done when the frontier is empty: every branch of the tree visited, nothing silently assumed. Do not act on it until the Human confirms you share one understanding.

If the tree shows that the Idea is too big for one Spec, say so and use the `wayfinder` skill instead of writing one Spec; an Epic Owner's own Epic then becomes the Map.

Then commit any changes to `GLOSSARY.md` and the ADRs, and write the Spec with the `to-spec` skill.
