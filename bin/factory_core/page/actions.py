"""What the person may do from the page, and who counts as the person. An action needs the key the page
was served with, and comes from this Mac itself or over Tailscale from the person's own login.
"""
import functools
import json
import os
import secrets
import subprocess
from factory_core import settings, upkeep as upkeep_module
from factory_core.page.freshness import invalidate_cache
from factory_core.page.main_screen import roadmap_entry
from factory_core.page.reading import bd_timeout_seconds, earliest_root_bead, profile_value, project_beads, repo_named
from factory_core.place import BIN, FACTORY_ROOT
from factory_core.projects import below_priority_floor, priority_floor
from factory_core.reads import text_or_none


@functools.lru_cache(maxsize=None)
def action_key():
    """The key the page carries, read once by each server from a file its owner alone can read.

    The page sends it with every action it posts, and an action without it is refused:
    another website open in the Mac's browser can reach this loopback address but cannot
    read the page, so it cannot carry the key or answer for the person. The key is
    required on every path (refusal), and the name the request arrives under
    must still be this server's own — the loopback address at its port, or this
    Mac's recorded Tailscale name — which is what refuses a rebound website that
    read the key off the page through its own name.

    It is kept in a file, not made at each start, because every Factory update starts the
    server again and a page already open has to go on working.
    """
    descriptor = os.open(os.path.join(FACTORY_ROOT, "page-key"), os.O_RDWR | os.O_CREAT, 0o600)
    with os.fdopen(descriptor, "r+") as kept:
        os.fchmod(descriptor, 0o600)
        key = kept.read().strip()
        if not key:
            key = secrets.token_urlsafe(32)
            kept.seek(0)
            kept.write(key)
        return key


# The port this server serves on, set by main from its argument: the port a
# loopback Host must name for the key to count, which a rebound website's own
# name at any port, and the loopback name at any other port, both fail.
HUB_PORT = None


def recorded_tailscale_identity():
    """The person's Tailscale login and this Mac's Tailscale name, recorded at install.

    Both are read from the Profile install wrote beside each other
    (HUB_TAILSCALE_LOGIN and HUB_TAILSCALE_NAME); a value no line names is None.
    """
    return text_or_none(profile_value("HUB_TAILSCALE_LOGIN")), text_or_none(profile_value("HUB_TAILSCALE_NAME"))


def host_parts(host):
    """A Host header read as (name, port): the name lowercased with any trailing
    dot dropped, the port an int or None. An IPv6 name in brackets keeps its
    colons. A missing or unreadable Host is (None, None)."""
    if not host:
        return None, None
    value = host.strip()
    if value.startswith("["):
        closing = value.find("]")
        if closing < 0:
            return None, None
        name, rest = value[1:closing], value[closing + 1:]
        port_text = rest[1:] if rest.startswith(":") else ""
    elif ":" in value:
        name, port_text = value.rsplit(":", 1)
    else:
        name, port_text = value, ""
    try:
        port = int(port_text)
    except ValueError:
        port = None
    return name.strip().lower().rstrip("."), port


def loopback_at_hub_port(host):
    """Whether a Host header names the loopback address at this server's port.

    The name is 127.0.0.1, localhost or ::1 and the port is the one this server
    was started on: a website that rebinds its own name to the loopback address
    arrives under its own name, not this one, and the loopback name at another
    port is another server's address, not this page's.
    """
    if HUB_PORT is None:
        return False
    name, port = host_parts(host)
    return port == HUB_PORT and name in {"127.0.0.1", "localhost", "::1"}


def at_recorded_tailscale_name(host, recorded_name):
    """Whether a Host header names this Mac's own Tailscale name, as recorded at install.

    The name alone decides, whatever port it carries: Tailscale Serve answers
    on its own front-door port and forwards to this server's port, so the
    Host it passes is this Mac's name as the person's browser addressed it,
    not this server's port. A name no install recorded matches nothing.
    """
    if not recorded_name:
        return False
    name, _port = host_parts(host)
    return name is not None and name == recorded_name.strip().lower().rstrip(".")


def refusal(handler, not_the_person):
    """Why a request acting on the page — answering an Ask, changing a priority — is refused, or None
    when it comes from the person. `not_the_person` is what a request with the right key hears when
    its address or login is not the person's.

    Every answer carries the key the page was served with, with no exception:
    a Tailscale login is an email address, not a secret, and any website open
    in the person's browser can make that browser send a plain cross-origin
    request to this Mac's Tailscale name, which Serve would stamp with the
    person's own login — the key is what such a page cannot read, so it alone
    stops that forgery. On top of the key, which path the request took decides
    what else it must show. A request carrying none of the headers Tailscale
    Serve stamps on what it forwards — X-Forwarded-For, X-Forwarded-Host or
    Tailscale-User-Login — is direct from this Mac, and needs only the loopback
    address at this server's port as its Host (loopback_at_hub_port). Any other
    request arrived forwarded, whatever its Host, and needs this Mac's recorded
    Tailscale name as its Host (at_recorded_tailscale_name) with the person's
    recorded login in the header Serve passes, which a tagged tailnet device —
    sent no identity headers at all — cannot show even while spoofing the
    loopback Host Serve copies through unchanged. Every other Host is refused,
    rebound websites included, however good the key and login look: a page that
    rebinds its own name to the loopback address can read the key as
    same-origin, and only the name it arrived under refuses it.
    """
    key = handler.headers.get("X-Hub-Key")
    if key is None or not secrets.compare_digest(key.encode("utf-8", "ignore"), action_key().encode()):
        return "This page is out of date, so nothing was changed. Reload the page, then try again."
    recorded_login, recorded_name = recorded_tailscale_identity()
    login = handler.headers.get("Tailscale-User-Login")
    host = handler.headers.get("Host")
    # Whether this request arrived forwarded through Tailscale Serve, whatever
    # Host it carries. Serve stamps X-Forwarded-For and X-Forwarded-Host on every
    # request it forwards (its addProxyForwardedHeaders), and a request from the
    # person's own device also carries the Tailscale-User-Login it stamps; a direct
    # loopback request from the Mac's own browser carries none of the three. The
    # Host alone cannot tell the two apart: Serve copies the client's Host header
    # unchanged and routes HTTPS by the TLS server name, so a tagged tailnet device
    # — sent no identity headers at all — can arrive through Serve reading the key
    # off the page and naming the loopback address at this server's port as its Host.
    # Only a request with none of the three headers counts as the Mac itself.
    forwarded = any(
        handler.headers.get(name) is not None
        for name in ("X-Forwarded-For", "X-Forwarded-Host", "Tailscale-User-Login")
    )
    if forwarded:
        from_the_person = (
            login is not None
            and recorded_login is not None
            and secrets.compare_digest(login.strip().encode("utf-8", "ignore"), recorded_login.encode())
            and at_recorded_tailscale_name(host, recorded_name)
        )
    else:
        from_the_person = loopback_at_hub_port(host)
    return None if from_the_person else not_the_person


def answer_ask(payload):
    """Records one answer the way answering in the asking Manager's pane would.

    The payload names the project, the Bead and Run the Ask concerns, the id of the
    question the page showed as `ask`, and the person's words — or, for a grilling
    round, `answers`: its cards' answers by number, each with `yes` true or with typed
    `words`, which go to `factory answer --answers` on standard input so the words are
    recorded by number exactly as the command records a pane answer.

    `factory answer --ask` reads the question afresh and records nothing unless it is
    the one that id names, so nothing is looked up here first. It runs in the project's
    folder, with this server's own FACTORY_PM_AGENT taken out of its environment: the
    page is not the asking pane, so the asking Manager gets its Notice, as it does when
    the person answers anywhere but its own pane. An answer that names a Run is a
    gate's, and a tap says which it is: yes approves it, no sends it back with the
    words. Words alone never decide a gate, because whether "looks good, ship it"
    approves is a reading, and nothing here reads.

    Returns (status, message): the status the page is answered with, and what factory
    answer says went wrong, with a recorded answer too. All went well when that is empty.
    """
    if not isinstance(payload, dict):
        return 400, "the answer must name a project, an Ask and the person's words"
    project = payload.get("project")
    bead = payload.get("bead")
    run = payload.get("run")
    ask_id = payload.get("ask")
    words = payload.get("answer")
    answers = payload.get("answers")
    decision = payload.get("decision") or ""
    if not isinstance(project, str) or not project or not isinstance(bead, str) or not bead:
        return 400, "the answer must name a project and the Bead its Ask concerns"
    if run is not None and not isinstance(run, str):
        return 400, "the answer's Run must be named as text or left out"
    if not isinstance(ask_id, str) or not ask_id:
        return 400, "The answer does not say which question it is for. Reload the page and answer again."
    if decision not in ("", "yes", "no"):
        return 400, "an answer's decision is yes or no, or left out"
    if answers is not None:
        # factory answer reads the list and refuses what it cannot record.
        if decision:
            return 400, "answers by number carry their own yes or words, so no decision stands beside them"
    elif not isinstance(words, str) or not words.strip():
        return 400, "the answer needs the person's words"
    else:
        words = words.strip()
    repo = repo_named(project)
    if repo is None:
        return 404, f"no project named {project} is on this Mac's project list"
    given = None
    if run:
        if decision == "yes":
            arguments = [run, "approve"]
        elif decision == "no":
            arguments = [run, "reject", words]
        else:
            return 400, "tap Yes to approve it, or Send back with what to change"
    elif answers is not None:
        arguments, given = [bead, "--answers"], json.dumps(answers)
    else:
        arguments = [*([f"--{decision}"] if decision else []), bead, words]
    env = _as_the_person()
    try:
        result = subprocess.run(
            [os.path.join(BIN, "factory"), "answer", "--ask", ask_id, *arguments],
            cwd=repo, env=env, input=given, capture_output=True, text=True,
        )
    except OSError as error:
        return 502, f"factory answer could not be run: {error}"
    # The answered Ask is gone, or another stands where the page showed this one, so
    # the next poll must rebuild rather than serve the build that still shows it.
    invalidate_cache()
    if result.returncode != 0:
        return 409, (result.stderr or result.stdout).strip() or "factory answer refused the answer"
    return 200, result.stderr.strip()


def _as_the_person():
    """The environment an action runs in: the person's own, naming no Manager's pane."""
    return {key: value for key, value in os.environ.items() if key != "FACTORY_PM_AGENT"}


def is_priority(value):
    """Whether a value is a whole priority, P0 to P4 as its number.

    A boolean is no priority, though Python holds one as an int, and no
    other number or type is one either, so the two page actions that take
    a priority or a floor from the person judge it in this one place.
    """
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 4


def set_priority(payload):
    """Changes one project's roadmap priority on its root Bead, from the page.

    The payload names the project and the new priority, P0 to P4 as Beads
    holds it (0 highest). The project's root Bead — the earliest Bead
    bin/factory recognises as the root (earliest_root_bead, through
    is_root_bead), the same one the roadmap, a go and this server's
    own ordering read — is the one record updated, through
    `bd update` in the project's folder, so every reader of priority sees
    the same change and the next data build lists the project in its new
    place. A project with no root Bead has nothing to hold a priority and
    is refused, as is any priority that is not a whole P0 to P4. A project
    whose Beads could not be read at all — bd refused, or its list was cut
    off at this server's limit — is refused as unreadable, never as having
    no root Bead: slowness alone must not answer a fact the read never
    reached.

    Returns (status, message): the status the page is answered with, and the
    project's new priority in a sentence, or why it was not changed.
    """
    if not isinstance(payload, dict):
        return 400, "the change must name a project and its new priority"
    project = payload.get("project")
    priority = payload.get("priority")
    if not isinstance(project, str) or not project:
        return 400, "the change must name a project and its new priority"
    if not is_priority(priority):
        return 400, "a priority is P0 to P4"
    repo = repo_named(project)
    if repo is None:
        return 404, f"no project named {project} is on this Mac's project list"
    beads = project_beads(repo)
    if beads is None:
        return 502, f"{project}'s Beads could not be read, so the priority was not changed"
    root = earliest_root_bead(beads)
    root_id = root.get("id") if root else None
    if not isinstance(root_id, str) or not root_id:
        return 404, f"{project} has no root Bead to hold its priority"
    try:
        result = subprocess.run(
            ["bd", "-C", repo, "update", root_id, f"-p={priority}"], cwd=repo,
            capture_output=True, text=True, timeout=bd_timeout_seconds(),
        )
    except subprocess.TimeoutExpired:
        return 502, "bd did not answer in time, so the priority was not changed"
    except OSError as error:
        return 502, f"bd could not be run: {error}"
    if result.returncode != 0:
        return 409, (result.stderr or result.stdout).strip() or "bd refused the priority change"
    # The project stands in a new place now, so the next poll must rebuild
    # rather than serve the build that still shows the old order.
    invalidate_cache()
    return 200, f"{project} is now P{priority}"


def _woken(names):
    """Runs `factory wake`, the one place that decides which projects go and tells them."""
    try:
        done = subprocess.run([os.path.join(BIN, "factory"), "wake", *names], env=_as_the_person(), capture_output=True, text=True)
    except OSError as error:
        return 502, f"factory wake could not be run: {error}"
    said = (done.stdout + done.stderr).strip()
    if done.returncode != 0:
        return 409, said or "factory wake refused"
    invalidate_cache()
    return 200, said


def set_project_going(payload):
    """Sets the one project the person tapped going, whatever the project limit."""
    project = payload.get("project") if isinstance(payload, dict) else None
    if not isinstance(project, str) or not project:
        return 400, "the go must name a project"
    repo = repo_named(project)
    if repo is None:
        return 404, f"no project named {project} is on this Mac's project list"
    floor = priority_floor()
    entry = roadmap_entry(repo) if floor is not None else None
    if floor is not None and (entry is None or entry.get("state") == "unreadable"):
        # Where the project stands is not known, and a guess once set one below the floor going.
        return 502, f"{project}'s Beads could not be read, so it was not set going"
    if below_priority_floor(entry, floor):
        return 409, f"{project} is below the priority floor P{floor}, so it was not set going"
    return _woken([project])


def set_all_projects_going(payload):
    """Sets the next projects going, as many as there are free places: what `factory wake` decides."""
    if payload is not None and not isinstance(payload, dict):
        return 400, "the global go names no project"
    return _woken([])


def change_priority_floor(payload):
    """Changes this Mac's priority floor, from the page's global control, through `factory floor`.

    The payload names the new floor: a whole P0 to P4, or null for no floor.
    The change runs bin/factory's floor command, which writes the Profile's
    PRIORITY_FLOOR line through the settings list, as `factory settings` does
    and changing no other line, so the page holds no second rule for writing
    the floor, as it holds none for reading it (fac-ook.14). A floor that is
    neither a priority nor null is refused and changes nothing.

    Returns (status, message): the status the page is answered with, and what
    `factory floor` says the floor is now, or why it was not changed.
    """
    if not isinstance(payload, dict) or "floor" not in payload:
        return 400, "the floor change must name the new priority floor"
    floor = payload.get("floor")
    if floor is not None and not is_priority(floor):
        return 400, "a priority floor is P0 to P4, or none"
    try:
        result = subprocess.run(
            [os.path.join(BIN, "factory"), "floor", "none" if floor is None else f"P{floor}"],
            capture_output=True, text=True,
        )
    except OSError as error:
        return 502, f"factory floor could not be run: {error}"
    if result.returncode != 0:
        return 409, (result.stderr or result.stdout).strip() or "factory floor refused the change"
    # The floor stands elsewhere now, so the next poll must rebuild rather than
    # serve the data built before the change.
    invalidate_cache()
    return 200, (result.stdout.strip() or f"priority floor is now {'no floor' if floor is None else f'P{floor}'}")


def _apply_setting(key, value, resetting, confirmed):
    """The one save path for a setting changed from the page: the limits on the main page and the
    Settings screen both come here, and factory_core/settings.py alone decides what is allowed.

    An entry holding confirmation words is not changed unless `confirmed` stands: the caller is
    answered with those words and nothing is changed, and a second change carrying `confirmed` is
    the person's yes to them. A value the list refuses changes nothing, and its refusal — in the
    list's own sentence, naming the setting in plain words — is the answer. Returns (status,
    message, result): the result is (old, new, moved) as the list hands it back, or None where
    nothing was changed. A save forgets the served build, so the next poll rebuilds rather than
    serving data from before the change."""
    entry = settings.entry(key)
    # The door's confirmation words ask before publishing port 8443; closing
    # publishes nothing, so shutting it asks nothing — an off switch must not
    # make a person confirm that anyone can reach the sign-in page.
    opening_door = key == "ASSISTANT_DOOR" and not resetting and str(value).lower() == "yes"
    if entry["confirmation"] and not confirmed and (key != "ASSISTANT_DOOR" or opening_door):
        return 409, entry["confirmation"], None
    try:
        # change_value/change_default, not set_value/reset_value: the one path
        # the terminal command shares, so ASSISTANT_DOOR moved here opens or
        # closes the door in this same save instead of only rewriting its line.
        changed = settings.change_default(key) if resetting else settings.change_value(key, value)
    except settings.Refused as error:
        # A refused closing has still recorded no (settings.py), so the served
        # build would go on showing yes until it expires: forget it here too.
        if key == "ASSISTANT_DOOR":
            invalidate_cache()
        return 409, str(error), None
    invalidate_cache()
    result = changed[:3]
    _old, new, moved = result
    shown = settings.shown_value(entry, new)
    message = f"{entry['name']} is back to its default ({shown})" if resetting else f"{entry['name']} is now {shown}"
    # What the door action itself has to say — its address, the sentence for
    # the assistant, the ordinary-word password warning — stands beside the
    # saved value, so opening from here teaches what opening in a terminal does.
    for door_line in changed[3]:
        message += f" {door_line}"
    for other, before, after in moved:
        message += f"; {other['name']} moved from {settings.shown_value(other, before)} to {settings.shown_value(other, after)} with it"
    return 200, message, result


def _change_limit(payload, field, key):
    """Changes one of this Mac's two limits from the page's global controls, through the settings list.

    The payload names the new limit under `field`, or null for no limit, which the list writes as
    the word none. Any other value is first turned into a string here with str(value), so true,
    1.5 and [5] reach the list as 'True', '1.5' and '[5]' and are refused in that form; for the
    string it receives, factory_core/settings.py alone decides what is allowed: a value it refuses
    changes nothing, and its refusal stands beside the control. Returns (status, message) as
    answer_ask does.
    """
    if not isinstance(payload, dict) or field not in payload:
        return 400, "the limit change must name the new limit"
    value = payload[field]
    status, message, result = _apply_setting(key, "none" if value is None else str(value), False, False)
    if result is None:
        return status, message
    _old, new, _moved = result
    return 200, f"{settings.entry(key)['name']} is now {'no limit' if new == 'none' else new}"


def change_setting(payload):
    """Changes one setting, or returns it to its default, from the Settings screen.

    The payload names the setting by its key and either its new value or `default` true, and
    `confirmed` true where the entry asks first (see `_apply_setting`, the one save path the
    limits use too). A value that is not a string is turned into one with str(value) first, as
    the limits do, so the list refuses it in that form; null stands for the word none. Returns
    (status, message): the saved setting in plain words, the question an unconfirmed risky
    change is answered with, or why nothing was changed.
    """
    if not isinstance(payload, dict):
        return 400, "the setting change must name a setting"
    key = payload.get("key")
    if not isinstance(key, str) or not key:
        return 400, "the setting change must name a setting"
    try:
        entry = settings.entry(key)
    except settings.Refused as error:
        return 404, str(error)
    confirmed = payload.get("confirmed", False)
    if not isinstance(confirmed, bool):
        return 400, "the setting change's confirmation must be true or false"
    resetting = payload.get("default", False)
    if not isinstance(resetting, bool):
        return 400, "the setting change's return to the default must be true or false"
    if resetting and "value" in payload:
        return 400, "the setting change names a value or a return to the default, not both"
    if not resetting and "value" not in payload:
        return 400, "the setting change must name a value or a return to the default"
    value = payload.get("value")
    raw = "none" if value is None else value if isinstance(value, str) else str(value)
    status, message, _result = _apply_setting(entry["key"], raw, resetting, confirmed)
    return status, message


def change_run_limit(payload):
    """Changes how many Runs may build at once (MAX_RUNS), from the page's global control."""
    return _change_limit(payload, "runs", "MAX_RUNS")


def change_project_limit(payload):
    """Changes how many projects may be going at once (MAX_PROJECTS), or none for no limit."""
    return _change_limit(payload, "projects", "MAX_PROJECTS")


def apply_upkeep(payload):
    """Asks for one upkeep turn to apply the saved settings, from the Settings screen.

    The payload names nothing. An apply already waiting or running is left alone — a
    second asking while either stands starts nothing, where asking the upkeep module
    itself while one runs would join another run behind it — and what stands is said.
    Otherwise the apply job is asked for in the upkeep module, which starts its turn
    apart from this server, so a restart of this server stops nothing. Returns
    (status, message) as the other actions do."""
    if payload is not None and not isinstance(payload, dict):
        return 400, "the Apply must name nothing beside it"
    turn = upkeep_module.snapshot()
    if "apply" in turn["waiting"]:
        return 200, "Apply is already waiting."
    if turn["running"] == "apply":
        return 200, "Apply is already running."
    upkeep_module.ask_for("apply")
    return 200, "Apply asked for."


def cancel_upkeep(payload):
    """Drops a waiting apply, from the Settings screen, leaving every other waiting job
    and a running apply standing. The payload names nothing. Returns (status, message):
    the apply dropped, or why nothing was dropped where no apply waits."""
    if payload is not None and not isinstance(payload, dict):
        return 400, "the cancel must name nothing beside it"
    if upkeep_module.drop_waiting("apply"):
        return 200, "Apply dropped."
    return 409, "Apply is not waiting, so nothing was dropped."
