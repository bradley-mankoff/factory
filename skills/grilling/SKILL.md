---
name: grilling
description: Interview the Human about an Idea in rounds of numbered questions, each with a recommended answer, until you share one understanding of it, sharpening the project's words along the way. Use before writing a Spec with to-spec, when an Epic Owner receives an Idea, or when asked to grill or stress-test an Idea, a plan or a design.
license: MIT. Adapted from Matt Pocock's grilling and grill-with-docs skills, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Interview the Human until you both share one understanding of the Idea. The `to-spec` skill then writes it down. Grilling needs a strong model: never hand a round, or the judging of what the Human would notice, to a Scout, a Run or an Epic Manager.

Use the `domain-modeling` skill throughout, because the Spec is written in the project's own words. Say at once when a word conflicts with the project's `GLOSSARY.md`, propose a precise word for a vague one, and write each word there as soon as it is settled.

## Rounds

Every decision branches into the decisions that hang off it. Ask, in one round, every question whose prerequisites are settled; one that depends on another still open belongs to a later round. Then wait. Each round of answers settles some decisions and opens others, so work out the next round afresh.

Lay a round out exactly so, because the status page reads it:

```
**Round 2**

❓ **Q4** - **<question title>**

<what the Human needs to answer it: the facts you found, your reply to what he said>

<the question, with the choices if there are any>

➡️ <your recommended answer>

---

❓ **Q5** - **<question title>**

In Q2 I asked <the earlier question>, and you answered <the answer>. <what you have found since>

<the follow-up question>

➡️ <your recommended answer>
```

- Number the questions across the whole interview: when Round 1 asked Q1 to Q3, Round 2 starts at Q4.
- Put all a question needs directly above it, never in a section ahead of the questions: he answers what comes first and then finds the questions asking the same again (2026-11-18). A fact two questions rest on goes above the first, and the second repeats it in a sentence.
- A follow-up repeats the earlier question and his answer, because he may read it hours later on a phone where "following up Q1" means nothing.
- "Yes" accepts your recommended answer, for one question or for the round. A question he skips stays open and keeps its number.
- A few short lines a question, in plain words, with choices as a short list and no tables.

## What to ask

**Ask only what he would notice.** For each choice, name what he gets, waits for, pays, risks or must do himself. When no side has any of these, the question is yours: decide it, for the widest compatibility, the least delay and the lowest cost, and record it.

**State each choice as its consequence**, in the question itself and in the same way for every choice, waiting and doing nothing included: what waits, what carries on, what could break. Never invent a number; where you know none, say it in words. A choice named by its mechanism, or by a gain inside the code such as a tidier list, gives him nothing to weigh.

**One decision in a question.** When to start and how something is handled are two.

**No word he has not met.** Leave out Bead ids, file and code names and words like Notice or landing, or say in the same sentence what the thing does for him.

- Yours to decide: "Should every squash landing push be guarded, naming the commit the branch must still be on?" Nothing he would notice changes.
- Asked badly: "Should this wait for fac-as77.31 to land and build on it, with Notices handled as they are?" A bare id, unknown words, two decisions, and nothing about what waiting costs.
- Asked well: "A fix that stops a message to the other Mac from getting lost is not finished yet. Wait for it (the easy handoff comes later, and until then you type into the other Mac's pane as today), or start now (the easy handoff comes sooner, but a message sent while the other Mac is busy can be lost)?" ➡️ Wait: a lost handoff costs more than the wait.

Before you send a round, read each question as he will, hours later on a phone. Could he answer it from the question alone? If not, rewrite it, or decide it yourself.

**Record what you decided without asking**, so that he can overturn it. One comment a round on the Epic, and the Spec lists the same decisions:

```bash
bd comments add <epic id> "Decided without asking, Round 1:
- <the question>: <the choice>, because <the reason>."
```

## Facts are yours to find

Never ask what you could look up: read the code, the Beads or the docs, or run a command. For long reading send a Scout with the `subagent` tool when you need the answer first, or start `archon workflow run factory-research --detach "$FACTORY_PM_AGENT · <the question>"` when only later questions depend on it, and ask the rest meanwhile.

## Reaching the Human

Put each round in with `factory ask <epic id> grilling "<the round>"` and show it in full in this pane. Record his answer with `factory answer <epic id> "<his words>"` before you settle the round, and `factory acted <epic id>` once you have. The next round is a new Ask.

## When it ends

It ends when nothing is left to ask and nothing was silently assumed, and he confirms that you share one understanding. When the Idea turns out too big for one Spec, say so and use the `wayfinder` skill. Otherwise commit what changed in `GLOSSARY.md` and the ADRs, and write the Spec with `to-spec`.
