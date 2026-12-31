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
Manager and Run folders, so they use it.

Install ships no models: the Chains file it leaves, `~/.config/factory/chains.json`, is
blank, with no roles. So once a sign-in reaches this session, this step asks for each
role's models, offering only the models this Mac is signed in to, and writes each answer
through pi-chains-config, the settings program the pi-chains package ships. Ask the person
in this conversation which models, in order, each of the Factory's eleven roles should run
on (the Project Manager, the Epic Manager, the Epic Owner, the GM, the work agent, the work advisor,
the landing agent, the review, the Spec checker, the demo and the Scout), one answer per role in
that order, naming that role's models separated by commas, each a model name with a
thinking level after it when they want one other than the role's current first level, and
pass their answers to the command on its standard input. Or let them run the command in a
terminal and answer each prompt there, where the step lists the signed-in models to choose
from by number or name, so an answer there can be 1 high, 2 medium. An answer replaces that
role's whole Chain with the models typed, in order, so the person should list every model they
want the role to run on, fallbacks included; say that plainly before they answer. A blank answer
keeps that role's whole Chain as it is, fallbacks included, and writes nothing for it.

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

Say: "Install ships no models, and setup asks for each role's models: the models you chose
in step 1, offered only among the models this Mac is signed in to, are written to
`~/.config/factory/chains.json`. The eleven roles are the Project Manager, the Epic Manager,
the Epic Owner, the GM, the work agent, the work advisor, the landing agent, the review, the Spec checker,
the demo and the Scout."
At each prompt, an answer names that role's whole Chain in order, its models separated by
commas, and replaces its Chain with the models typed; a blank answer keeps its whole
Chain, fallbacks included. So a person who wants to change only a role's first model and
keep its fallbacks lists those fallbacks after the new first model in the same answer.
Claude is used only on a Mac installed with --claude, through the Claude bridge, which
uses the Claude Code sign-in: run `claude auth login` once in a terminal. Without that
sign-in Claude is simply not used, and each role runs on the next model in its Chain,
with no other harm.

Ask: "Do you want to change any role's models now?"

On a yes, run:

```bash
~/.local/share/factory/release/scripts/setup models --yes --edit
```

which asks each role again, then opens the Chains file when they asked for that, and then
refreshes both Factory pi folders' model catalogs so a model named there reaches the Runs'
catalog at once; or tell them to edit the shared Chains file by hand and run
`~/.local/share/factory/bin/refresh-models` afterwards for the same refresh. Say before they answer that what they type for a role replaces its whole
Chain, and that a blank keeps it as it is.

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

Before asking them to change any tick, point them to [what the Factory runs, contacts and records](PRIVACY.md): it lists every login job, server, scheduled contact and record, and which of them can be turned off.

Say: "The Factory has a few add-ons of its own, and there are two vetted packages that work
well with it but are not part of it. The Factory's add-ons are ticked except Archon's web
page; the vetted packages are not."

Show the two lists by running:

```bash
~/.local/share/factory/release/scripts/setup addons
```

The first list is the Factory's own add-ons: the commands, login jobs, Archon's web page
and the hub page install.sh writes outside the Factory's folders. All but Archon's web page
are ticked on a Mac that has not chosen yet, so Archon's web page does not run
unless the person ticks it. Tick it to start Archon's web page at login on this Mac alone,
so a Run's page opens from its Bead. After a Mac has chosen, the list shows what it has saved.
The second is two vetted packages, all unticked: pi-herdr-ding, which the Managers would
load, and pi-soft-delete, which the Managers and the Runs would. Ask which ones to change,
then run:

```bash
~/.local/share/factory/release/scripts/setup addons --yes
```

with `--on <name>` and `--off <name>` for each change they asked for.

The first list is saved in the Profile as PARTS, and a ticked package goes into ADDONS.
Both take effect the next time install runs, which also stops the login jobs of an add-on
that is now off, so run the installed install again now:

```bash
~/.local/share/factory/release/scripts/install.sh
```

A ticked package is also marked for the person's own pi, but install never writes there, so
do not tell them their own pi loads it. They can add it with
`pi install git:github.com/bradley-mankoff/<name>`.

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
