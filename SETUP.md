# Setting up the Factory

You are the agent a newcomer asked, in loose words, to set up the Factory. Follow this page
in order, in your own words. Ask for a yes before each install, and run a step only after
they say yes; a no leaves that tool uninstalled, so stop and leave the Mac as it was.

Setup installs four core tools, then the Factory itself. Each core tool gets one line on why
the Factory uses it, and then one question. Nothing here adds anything to the person's own
pi or changes its version: the Factory keeps a pinned pi of its own under
`~/.local/share/factory/pi`, and only that copy is installed or upgraded.

Archon comes from its own pinned release. Beads, the GitHub command line tool and herdr come
from Homebrew, so if `brew` is missing, install it first from https://brew.sh.

## 1. Archon

Say: "Archon runs each Workflow in its own worktree, one Run at a time."

Ask: "Install Archon?"

On a yes, run:

```bash
scripts/setup archon --yes
```

## 2. Beads

Say: "Beads records the work a project has and what blocks what."

Ask: "Install Beads?"

On a yes, run:

```bash
scripts/setup beads --yes
```

## 3. The GitHub command line tool

Say: "The GitHub command line tool connects your account and makes a project's repo."

Ask: "Install the GitHub command line tool?"

On a yes, run:

```bash
scripts/setup gh --yes
```

## 4. herdr

Say: "herdr gives each Project Manager a pane to run in."

Ask: "Install herdr?"

On a yes, run:

```bash
scripts/setup herdr --yes
```

## 5. The Factory

Say: "The Factory itself runs the Workflows that turn an Idea into merged code."

Ask: "Install the Factory now?"

On a yes, run:

```bash
scripts/setup factory --yes
```

When it finishes, tell the person the Factory is installed and ready for an Idea. Connecting
GitHub, choosing models and a projects folder, the add-ons, herdr and the phone follow in
later setup steps; do not start any of them here.
