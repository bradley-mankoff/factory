# Setting up the Factory

You are the agent a newcomer asked, in loose words, to set up the Factory. Follow this page
in order, in your own words. Ask for a yes before each install, and run a step only after
they say yes; a no leaves that tool uninstalled, so stop and leave the Mac as it was.

Setup installs four core tools, connects GitHub, installs the Factory itself, then finishes
the choices that make it usable: the model roles, the folder new projects go in, the add-ons,
and the phone. Each core tool gets one line on why the Factory uses it, and then one question;
the GitHub connect has a skip, so a person with no GitHub account yet still gets a working
Factory. Nothing here adds anything to the person's own pi or changes its version: the Factory
keeps a pinned pi of its own under `~/.local/share/factory/pi`, and only that copy is
installed or upgraded.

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

## 4. Connect GitHub

Say: "GitHub holds each project's repo and its pull requests. Signing in opens your browser,
with GitHub's default permissions, and setup uses GitHub's private email address for your
commits, so your real one never reaches a repo."

Ask: "Connect GitHub now? Say yes to sign in in your browser, or skip for now and every
project stays on this Mac until you connect."

On a yes, run:

```bash
scripts/setup github --yes
```

Before you run it, tell the person that a one-time code and a link will appear in your output,
and that they should open the link and type the code. The command prints both and finishes once
they have approved in the browser; if the code expires before they do, run it again. It then
sets the name and the commit email their account gives, and prints the address commits will
carry.

If they would rather commit with their own email, run it with `--email`:

```bash
scripts/setup github --yes --email <their address>
```

The command warns that a real email reaches every commit they push and a public repo shows
it. Show them that warning before they decide.

On a skip, run:

```bash
scripts/setup github --skip
```

Every project stays on this Mac until they connect later with `scripts/setup github --yes`, then move it to GitHub with `factory publish <name>`, which switches it to pull requests.

## 5. herdr

Say: "herdr gives each Project Manager a pane to run in."

Ask: "Install herdr?"

On a yes, run:

```bash
scripts/setup herdr --yes
```

herdr is needed for Project Manager panes, but not to start setup. If its pi integration fails
when the Factory installs, that install prints a note and finishes; the pane state is the only
thing missing, and the person can repair herdr later.

## 6. The Factory

Say: "The Factory itself runs the Workflows that turn an Idea into merged code."

Ask: "Install the Factory now?"

On a yes, run:

```bash
scripts/setup factory --yes
```

When it finishes, tell the person the Factory is installed and ready for an Idea, then go on
with the choices below.

## 7. Models

Say: "The Factory's roles run on models you choose. If nothing is signed in yet, sign in once
in this pi session with `/login`; pi keeps that sign-in, and every Factory session uses it."

Ask: "Are you signed in to the model account you want the Factory to use?"

On a yes, run:

```bash
scripts/setup models --yes
```

It prints one line for each role, naming the model that role uses and the file that sets all
of them, `~/.config/factory/chains.json`. The four roles are the Project Manager, the spec
review, the work agent and the Scout. The step changes no model and installs no sign-in.
Claude runs only through the Claude bridge, which uses the Claude Code sign-in: run
`claude auth login` once in a terminal. Without that sign-in Claude is simply not used, and
each role runs on the next model in its Chain, with no other harm. If the person signed in
after the Factory installed, this step also links that sign-in into the Factory's Project
Manager and Run folders, so they use it.

If they want to change a role now, run:

```bash
scripts/setup models --yes --edit
```

or tell them to edit the Chains file by hand. If the step says no account is signed in, ask
them to type `/login` in this session and run the step again once they have.

## 8. The projects folder

Say: "New projects go in one folder. I suggest `~/Projects`."

Ask: "Use `~/Projects`, or name another folder?"

On a yes, run:

```bash
scripts/setup projects --yes
```

On "another" with no path named, run:

```bash
scripts/setup projects --yes --choose
```

The Mac's own folder chooser opens, starting in their home folder, so they pick the folder
the way they do in every other app, and can make a new folder from inside it. If they
press Cancel, the step changes nothing and says how to run it again.

On an answer that names a path, run:

```bash
scripts/setup projects --yes --path <folder>
```

The command makes the folder and records it in the Profile, where the new-project command
reads it.

## 9. Add-ons

Say: "The Factory has a few add-ons of its own, and there are extensions I have vetted that
work well with it but are not part of it. The Factory's add-ons are ticked; the vetted ones
are not."

Show the two lists by running:

```bash
scripts/setup addons
```

The first list is the Factory's own add-ons, all ticked: the commands and login jobs
install.sh writes outside the Factory's folders, beside archon-bar and bead-preview. The
second is the vetted extensions and plugins, all unticked, so nothing else outside the
Factory installs unless the person ticks it. Ask which ones to change, then run:

```bash
scripts/setup addons --yes
```

with `--on <name>` and `--off <name>` for each change they asked for.

The choice is recorded in the Profile. The commands and login-jobs add-ons take effect
the next time install.sh runs, so run it again now:

```bash
scripts/install.sh
```

archon-bar and bead-preview are recorded for their own installers, which install.sh
neither builds nor writes, so do not tell the person a ticked add-on of those two is
installed.

## 10. The phone

Say: "Heeler shows each Project Manager on your phone, and whether one waits on you."

Ask: "Set up Heeler now? Say yes to set it up, or no to leave the phone off for now."

On a yes, run:

```bash
scripts/setup phone --yes --heeler
```

The command prints the steps: install Heeler and Tailscale on the phone, turn on Remote Login on
the Mac, and pair Heeler with this Mac. Walk the person through each one.

On a no, run:

```bash
scripts/setup phone --yes --none
```

Tell them the phone stays off, and that they can add Heeler later with
`scripts/setup phone --yes --heeler`.
