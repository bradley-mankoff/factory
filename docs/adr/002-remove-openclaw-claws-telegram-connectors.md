# ADR 002: Remove OpenClaw root and stem: no claws, no Telegram, no connectors

Status: decided on 2026-12-06, for Epic fac-38p (Bead fac-38p.3 carries this record).
Context: this ADR records the decision in the Factory repo, which holds the Factory source of truth in 2026-10-16-factory-stack.md and the Factory words in GLOSSARY.md. It supersedes ADR 001, which kept FactoryClaw on OpenClaw plus Telegram.

## Decision

OpenClaw leaves both Macs and the Factory core entirely, with nothing kept. No claw runs, no Telegram chat carries Factory messages, and no connector program stands between an Ask and the Human. A question for the Human is recorded on its Bead with `factory ask` and shown in full in the Project Manager's pane; the pane shows as blocked while the Ask is open, and Heeler alerts the phone. The Human answers by typing into the pane, from the Mac or from the phone through Heeler. A gate's demo video is named by its private link.

## Reasons (the Human's, 2026-12-06)

1. Heeler shows every pane on the phone without a terminal screen, and the herdr iOS app will do the same after the move to the herdr macOS app.
2. The claws had been off since 2026-12-04 with nothing missed.
3. Removing them takes out skills, pathways and several hundred counted lines.

## Consequences

The Factory core names no claw, no Telegram and no connector; the glossary drops those words, and the instructions describe only the pane, the blocked mark and Heeler. Install asks nothing about an outer layer and writes no claw file. A standing test fails when a shipped file names the removed layer again.
