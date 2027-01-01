"""The Chains screen's facts and its save: this Mac's Chains, read and written through
pi-chains-config, the settings program the installed pi-chains package ships.

The program is asked about both of the Factory's pi folders, the Managers' and the Runs', so
it offers only models every agent can run, and it is never handed a pane's PI_CHAINS_FILE: a
Manager's pane may set that name to its own Chains, and this screen changes the whole Mac's. Its get
document repeats the whole list of offered models for every role, several hundred models
over several roles, so this module sends that list once and keeps none of the move-at
percents, which stay with /chains --holistic. A save sends one role only, with what that
role held when the page was opened beside it: when the file holds something else by then,
nothing is saved and what is there now is handed back instead. A Factory role the file does
not hold is still listed, and saving it names every role the file holds beside it, which is
how the program accepts it; roles are never added or removed here. The Factory's roles come
from bin/archon-roles --list each time they are read, so a role the Factory gains appears
here with no other change. Each role carries its plain name from plain_role_name below —
GM, Project Manager and Epic Manager for the three Manager codes, any other role written
as words — which heads it on the screen and names it in this module's sentences, so a code
never reaches the person. The one role that has gone, eo, the Epic agent's role before
the rename (fac-as77.189.9), is not shown even where a Chains file written before it went
still holds its line: install moves that line to em (bin/archon-roles --seed-chains), and
until an install runs the page does not offer it either.
"""
import json
import os
import subprocess
import tempfile
import threading
from factory_core.page.bar_config import parse_bar_config, refusal_sentence
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.reads import run_bounded


# The settings program in the installed pi-chains package, as scripts/setup finds it: the
# person's own pi folder first, then the Factory's two, each holding the package pi install
# put there. FACTORY_PI_CHAINS_CONFIG names the program instead, which is how a test stands
# in for it at the system's edge.
def chains_program():
    """The installed pi-chains-config program's path, or None when this Mac has none."""
    named = os.environ.get("FACTORY_PI_CHAINS_CONFIG")
    if named and os.path.isfile(named):
        return named
    for candidate in (
        os.path.join(os.path.expanduser("~"), ".pi", "agent", "git", "github.com", "bradley-mankoff", "pi-chains", "bin", "pi-chains-config.mjs"),
        os.path.join(FACTORY_ROOT, "pm-agent", "git", "github.com", "bradley-mankoff", "pi-chains", "bin", "pi-chains-config.mjs"),
        os.path.join(FACTORY_ROOT, "pi-agent", "git", "github.com", "bradley-mankoff", "pi-chains", "bin", "pi-chains-config.mjs"),
    ):
        if os.path.isfile(candidate):
            return candidate
    return None


# The Manager roles whose codes expand to plain names; any other role reads as its words.
PLAIN_ROLE_NAMES = {"gm": "GM", "pm": "Project Manager", "em": "Epic Manager"}
# The role that has gone (fac-as77.189.9), named only so a stale Chains file's line for it is
# not offered: install moves its line to em, and this page shows nothing for it until then.
GONE_ROLES = {"eo"}


def plain_role_name(role):
    """One role's plain name: GM, Project Manager or Epic Manager for its code,
    and any other role written as words, so spec-review reads Spec review."""
    if role in PLAIN_ROLE_NAMES:
        return PLAIN_ROLE_NAMES[role]
    words = role.replace("-", " ")
    return words[:1].upper() + words[1:] if words else words


def factory_roles():
    """The Factory's roles, from bin/archon-roles --list read now through run_bounded, or None
    when the list cannot be read: a list that never arrived is missing, never read as a
    Factory with no roles, so the caller can say it could not be read instead of showing
    the Chains file's roles as if they were all."""
    try:
        result = run_bounded([os.path.join(BIN, "archon-roles"), "--list"], default_timeout=10)
    except OSError:
        return None
    if result is None or result.returncode != 0:
        return None
    return result.stdout.split()


def chains_argv(program, command):
    """How the settings program is started for one command, about both Factory pi folders.

    The program runs as itself where it is executable and through node where it is the plain
    .mjs file pi installs, as scripts/setup runs it.
    """
    argv = [program] if os.access(program, os.X_OK) else ["node", program]
    argv += [command]
    for folder in (os.path.join(FACTORY_ROOT, "pm-agent"), os.path.join(FACTORY_ROOT, "pi-agent")):
        argv += ["--agent-dir", folder]
    return argv


def ask_document(program, chains_file=None):
    """The settings program's get document as data, or None when it cannot be read whole.

    Read through run_bounded, started through `env` because run_bounded passes the
    environment on as it is: a Manager's pane may set PI_CHAINS_FILE to its own Chains, and
    this screen reads the whole Mac's, or the file named here.
    """
    named = [f"PI_CHAINS_FILE={chains_file}"] if chains_file else ["-u", "PI_CHAINS_FILE"]
    try:
        result = run_bounded(["env", *named, *chains_argv(program, "get")], default_timeout=30)
    except OSError:
        return None
    if result is None:
        return None
    return parse_bar_config(result.stdout)


def get_document(program):
    """This Mac's get document, always with the offered models in it, or None when either
    cannot be read.

    The program names the offered models only beside a role the file holds, and a fresh Mac's
    file holds none, which says nothing about what the Mac can use. So the program is then
    asked about a scratch file with one empty role, and this Mac's own file is not written
    by a read. The scratch role is in no list of roles, so it is never shown.
    """
    document = ask_document(program)
    if document is None or file_roles(document):
        return document
    try:
        with tempfile.TemporaryDirectory() as folder:
            scratch = os.path.join(folder, "chains.json")
            with open(scratch, "w") as handle:
                json.dump({"scratch": []}, handle)
            offered = ask_document(program, scratch)
    except OSError:
        return None
    if offered is None:
        return None
    return {**document, "fields": [*document["fields"], *(field for field in offered["fields"] if isinstance(field, dict) and field.get("id") == "chain.scratch")]}


def set_document(program, given):
    """One save to the settings program: (return code, document or None on a success, the
    program's raw printed text on a refusal), or None whole when it cannot be run or does
    not answer in time.

    Through subprocess.run with a time limit, as save_bar_settings in bars.py does, because
    a save hands its document on standard input in an environment of its own:
    PI_CHAINS_FILE is taken out of the environment it is handed, as on a read, and
    run_bounded hands a command the environment as it is.
    """
    env = {key: value for key, value in os.environ.items() if key != "PI_CHAINS_FILE"}
    try:
        result = subprocess.run(chains_argv(program, "set"), input=given, env=env, capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    if result.returncode == 0:
        return result.returncode, parse_bar_config(result.stdout)
    return result.returncode, result.stdout


def file_roles(document):
    """The roles the Chains file holds, in the order it holds them, from a get document."""
    for field in document["fields"]:
        if isinstance(field, dict) and field.get("id") == "roles" and isinstance(field.get("value"), list):
            return [entry["name"] for entry in field["value"] if isinstance(entry, dict) and isinstance(entry.get("name"), str)]
    return []


def shown_entry(raw):
    """One Chain entry as the screen holds it: its model, thinking level, logins and fast switch.

    Anything else an entry carries is left out, and a missing piece reads as the plain
    entry it would be: no logins, no fast switch.
    """
    if not isinstance(raw, dict):
        return {"model": "", "thinking": "", "seats": [], "fast": False}
    seats = raw.get("seats") if isinstance(raw.get("seats"), list) else []
    return {
        "model": raw.get("model") if isinstance(raw.get("model"), str) else "",
        "thinking": raw.get("thinking") if isinstance(raw.get("thinking"), str) else "",
        "seats": [seat for seat in seats if isinstance(seat, str)],
        "fast": raw.get("fast") is True,
    }


def choices_of(field, entry_field):
    """One entry field's offered choices, by id, from a get document's chain field."""
    for each in field.get("entryFields") or []:
        if isinstance(each, dict) and each.get("id") == entry_field:
            return [choice["id"] for choice in each.get("choices") or [] if isinstance(choice, dict) and isinstance(choice.get("id"), str)]
    return []


def chains_as_shown(document, roles):
    """A get document as the Chains screen holds it: the offered models and thinking levels
    once each, and every role in its place with its entries in order.

    The Factory's roles come first, in bin/archon-roles' order, each holding what the file
    holds for it or nothing when the file does not hold it yet; the file's other roles
    follow in the file's order. An entry whose model is not among those offered is marked
    unavailable, so the person can see what to replace.
    """
    fields = {field.get("id"): field for field in document["fields"] if isinstance(field, dict) and isinstance(field.get("id"), str)}
    models, thinking = [], []
    for field in fields.values():
        if field.get("id", "").startswith("chain."):
            models = choices_of(field, "model")
            thinking = choices_of(field, "thinking")
            break
    offered = set(models)
    shown = {}
    for name in file_roles(document):
        value = fields.get(f"chain.{name}", {}).get("value") or []
        entries = []
        for raw in value if isinstance(value, list) else []:
            entry = shown_entry(raw)
            entry["unavailable"] = entry["model"] not in offered
            entries.append(entry)
        shown[name] = entries
    ordered = [{"name": name, "label": plain_role_name(name), "entries": shown.get(name, [])} for name in roles if name not in GONE_ROLES]
    ordered += [{"name": name, "label": plain_role_name(name), "entries": shown[name]} for name in file_roles(document) if name not in roles and name not in GONE_ROLES]
    return {"models": models, "thinking": thinking, "roles": ordered}


def chains_page():
    """The Chains screen's facts and its plain line: (document as shown or None, line or None)."""
    program = chains_program()
    if program is None:
        return None, "Chains are not available right now."
    document = get_document(program)
    if document is None:
        return None, "Chains are not available right now."
    roles = factory_roles()
    if roles is None:
        return None, "The list of the Factory's roles could not be read, so the Chains are not shown."
    return chains_as_shown(document, roles), None


# One save at a time through this server: the settings program reads the whole Chains
# file and writes it whole, so two saves reaching the server together (two devices, or a
# phone whose waiting requests go out together) would each write what they read and the
# later write would lose the earlier role's change while both said saved. The server
# answers in threads, so the lock is here, around the read-compare-write whole.
_SAVE_LOCK = threading.Lock()


def save_chain(payload):
    """Saves one role's Chain, one save at a time (see _SAVE_LOCK)."""
    with _SAVE_LOCK:
        return _save_chain(payload)


def _save_chain(payload):
    """Saves one role's Chain through the settings program, from the person alone.

    The payload names the role, the entries it held when the page was opened (`expected`)
    and the entries the person edited (`entries`), each as the screen shows them. A role
    keeps at least one model: the program accepts an empty list for the Mac, so the page
    refuses that itself, before asking. The role's current entries are read fresh through
    the program and compared with `expected`; when they differ the role changed somewhere
    else since the page was opened, nothing is saved, and what is there now is handed back
    as the third item beside the refusal. Otherwise only that role is sent, except that a
    Factory role the file does not hold yet is sent with every role the file holds named
    beside it, which is how the program accepts it. The program's own refusal sentence for
    a model this Mac cannot use is handed back as it stands, changing nothing.
    Returns (status, message, extras or None) as the page's other saves do, the extras
    naming the Chains as shown when the screen should redraw from them.
    """
    if not isinstance(payload, dict):
        return 400, "The save must name a role and its models.", None
    role = payload.get("role")
    expected, entries = payload.get("expected"), payload.get("entries")
    if not isinstance(role, str) or not role or not isinstance(expected, list) or not isinstance(entries, list):
        return 400, "The save must name a role and its models.", None
    expected = [shown_entry(each) for each in expected]
    entries = [shown_entry(each) for each in entries]
    if any(not each["model"] or not each["thinking"] for each in entries):
        return 400, "Each model in a Chain needs its name and a thinking level.", None
    if not entries:
        return 400, "A role keeps at least one model, so nothing was saved.", None
    program = chains_program()
    if program is None:
        return 502, "Chains are not available right now.", None
    document = get_document(program)
    if document is None:
        return 502, "Chains are not available right now.", None
    roles_now = factory_roles()
    if roles_now is None:
        return 502, "The list of the Factory's roles could not be read, so nothing was saved.", None
    shown_now = chains_as_shown(document, roles_now)
    current = next((each["entries"] for each in shown_now["roles"] if each["name"] == role), [])
    current_plain = [shown_entry(each) for each in current]
    if expected != current_plain:
        return 409, "That role changed since this page was opened, so nothing was saved. What it holds now is shown here.", {"chains": shown_now}
    values = {f"chain.{role}": entries}
    held = file_roles(document)
    if role not in held:
        if role not in roles_now:
            # A role that held no models counts here as holding [], which matches an
            # expected [] above, so the changed-elsewhere refusal never fires for it;
            # hand back what the file holds now all the same, so the screen marks the
            # role gone instead of leaving its buttons live over nothing.
            return 400, "Roles are not added here, so nothing was saved.", {"chains": shown_now}
        values = {"roles": [{"name": name} for name in [*held, role]], **values}
    answer = set_document(program, json.dumps({"schema": "bar-config/1", "values": values}))
    if answer is None:
        return 502, "Chains could not be saved right now.", None
    code, printed = answer
    if code != 0:
        return 409, refusal_sentence(printed), None
    if printed is None:
        return 502, "Chains could not be saved right now.", None
    return 200, f"{plain_role_name(role)} saved.", {"chains": chains_as_shown(printed, roles_now)}
