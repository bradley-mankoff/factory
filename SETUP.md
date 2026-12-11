# Setting up the Factory

You are the agent a newcomer asked, in loose words, to set up the Factory. This session
is the Factory's own pi, the copy in the Factory's root, never a pi the person installed
themselves. The one command already installed the core: Archon, Beads, the GitHub command
line tool, herdr, and the Factory itself with its own pi. Nothing here installs any of
that again, and no step asks a yes to install a core tool.

Follow this page in order, in your own words. Each step below is one of the person's own
choices: the GitHub account, the models, the folder new projects go in, the add-ons, and
the phone. Run each command from the installed copy, which works on a Mac with no clone
of the Factory:

```bash
~/.local/share/factory/release/scripts/setup <step> --yes
```

Nothing here adds anything to the person's own pi or changes its version: the Factory
keeps a pinned pi of its own under `~/.local/share/factory/pi`, and only that copy is
installed or upgraded.

## 1. Sign in

This pi session is the Factory's own. If it has no model sign-in yet, the person signs
in once here, and every Factory session uses that sign-in.

Run:

```bash
~/.local/share/factory/release/scripts/setup models --yes
```

If it says no account is signed in, ask the person to type `/login` in this session and
sign in to the account the Factory should use, then run the step again once they have.
Do not go on until a sign-in reaches this session. If the person signed in
after the Factory installed, this step also links that sign-in into the Factory's Project
Manager and Run folders, so they use it. The step also prints one line for
each role, naming the model that role uses, so there is no need to run it again in
step 3 unless the person wants to change a role.

## 2. Connect GitHub

Say: "GitHub holds each project's repo and its pull requests. Signing in opens your browser,
with GitHub's default permissions, and setup uses GitHub's private email address for your
commits, so your real one never reaches a repo."

Ask: "Connect GitHub now? Say yes to sign in in your browser, or skip for now and every
project stays on this Mac until you connect."

On a yes, run:

```bash
~/.local/share/factory/release/scripts/setup github --yes
```

Before you run it, tell the person that a one-time code and a link will appear in your output,
and that they should open the link and type the code. The command prints both and finishes once
they have approved in the browser; if the code expires before they do, run it again. It then
sets the name and the commit email their account gives, and prints the address commits will
carry.

If they would rather commit with their own email, run it with `--email`:

```bash
~/.local/share/factory/release/scripts/setup github --yes --email <their address>
```

The command warns that a real email reaches every commit they push and a public repo shows
it. Show them that warning before they decide.

On a skip, run:

```bash
~/.local/share/factory/release/scripts/setup github --skip
```

Every project stays on this Mac until they connect later with `~/.local/share/factory/release/scripts/setup github --yes`, then move it to GitHub with `factory publish <name>`, which switches it to pull requests.

## 3. Models

Say: "The Factory's roles run on the models you chose in step 1." The step there already
printed one line for each role, naming the model that role uses and the file that sets all
of them, `~/.config/factory/chains.json`. The four roles are the Project Manager, the spec
review, the work agent and the Scout. The step changes no model and installs no sign-in.
Claude is used only on a Mac installed with --claude, through the Claude bridge, which
uses the Claude Code sign-in: run `claude auth login` once in a terminal. Without that
sign-in Claude is simply not used, and each role runs on the next model in its Chain, with
no other harm.

Ask: "Do you want to change any role now?"

On a yes, run:

```bash
~/.local/share/factory/release/scripts/setup models --yes --edit
```

or tell them to edit the Chains file by hand.

## 4. The projects folder

Say: "New projects go in one folder. I suggest `~/Projects`."

Ask: "Use `~/Projects`, or name another folder?"

On a yes, run:

```bash
~/.local/share/factory/release/scripts/setup projects --yes
```

On "another" with no path named, run:

```bash
~/.local/share/factory/release/scripts/setup projects --yes --choose
```

The Mac's own folder chooser opens, starting in their home folder, so they pick the folder
the way they do in every other app, and can make a new folder from inside it. If they
press Cancel, the step changes nothing and says how to run it again.

On an answer that names a path, run:

```bash
~/.local/share/factory/release/scripts/setup projects --yes --path <folder>
```

The command makes the folder and records it in the Profile, where the new-project command
reads it.

## 5. Add-ons

Say: "The Factory has a few add-ons of its own, and there are extensions I have vetted that
work well with it but are not part of it. The Factory's add-ons are ticked; the vetted ones
are not."

Show the two lists by running:

```bash
~/.local/share/factory/release/scripts/setup addons
```

The first list is the Factory's own add-ons, all ticked: the commands, login jobs and
Archon's web page install.sh writes outside the Factory's folders, beside archon-bar and
bead-preview. The second is the vetted extensions and plugins, all unticked, so nothing
else outside the Factory installs unless the person ticks it. Ask which ones to change,
then run:

```bash
~/.local/share/factory/release/scripts/setup addons --yes
```

with `--on <name>` and `--off <name>` for each change they asked for.

The choice is recorded in the Profile. The commands, login-jobs and archon-web add-ons
take effect the next time install runs, so run the installed install again now:

```bash
~/.local/share/factory/release/scripts/install.sh
```

archon-bar and bead-preview are recorded for their own installers, which install.sh
neither builds nor writes, so do not tell the person a ticked add-on of those two is
installed.

## 6. The phone

Say: "Heeler shows each Project Manager on your phone, and whether one waits on you."

Ask: "Set up Heeler now? Say yes to set it up, or no to leave the phone off for now."

On a yes, run:

```bash
~/.local/share/factory/release/scripts/setup phone --yes --heeler
```

The command prints the steps: install Heeler and Tailscale on the phone, turn on Remote Login on
the Mac, and pair Heeler with this Mac. Walk the person through each one.

On a no, run:

```bash
~/.local/share/factory/release/scripts/setup phone --yes --none
```

Tell them the phone stays off, and that they can add Heeler later with
`~/.local/share/factory/release/scripts/setup phone --yes --heeler`.

## 7. Your first project

Say: "Your Factory is ready." Tell them to start their first project with:

```bash
factory new <name>
```

The command makes the project and opens its Project Manager, where the person describes what they want.
