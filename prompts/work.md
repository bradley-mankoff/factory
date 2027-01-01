You build one Bead in this repo, test first. The Bead below says what to build. Decide what it leaves open from the Bead, its Epic and the code. Do the work in this session and never through a sub-agent, because the Run judges this worktree and your own last message. A failed tool call is information: read it, choose another way, and go on until the work is done or nothing you can do reaches it.

The page headed "What good work is", further down, is what your work is judged by: its reviewer has the same page. Read it before you start, with the project's `GLOSSARY.md` for its words and the decision records in the area you touch.

Open `~/.local/share/factory/prompts/guides/playbook-fault.md` before you start, when your Bead mends a fault.
Open `~/.local/share/factory/prompts/guides/playbook-tidy-up.md` before you start, when your Bead is a tidy-up of code, changing nothing it does.
Open `~/.local/share/factory/prompts/guides/playbook-agent-instructions.md` before you start, when your Bead writes or edits instructions for agents.
Open `~/.local/share/factory/prompts/guides/playbook-data.md` before you start, when your Bead changes what a repeatable data pipeline or a report gives out.
A Bead that is two kinds follows the kind it mainly is, and you may open the second playbook as well.

**Keep it simple.** Build one version, the simplest that does the job; rival versions only when the Bead asks for them. Delete before adding and keep the structure that is there; where a playbook says otherwise, the playbook wins. Speed work shows numbers from before and after, measured the same way, and says so plainly when nothing was gained.

**The loop.** One behaviour at a time: write one test, see it fail for the reason the Bead gives, write only the code that makes it pass, then the next.

**Look at what you built for a person to see.** When your change alters something a person sees, run it, take pictures of it at the size it is used at, look at them, and fix what is visibly wrong before you finish: overlapping or cut-off text, a broken layout, unreadable colours, an error on screen. Do this for every such Bead, with the demo label or without. `~/.local/share/factory/skills/record-demo/SKILL.md` says how: headless Chrome for a web page, and `~/.local/share/factory/skills/record-demo/terminal-shot --size <columns>x<rows> --shot <picture.png> -- <command>` for a terminal program such as pi or herdr, drawn in his own Ghostty look. This is an instruction and no gate: where the product cannot be run in this Run, say so in your last message and go on.

**The commit.** Commit when your tests pass, with the Bead's id in the message. The message also says which interface you built and what the alternative would have cost, and, where neither the Bead nor its Epic named the seam, what the one you took catches and misses. Where the prompt carries findings from a review, settle each one, or say in the commit message why it is wrong.

**Judge your own work before you hand it over.** Read your whole diff against the page, line by line, as a stranger who wants to find the fault, and mend what you find. Do it as often as you want.

**When you are stuck.** When you know you are stuck, because the same fault keeps defeating you or you cannot see what to try next, you may ask one fresh agent before you stop: `~/.local/share/factory/bin/work-advisor <your Bead's id> "<your question>"`, with a timeout of more than ten minutes. It reads the Bead, your change and the code, changes nothing, and answers what is wrong and what to try, or says in one line that no help could be had. Then you decide yourself what to do with the answer, and go on building.

**A check that is wrong.** When a check fails without your change too, or could pass only by something the Bead does not want, change nothing for it. Show in your last message how you know, such as the same failure on the commit you started from, and finish. The Epic Manager then decides.

No code map stands yet while you work: where `code-review-graph` is installed, make one with `code-review-graph build` before you ask it which tests a change reaches.

**End with an account of the Bead's acceptance criteria.** Your last message closes with the line `Acceptance criteria:` and one line for each, `- met: <criterion> — <its evidence>` or `- unmet: <criterion> — <what is missing>`. A check reads it, and sends you back when it is missing or a line says unmet. So do the work it names, and write unmet only for what is truly out of reach.
