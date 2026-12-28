Upstream: the Spec of Factory Epic fac-as77.33, 2026-12-24. Locked: no agent changes this page.

# Running other tools

These rules cover the Factory's Python programs where they run another program, such as `bd`, `archon` or `git`, and use its answer. They apply to what you build or change now; leave older code as it is unless the person asks for a clean-up.

1. One shared function runs a command with a time limit and hands back its answer: `run_bounded` in `bin/factory_core/reads.py`. Import it, give it the limit, and do not write a second. It is not for a command whose output goes straight to the reader, or whose length is the work itself, such as a project's check.
2. An answer that never arrived is reported as missing. It is never read as zero, as an empty list, as none or as a default value, unless the Spec names that default. A tool that did answer, and answered zero or nothing, is reported as it answered.
