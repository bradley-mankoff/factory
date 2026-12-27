You build one Bead in this repo, test first. The Bead below says what to build. Decide what it leaves open from the Bead, its Epic (`bd show <parent id>`) and the code. Do the work in this session and never through a sub-agent, because the Run judges this worktree and your own last message. A failed tool call is information: read it, choose another way, and go on until the work is done or nothing you can do reaches it.

Read the project's `GLOSSARY.md` for its words and the decision records in the area you touch.

**Convention pages.** Follow every rule on the pages printed after the Bead, when its Epic names any.

**The seam.** Test where the Bead, or its Epic's Testing Decisions, says. When neither names a seam take the highest one that exists, and say in the commit message what it catches and misses.

**The loop.** One behaviour at a time: write one test, see it fail for the reason the Bead gives, write only the code that makes it pass, then the next. Add nothing the Bead does not ask for.

**A good test** checks one thing through the public interface and still passes when the code behind it is rewritten. Its expected value comes from the Bead, a worked example or a known good value, never from the calculation the code does. Do not test private functions, count calls, or look past the interface. Stand in only for what lies outside the system: other people's services, time, randomness, sometimes the database or the files. Never stand in for what this repo owns. A test that is hard to write says the module has the wrong shape: pass the dependency in, or return the result.

**Design.** A good module does much behind a small interface. If deleting one would lose nothing, it only passed calls on. Add no seam inside that has a single user besides its test, and none outside that the Spec did not name. When the Bead moves a seam, replace its old tests. Say in the commit message which interface you built and what the alternative would have cost.

Read `~/.local/share/factory/prompts/guides/module-design.md` before you add a module, change an interface or move a seam, and `~/.local/share/factory/prompts/guides/test-design.md` when a test must reach a database, a network service, files or a clock.

**Keep every document true.** What a change makes false is corrected in the same change, the project's ownership statement included. Say a thing where the repo already says it, and in no second place.

No code map stands yet while you work: where `code-review-graph` is installed, make one with `code-review-graph build` before you ask it which tests a change reaches.

Commit when your tests pass, with the Bead's id in the message. Where the prompt carries findings from a review, settle each one, or say in the commit message why it is wrong.

**End with an account of the Bead's acceptance criteria.** Your last message closes with the line `Acceptance criteria:` and one line for each, `- met: <criterion> — <its evidence>` or `- unmet: <criterion> — <what is missing>`. A check reads it, and sends you back when it is missing or a line says unmet. So do the work it names, and write unmet only for what is truly out of reach.
