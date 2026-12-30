"""Showing and changing this Mac's settings from a terminal.

`factory settings` shows every setting of this Mac from the one settings list
(bin/factory_core/settings.py, fac-as77.145.1): each setting's plain name and Profile key,
what it does, the value in use, its allowed values, its default and when a change
takes effect. `--json` prints the same list as data, for other programs. The ADDONS
entry also shows every add-on and where the person's own pi differs, as `shown_addons`
in factory_core/addons.py finds them.
`factory settings <KEY> <value>` sets one setting and prints the old and new
value; `factory settings <KEY> --default` returns one to its default, removing
its line. `factory settings <KEY> --here`, run in a project's folder, prints the one word in
force there on standard output, with its warning on standard error (fac-as77.145.12).
`factory settings <KEY> <value> --here` writes the project's own value for one of the two
settings a project may choose (SPEC_REVIEW, and LANDING as FACTORY_LANDING), and
`factory settings <KEY> --default --here` takes it away, so this Mac's value stands again.
Both read and write the one settings file in the project's main checkout, from any of its
worktrees or subfolders, changing only that key's line there. A `--here` change to any other
setting, with a value that is not allowed, or outside a project is refused with the reason
and changes nothing. Under SPEC_REVIEW and LANDING the list names every project whose own
value differs from this Mac's, with its value, in text and as data.
When another line refers to the setting being changed, that line is
left as it is and the output names the other setting whose value moved with
it, with its old and new value. A value that is not allowed changes nothing
and is refused naming what the setting takes. A hand-edited value that is
not allowed is never acted on: every reading uses the setting's last good
value — the most recent allowed value read or saved, noted in the settings
module's own record — or its default when none was noted, and `factory
settings` warns beside the setting with what the file holds, what is
allowed and the value in use, until the value is right; no reading changes
the Profile's text because a value is wrong (fac-as77.145.2). A project's
own choice is kept in the same way, with its warning beside the setting. A setting
saved but not applied yet is marked so here, and as `not_applied` in the data; the
top of bin/factory_core/settings.py says when either is so.
The words `--json` and
`--default` are this command's own, so a setting value never spells either of
them. `factory settings <KEY>` shows that one setting. The Profile is read as
a shell sourcing it would leave it — the last line for a key wins — and a
change replaces only that key's line, leaving every other line and comment as
it was, so a hand-edited Profile keeps its comments. A Profile the shell
cannot parse is listed with every setting at its last good value or its
default and a warning naming the file and the shell's own error, while a
change to it is refused in one plain sentence, and is left unchanged, as is
a change whose result the shell could not parse; the programs that read only
the priority floor read the last good floor from such a Profile, or no floor
when none was ever noted, as the roadmap does (fac-as77.145.2).
One setting acts beyond its line: ASSISTANT_DOOR opens or closes the assistant
door at once, in the same change that writes it, through the settings module's
`change_value`/`change_default` — the one path the status page's Settings
screen shares, so changing it on the page cannot leave the door untouched
while the page says it moved. A refused opening (Funnel not allowed in
Tailscale, no GitHub sign-in entry) changes nothing and the setting stays
closed; a refused closing records no (so nothing reopens the door) and ends
non-zero naming what closing left standing.
A change goes only through a Profile made of blank lines, comments and plain
assignments — an optional `export`, `NAME=` and a word of ordinary characters,
backslash escapes, quoted text and `$NAME` or `${NAME}` references, then
optionally blanks and a comment — matched whole from the top of the file. A
line of any other kind, such as a command substitution, a here-document, an
if or two statements on one line, refuses the change in one plain sentence
naming that line and saying to change the setting in the file by hand, while
listing and reading still work, because a shell reads the values.
"""
import json
import os
import sys

from factory_core import settings as settings_module
from factory_core.addons import PIS
from factory_core.place import verb_usage


def _shown_setting_value(setting, value):
    """A setting's value as a person reads it: its words, or none where none is allowed.

    One trailing carriage return is dropped: a CRLF line ending leaves it on the
    value a shell reads, and printing it would send the terminal cursor back to
    the line's start and garble the sentence. The stored value and the --json
    form keep it; only what a person reads as text is changed (fac-as77.145.1).
    A value read for use has its one trailing carriage return already dropped
    by the settings module (fac-as77.145.2); this drop serves the values a
    change reports, out of the Profile as it stood and as it was rewritten.
    """
    if value and value.endswith("\r"):
        value = value[:-1]
    return value if value else ("none" if setting["allows_none"] else "(empty)")


def _setting_block(setting):
    """One setting as text: its plain name and key, what it does, value, allowed
    values, default and when a change takes effect (fac-as77.145.1), and its
    warning beside the value while the file's value is not allowed or the
    Profile cannot be read (fac-as77.145.2), each mistyped project's
    warning on its own Warning line under it (fac-as77.145.12), and the saved, not
    applied yet mark under when a change takes effect where that is its state."""
    lines = [
        f"{setting['name']} ({setting['key']})",
        f"  What it does: {setting['description']}",
        f"  Value: {_shown_setting_value(setting, setting['value'])}",
    ]
    if setting.get("warning"):
        lines.append(f"  Warning: {setting['warning']}")
    for project_warning in setting.get("project_warnings", []):
        lines.append(f"  Warning: {project_warning['warning']}")
    if "addons" in setting:
        lines.append("  Add-ons:")
        for addon in setting["addons"]:
            marks = ", ".join(pi for pi in PIS if addon[pi])
            lines.append(f"    {addon['source']} ({marks or 'no pi'})" + (" (shipped)" if addon["shipped"] else ""))
        if setting["person_settings_unreadable"]:
            lines.append("    The person's own pi settings file cannot be read as JSON, so no differences are named.")
        elif setting["differences"]:
            lines.append("  Differences in the person's own pi:")
            for difference in setting["differences"]:
                if difference["kind"] == "missing":
                    lines.append(f"    The person's own pi does not load {difference['source']}.")
                else:
                    lines.append(f"    The person's own pi loads {difference['source']}, which this list does not mark for it.")
    lines += [
        f"  Allowed: {setting['allowed']}",
        f"  Default: {_shown_setting_value(setting, setting['default'])}",
        f"  Takes effect: {setting['effect']}",
    ]
    if setting.get("not_applied"):
        lines.append("  Saved, not applied yet")
    if setting["allows_none"] and setting["none_means"]:
        lines.append(f"  None means: {setting['none_means']}")
    if setting.get("projects"):
        lines.append("  Projects with their own value:")
        for project in setting["projects"]:
            lines.append(f"    {project['project']}: {project['value']}")
    if setting["confirmation"]:
        lines.append(f"  Ask first: {setting['confirmation']}")
    return "\n".join(lines)


def settings(argv):
    """Shows or changes this Mac's settings, through the one settings list.

    With no argument it prints every setting (see the module docstring at the top);
    `--json` prints the same list as data for other programs. One key shows that
    setting; a key and a value sets it; a key and `--default` returns it to its
    default, removing its line. With `--here` each answers for one project, as the
    module docstring says. Each change prints the old and new value, and
    names each other setting whose value moved with it because its line refers
    to the changed one, with its old and new value too. A value that is not
    allowed, and a key the list does not hold, change nothing and are refused
    naming what the setting takes. A reading never refuses on a wrong value:
    it shows the last good value in use, or the default, with a warning
    naming what the file holds, what is allowed and the value in use, until
    the value is right (fac-as77.145.2). A change in a Profile the shell
    cannot parse is still refused, in one sentence naming the file and the
    shell's own error (fac-as77.145.1).
    """
    if argv == ["--shipped"]:
        # The Profile a new Mac starts with, as config/profile in the repo holds it.
        print(settings_module.shipped_profile(), end="")
        return
    as_json = "--json" in argv
    args = [word for word in argv if word != "--json"]
    if len(args) > 3 or (len(args) == 3 and args[2] != "--here"):
        sys.exit(f"factory: settings takes no argument, --json, a setting key, a key and a value, a key and --default, a key and --here, or a key, a value or --default and --here\n{verb_usage('settings')}")
    door_lines = []
    try:
        if not args:
            if as_json:
                print(json.dumps(settings_module.list_settings(), indent=2))
            else:
                print("\n\n".join(_setting_block(setting) for setting in settings_module.list_settings()))
            return
        key = args[0].upper()
        if len(args) == 1:
            settings_module.entry(key)
            setting = next(item for item in settings_module.list_settings() if item["key"] == key)
            if as_json:
                print(json.dumps(setting, indent=2))
            else:
                print(_setting_block(setting))
            return
        entry = settings_module.entry(key)
        if len(args) == 3:
            if args[1] == "--default":
                old, new = settings_module.reset_value_here(key, os.getcwd())
            else:
                old, new = settings_module.set_value_here(key, args[1], os.getcwd())
            moved = []
        elif args[1] == "--here":
            value, warning = settings_module.value_here_with_warning(key, os.getcwd())
            print(value)
            if warning:
                print(warning, file=sys.stderr)
            return
        elif args[1] == "--default":
            old, new, moved, door_lines = settings_module.change_default(key)
        else:
            old, new, moved, door_lines = settings_module.change_value(key, args[1])
    except settings_module.Refused as error:
        # A door refusal already accounts for the door and the setting; the
        # suffix belongs only to refusals from before the door moved, where
        # nothing was changed is true (a bad value, an unwritable Profile).
        if isinstance(error, settings_module.DoorRefused):
            sys.exit(f"factory: {error}")
        sys.exit(f"factory: {error}, so nothing was changed")
    if as_json:
        payload = {
            "key": key, "old": old, "new": new,
            "also_changed": [{"key": other["key"], "old": before, "new": after} for other, before, after in moved],
        }
        if door_lines:
            payload["door"] = door_lines
        print(json.dumps(payload, indent=2))
    else:
        print(f"factory: {key} changed from {_shown_setting_value(entry, old)} to {_shown_setting_value(entry, new)}")
        for line in door_lines:
            print(line)
        for other, before, after in moved:
            print(f"factory: {other['key']} changed from {_shown_setting_value(other, before)} to {_shown_setting_value(other, after)} with {key}")
