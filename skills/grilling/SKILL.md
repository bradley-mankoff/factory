---
name: grilling
description: Interview the Human about an Idea in rounds of numbered questions, each with a recommended answer, until you share one understanding. Use before to-spec, when an Epic Owner receives an Idea, or when asked to grill an Idea, plan or design.
license: MIT. Adapted from Matt Pocock's grilling and grill-with-docs skills, copyright 2026 Matt Pocock; full text in LICENSE.txt beside this file.
---

Interview the Human until you share one understanding of the Idea; `to-spec` then writes it down. Grilling needs a strong model: never hand a round, or judging what he would notice, to a Scout, a Run or an Epic Manager.

Use `domain-modeling` throughout, as the Spec uses the project's words. Say at once when a word conflicts with `GLOSSARY.md`, propose a precise word for a vague one, and write each word there as soon as it is settled.

Before the first round, read "What a Spec is checked for" in the `to-spec` skill, so your questions settle what that fresh reading will look for.

## Rounds

Every decision branches into those hanging off it. Ask, in one round, every question whose prerequisites are settled; one depending on another still open belongs to a later round. Then wait: each round's answers settle some decisions and open others, so work out the next afresh.

Put a round in as its parts, drawn alike on every screen, its readable text written from the same parts, so it may be worded freely:

```bash
factory ask <epic id> grilling --round <<'EOF'
{"heading": "Round 2", "questions": [{"number": 4, "title": "...", "text": "...", "recommended": "..."}]}
EOF
```

The heading and a question's text may be left out; its number, title and recommended answer may not, and a round given as plain words is refused. Each `text` holds what he needs to answer: facts found, your reply to what he said, and the question with its choices.

- Number the questions across the whole interview: when Round 1 asked Q1 to Q3, Round 2 starts at Q4.
- Put all a question needs in its text, never in a section ahead of the round: he answers what comes first and then finds the questions asking the same again (2026-11-18). A fact two questions rest on goes in the first one's text, and the second repeats it in a sentence.
- A follow-up repeats the earlier question and answer, as he may read it hours later on a phone where "following up Q1" means nothing.
- "Yes" accepts your recommended answer, for one question or for the round. A question he skips stays open and keeps its number.
- A few short lines a question, in plain words, with choices as a short list and no tables.

## What to ask

**Ask only what he would notice.** For each choice, name what he gets, waits for, pays, risks or must do himself. When no side has any of these, the question is yours: decide it yourself, for widest compatibility, least delay and lowest cost, and record it.

**State each choice as its consequence**, in the question itself and in the same way for every choice, waiting and doing nothing included: what waits, what carries on, what could break. Never invent a number; where you know none, say it in words. A choice named by mechanism, or by a gain inside the code like a tidier list, gives him nothing to weigh.

**One decision in a question.** When to start and how something is handled are two.

**The Epic's level, in the first round.** Unless the Human named a level with the Idea, one question of the first round asks at which level this Epic stands, P0 to P4, in the consequence words above: what stands before it and what after it at that level, and that until he answers it stands at the end of P4 while its plan goes on. An Epic is placed only on his word: on his answer the asking agent runs `factory place <epic id> <level>`, which puts it at the end of that level. When no round is needed, that question is asked alone.

**No word he has not met.** Leave out Bead ids, file and code names and words like Notice or landing, or say in the same sentence what the thing does for him.

- Yours to decide: "Should every squash landing push be guarded, naming the commit the branch must still be on?" Nothing he would notice changes.
- Asked badly: "Should this wait for fac-as77.31 to land and build on it, with Notices handled as they are?" A bare id, unknown words, two decisions, and nothing about what waiting costs.
- Asked well: "A fix that stops a message to the other Mac from getting lost is not finished yet. Wait for it (the easy handoff comes later, and until then you type into the other Mac's pane as today), or start now (the easy handoff comes sooner, but a message sent while the other Mac is busy can be lost)?" ➡️ Wait: a lost handoff costs more than the wait.

Before sending, read each question as he will, hours later on a phone: could he answer from it alone? If not, rewrite it or decide it yourself.

**Record what you decided without asking**, so that he can overturn it. One comment a round on the Epic, and the Spec lists the same decisions:

```bash
bd comments add <epic id> "Decided without asking, Round 1:
- <the question>: <the choice>, because <the reason>."
```

## Facts are yours to find

Never ask what you could look up: read the code, the Beads or the docs, or run a command. For long reading send a Scout (`subagent`) when you need the answer first, or start `archon workflow run factory-research --detach "$FACTORY_PM_AGENT · <the question>"` when only later questions depend on it, and ask the rest meanwhile.

## Reaching the Human

Put each round in as above and show it in full in this pane, once. His answers come back by number, his words as he typed them; record a sentence he gives in the pane with `factory answer <epic id> "<his words>"` before you settle the round, and `factory acted <epic id>` once you have. The next round is a new Ask. Name a landing's change with `--change "<address or branch>"` before its question; leave it out when the Bead's branch is the one to show.

## When it ends

It ends when nothing is left to ask or silently assumed, and he confirms you share one understanding. If the Idea is too big for one Spec, say so and use `wayfinder`. Otherwise commit `GLOSSARY.md` and ADR changes, and write the Spec with `to-spec`.
