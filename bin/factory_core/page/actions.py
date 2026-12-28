"""What the person may do from the page, and who counts as the person. An action needs the key the page
was served with, and comes from this Mac itself or over Tailscale from the person's own login.
"""
import json
import os
import secrets
import subprocess
from factory_core.page.freshness import invalidate_cache
from factory_core.page.main_screen import roadmap_entry
from factory_core.page.questions import open_asks
from factory_core.page.reading import bd_timeout_seconds, earliest_root_bead, profile_value, project_beads, repo_named
from factory_core.place import BIN
from factory_core.projects import below_priority_floor, priority_floor
from factory_core.reads import text_or_none


# The key the page carries, made fresh each time this server starts. The page sends
# it with every action it posts, and an action without it is refused: another
# website open in the Mac's browser can reach this loopback address but cannot
# read the page, so it cannot carry the key or answer for the person. The key is
# required on every path (authorized), and the name the request arrives under
# must still be this server's own — the loopback address at its port, or this
# Mac's recorded Tailscale name — which is what refuses a rebound website that
# read the key off the page through its own name.
ACTION_KEY = secrets.token_urlsafe(32)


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


def authorized(handler):
    """Whether a request acting on the page — answering an Ask, changing a priority — comes from the person.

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
    if key is None or not secrets.compare_digest(key.encode("utf-8", "ignore"), ACTION_KEY.encode()):
        return False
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
    # — sent no identity headers at all — can arrive through Serve reading ACTION_KEY
    # off the page and naming the loopback address at this server's port as its Host.
    # Only a request with none of the three headers counts as the Mac itself.
    forwarded = any(
        handler.headers.get(name) is not None
        for name in ("X-Forwarded-For", "X-Forwarded-Host", "Tailscale-User-Login")
    )
    if forwarded:
        return (
            login is not None
            and recorded_login is not None
            and secrets.compare_digest(login.strip().encode("utf-8", "ignore"), recorded_login.encode())
            and at_recorded_tailscale_name(host, recorded_name)
        )
    return loopback_at_hub_port(host)


def answer_ask(payload):
    """Records one answer the way answering in the asking Manager's pane would.

    The payload names the project, the Bead and Run the Ask concerns, and the
    person's words — or, for a grilling round, `answers`: its cards' answers by
    number, each with `yes` true or with typed `words`, which go to
    `factory answer --answers` on standard input so the words are recorded by
    number exactly as the command records a pane answer. The Ask is looked
    up among the project's open Asks as factory asks reads them now, so an Ask that is no longer open — already
    answered in a pane, or never there — is refused and nothing is written;
    when this Ask's own read could not finish, the lookup runs over only
    what it freshly read, and a miss there says the questions could not be
    read instead — while a miss this read proves absent, a Bead whose
    label these Beads no longer carry among them, says no longer open
    even though another read in the project is still unfinished
    (open_asks).
    The words then go to `factory answer` in the project's folder, with this
    server's own FACTORY_PM_AGENT taken out of its environment: the page is
    not the asking pane, so the asking Manager gets its Notice, as it does
    when the person answers anywhere but its own pane. A gate reads the words
    the way factory answer reads a landing's (landing_answer_truthiness):
    words that read as yes approve it in Archon, and only words that read as a
    plain no — an opening no word, a negation directly governing the approval
    itself, or a plain rework request opening the answer — reject it with those words
    as the reason. A rework mention in any other shape reads as neither, so it
    cannot reject a gate by mistake, and a symbol after a sentence of approval
    reads as neither, so it neither approves nor rejects on such a sentence.
    Words that read as neither, a held-back or conditional approval included,
    are refused here, asking for a
    yes or a no with what to change, exactly as a pane answer holds such words
    back from a landing.
    Returns
    (status, message): the status the page is answered with, and factory
    answer's own line when it refuses.
    """
    if not isinstance(payload, dict):
        return 400, "the answer must name a project, an Ask and the person's words"
    project = payload.get("project")
    bead = payload.get("bead")
    run = payload.get("run")
    words = payload.get("answer")
    answers = payload.get("answers")
    decision = payload.get("decision") or ""
    if not isinstance(project, str) or not project or not isinstance(bead, str) or not bead:
        return 400, "the answer must name a project and the Bead its Ask concerns"
    if run is not None and not isinstance(run, str):
        return 400, "the answer's Run must be named as text or left out"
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
    asks, absent_proven = open_asks(repo, bead, run or None)
    match = None
    for ask in asks:
        if run:
            if ask["run"] == run and ask["bead"] == bead:
                match = ask
                break
        elif ask["bead"] == bead and ask["run"] is None:
            match = ask
            break
    if match is None:
        if not absent_proven:
            # This Ask's own read could not finish, so its absence from
            # the fresh read proves nothing about it: say the questions
            # could not be read rather than calling a shown question
            # closed. Another Ask's unfinished read proves nothing here
            # and never turns this refusal into that one.
            return 502, "the project's questions could not be read completely, so nothing was answered"
        return 404, "that Ask is no longer open, so nothing was answered"
    given = None
    if match["kind"] == "gate":
        # A tap says which it is. Words alone never decide a gate: whether "looks good, ship it"
        # approves is a reading, and nothing here reads.
        if decision == "yes":
            arguments = [match["run"], "approve"]
        elif decision == "no":
            arguments = [match["run"], "reject", words]
        else:
            return 400, "tap Yes to approve it, or Send back with what to change"
    elif answers is not None:
        arguments, given = [match["bead"], "--answers"], json.dumps(answers)
    else:
        arguments = [*([f"--{decision}"] if decision else []), match["bead"], words]
    env = _as_the_person()
    try:
        result = subprocess.run(
            [os.path.join(BIN, "factory"), "answer", *arguments],
            cwd=repo, env=env, input=given, capture_output=True, text=True,
        )
    except OSError as error:
        return 502, f"factory answer could not be run: {error}"
    if result.returncode != 0:
        return 409, (result.stderr or result.stdout).strip() or "factory answer refused the answer"
    # The answered Ask is gone, so the next poll must rebuild rather than serve
    # the build that still shows it waiting.
    invalidate_cache()
    return 200, result.stdout.strip()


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
    reached. Returns (status, message) as answer_ask does.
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
    neither a priority nor null is refused and changes nothing. Returns
    (status, message) as answer_ask does.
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
