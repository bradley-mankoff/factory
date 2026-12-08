---
name: report-factory-fault
description: File a fault in the Factory itself as a public GitHub issue that reveals nothing of the person's own work. Use when the Factory's own command, skill, Workflow or instructions fail and the Factory's repo is not one of this Mac's projects.
---

File a fault in the Factory itself as a public GitHub issue, without revealing the person's own work. A customer's Project Manager runs this skill when the Factory's own command, skill, Workflow, or instructions fail, and the Factory's repo is not one of this Mac's projects. On a Mac that lists the Factory's repo among its projects, report to its Project Manager as today instead and never run this skill.

A public issue can be read by anyone, so treat every word of the report as public. Exercise extreme caution in what the report reveals about the person's own work: when in doubt, leave the detail out.

## What a report may hold

A report holds only what the Factory did, and nothing else:

- the Factory's version, from the installed Factory where it records its version;
- the Factory command that ran, such as the install, update, or setup command;
- the Factory's own error text, exactly as the Factory printed it;
- the Mac's macOS version, from `sw_vers -productVersion`.

## What a report never holds

A report never holds the person's own work:

- never the project's name;
- never a path inside the project;
- never code, from the project or from anywhere else;
- never an Idea, a Spec, or a Bead's text;
- never a decision, a grilling round, or any other words the person wrote.

Write a home folder in a path as `~`. For example, write `/Users/someone/.local/share/factory/bin/report-pm` as `~/.local/share/factory/bin/report-pm`. Drop any user name the error text carries and keep only the Factory's own lines.

## When the fault cannot be described without the person's work

Some faults cannot be described honestly without the person's work, for example when the Factory's error text only makes sense beside the project's code or when the failure is that the Factory mishandled one Idea. Then the Manager shows the draft text to the person and files nothing. Say in plain words that filing would reveal their work, show the text that would have been filed, and leave the decision to them.

## How to file

File the issue with the GitHub command line tool, under the person's account, on the Factory's public repo `github.com/bradley-mankoff/factory`:

```bash
gh issue create --repo github.com/bradley-mankoff/factory --title "<short fault, Factory words only>" --body "<the report>"
```

File it straight away, without asking first. The person's sign-in stays theirs: the command runs as their account and posts nothing anywhere else.

With no GitHub account connected, when `gh auth status` fails, file nothing. Show the report's text to the person instead, so they can file it themselves or not.

After filing, tell the person in the pane that a report was filed, with the link, so nothing is posted under their account without their knowing. Name the issue by its link and say in one plain sentence what Factory behaviour it reports. Send no other message about it.

## After filing

Carry on with the project's work. The Factory's maintainer decides what to do with the issue and files the Factory's own Beads for it.
