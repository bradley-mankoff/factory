# The Factory's Workflows

Pick the one that fits the Bead. Each file says at its steps why they are so. To write or fork one, use the `write-workflow` skill.

| Workflow | For | How to start it |
|---|---|---|
| `factory-build` | Code that will be built on. Up to three rounds of work, checks and a spec review, so a refusal inside the Bead is reworked in the same Run. When the review approves, the builder mends the small things it listed in one more pass, the full check runs and the work lands. A Bead labelled `demo` also records a video and waits for the Human's yes before it lands. | `archon workflow run factory-build --detach "<pane> · <bead id>"` |
| `factory-task` | One step with no review: a question answered, or a change the Bead spells out exactly. | the same way |
| `factory-research` | A question that needs reading: two Scouts look, a third combines what they found. Changes nothing. | the message ends in the question |
| `factory-epic-review` | A whole Epic, judged as one change before it lands, and then landed. | `--from <epic branch> --base <landing branch>`, the message ends in the Epic's id |
| `factory-resolver` | An Epic that no longer fits onto newer work. `factory land` starts it. | not by hand |
| `factory-register` | Registers a repo with Archon. Install starts it. | not by hand |

**What a build gives back.** The Notice says how it ended and gives the command that removes its worktree. Each round's refusal leaves its findings on the Bead, each with its class: an unmet criterion, an error a person can reach, a test that does not test what it claims, or a broken written rule withholds approval, and the next round reworks what is inside the Bead; a small thing (a name, a comment or a sentence in a document) is mended by the builder in one more pass in the same Run, with no review after it; a note goes to the Epic Owner. To go on from a withheld Run, start the same Workflow with `--adopt <run id>` and the same message and check.

**A narrower check** for the work and the reviews: `--input check_command='<command>'`. The project's full check still runs before anything lands. A check sees the branch and commit it is judged against as `FACTORY_BASE_BRANCH` and `FACTORY_BASE_COMMIT`.
