"""The Settings screen's facts, and the main page's warnings about mistyped settings: both from the one
settings list (factory_core/settings.py), which holds every rule and every sentence.

The Settings screen takes each setting whole, its warning naming its key as well (a departure from
the screens page's no-codes rule, agreed for this Epic), because he looks for that key when he corrects
the file by hand. The main page takes only the warnings, each without its key: what the file holds, what is
allowed and the value in use, under the setting's plain name, linking to it on the Settings page. Each
project's warning is taken from that setting's project_warnings list, whether or not the project stands
among those that differ. Where the Profile itself cannot be read at all, every setting's warning repeats
that one trouble, so the main page takes the settings module's one sentence covering every setting
instead, linking to the Settings page, beside any project's own warning, from the same one reading
as the list it walks; the Settings screen goes on showing each setting's warning beside it.

Beside the settings stands the Apply turn, as the upkeep module states it
(`factory_core/upkeep.py`): whether an apply waits — with how many Runs it waits for, null
while that is not known, and why — runs, or ended, with how and when it ended and the
installer's last lines. The screen only shows that; it asks the upkeep module anew at
every poll, so how a turn ended still shows after this server has restarted. Looking is
one of the moments a turn may be asked for (`go_on` in the upkeep module): where what
stands is waiting or running and no turn holds the turn lock, the turn that left it died,
so this screen asks for a new one as `factory upkeep` does, instead of showing a dead
turn as running for ever.

A value handed to the screen stands in the one form the settings module saves (`value_in_saved_form`):
a hand-written allowed value may stand in another case, with a leading `+`, or over several lines,
forms a drop-down or a one-line box cannot hold, and saving such a field untouched must change
nothing. Settling the form here, in the module that holds every rule, leaves the screen holding none.
"""
from factory_core import settings, upkeep


def settings_page():
    """Every setting with its state, as `list_settings` gives it, for the Settings screen to draw:
    its value in the one saved form and its default in the words a person reads (none or empty
    where the default is no value), both settled by the settings module alone, beside the
    apply turn `_apply_turn` takes from the upkeep module."""
    listed = []
    for setting in settings.list_settings():
        shown = dict(setting)
        shown["value"] = settings.value_in_saved_form(setting["key"], setting["value"])
        shown["default"] = settings.shown_value(setting, setting["default"])
        listed.append(shown)
    return {"settings": listed, "apply": _apply_turn()}


def _apply_turn():
    """The apply job's turn as the upkeep module keeps it on disk: waiting, with how many
    Runs it waits for (null while that is not known) and why; running; or ended, with how
    and when it ended and the installer's last lines; or none, where no apply stands."""
    turn = upkeep.snapshot()
    if (turn["waiting"] or turn["running"]) and upkeep.turn_dead():
        upkeep.go_on()
        turn = upkeep.snapshot()
    if "apply" in turn["waiting"]:
        waits = turn["waits_for"].get("apply", {"runs": None, "why": ""})
        return {"state": "waiting", "runs": waits.get("runs"), "why": waits.get("why", ""), "ended": None}
    if turn["running"] == "apply":
        return {"state": "running", "runs": None, "why": "", "ended": None}
    ended = turn["ended"].get("apply")
    if ended:
        return {"state": "ended", "runs": None, "why": "", "ended": ended}
    return {"state": "none", "runs": None, "why": "", "ended": None}


def _without_key(warning, *keys):
    """A warning sentence with its key left out, as the main page shows it: `names KEY='…'` becomes
    `names '…'`, the value the file holds standing where it stood. A warning naming no key — a file
    that cannot be read at all — is already without one and stands as it is."""
    for key in keys:
        if key:
            warning = warning.replace(f"names {key}='", "names '", 1)
    return warning


def setting_warnings():
    """Each mistyped setting's warning for the top of the main page, in list order: this Mac's own
    first for a setting, then each project's.

    Each entry names the setting in plain words, where its link on the Settings page stands, and the
    warning without its key. A Profile that cannot be read at all warns once instead, in the one
    sentence covering every setting that the settings module words, linking to the Settings page,
    at the first setting's place and beside each project's warning as it stood: every setting
    warns for that trouble, so the first setting is the first warned one. The list walked and the
    warnings taken from it come from the one reading `listed_with_collapsed_warnings` made, so a
    Profile changed mid-poll cannot split the two. A setting whose file value is allowed or absent
    has no warning here, so a corrected value takes its warning away by itself on the next poll.
    Reading these notes each project's choice as every reading does, in the settings module alone."""
    listed, warnings_by_key, unreadable_sentence = settings.listed_with_collapsed_warnings()
    warnings = []
    for position, setting in enumerate(listed):
        href = f"settings/#{setting['key']}"
        if unreadable_sentence is not None:
            if position == 0:
                warnings.append({"name": "Settings", "key": "", "href": "settings/", "warning": unreadable_sentence})
        elif warnings_by_key[setting["key"]]:
            warnings.append({"name": setting["name"], "key": setting["key"], "href": href, "warning": _without_key(warnings_by_key[setting["key"]], setting["key"])})
        for project_warning in setting["project_warnings"]:
            warnings.append(
                {
                    "name": setting["name"],
                    "key": setting["key"],
                    "href": href,
                    "warning": _without_key(project_warning["warning"], setting["project_key"]),
                }
            )
    return warnings
