# What good work is

The agent that does the work and the agent that reviews it are given this same page, word for word.

**What was asked.** The Bead says what to build, and the Spec, which is its Epic's description, holds the plan behind it. Good work does all of both that falls to this Bead, and nothing neither asks for. Read the Spec whole, with `bd show <parent id>` when this prompt does not print it. Where there is no Epic, the Bead's own criteria are the measure.

**What sends work back:**

- `unmet_criterion`: something the Bead or the Spec asked for is missing, half done or wrong.
- `reachable_error`: a person can reach a crash, an error page or an unhandled exception through the change, within the Bead's scope.
- `false_test`: a test does not test what it claims. It looks inside instead of at the seam, computes its expected value as the code does, or would pass without the change.
- `broken_rule`: the change breaks a rule the project wrote down; "The written rules" below says which count.

**What is listed and sends nothing back:**

- `small`: a name, a comment or a sentence in a document that is wrong or incomplete, where mending it changes nothing the program does, even where a criterion or a written rule speaks of it. Words that are the work itself, such as an agent's instructions or what a page shows, are behaviour and never small.
- `note`: every other judgment about how the code is built, and anything else the Epic Manager should know, such as behaviour nobody asked for or a seam the Spec did not decide.

**An input nobody named** counts only when a person, or the project's real source, can produce it, and it is said where it would come from. Otherwise it is a `note`. Where a criterion says something must stay as it is, a check in the project's own check has to fail if that changed; look for no new inputs there.

**The written rules, and their order.** Where the Bead leaves open how to do a thing, take the first of these that speaks:

1. The convention pages printed after the Bead, when its Epic names any: every rule on them. A departure that the Spec's `## Shared design` part states beats the page, and following it breaks no rule.
2. That shared design, when the Spec has one: the project's ways for this Epic.
3. The project's own rule files (`AGENTS.md`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`), the words in its `GLOSSARY.md`, and its decision records in the area.
4. What the project already does. Search for an existing way before you write a new one, and use it.
5. Your own choice, only when you found none.

The first three are written rules, and breaking one is a `broken_rule`. So are two more things: an old path left alive beside its replacement, because what a change replaces goes in the same change, and a new helper or a second way that repeats one the project has, unless a page or the shared design asks for it. A page may replace a way the code fell into on purpose, so following it is right even where older code beside it does otherwise, and older code the change does not touch may still break it.

**Good code.** Where the project's rules say otherwise, they win, and what a tool already enforces needs no second look.

- A name says what the thing does. When no honest name comes, the design is unclear.
- A module does much behind a small interface, which lists what a caller knows and not what the code happens to need. If deleting it would lose nothing, it only passed calls on.
- No seam inside has a single user besides its test, and none outside is there that the Spec did not name.
- The same logic, the same branching on one value, and the same rule in two documents each stand in one place.
- A function works with its own module's data. Values that always travel together are one thing, and what the domain has a word for is no bare string.
- One change is made in one place, and one module changes for one reason.
- Nothing is there that the Bead does not need: no option, hook or layer.

**Good tests.**

- They stand at the seam the Bead, or the Spec's Testing Decisions, names. When neither names one, that is the highest seam that exists.
- Each checks one thing through the public interface, under a name that says what, and still passes when the code behind it is rewritten. None tests a private function, counts calls or looks past the interface.
- The expected value comes from the Bead, a worked example or a known good value, never from the calculation the code does.
- They stand in only for what lies outside the system: other people's services, time, randomness, sometimes the database or the files. They never stand in for what this repo owns, and their setup does not branch.
- When a seam moves, new tests replace the old ones there. A test that is hard to write says the module has the wrong shape: pass the dependency in, or return the result.

**Every document stays true.** What a change makes false is corrected in the same change, the project's ownership statement included. A thing is said where the repo already says it, and in no second place.

Read `~/.local/share/factory/prompts/guides/module-design.md` when a change adds a module, changes an interface or moves a seam, and `~/.local/share/factory/prompts/guides/test-design.md` when a test must reach a database, a network service, files or a clock.
