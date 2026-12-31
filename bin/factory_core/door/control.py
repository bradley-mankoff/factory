"""Opening and closing the assistant door: the one place ASSISTANT_DOOR acts (fac-as77.181.6).

`factory settings`, the status page (through factory_core/settings.py) and install
all act here, so the three cannot drift; the setting is read and written only in
settings.py. The GitHub entry's values are never read here — only that its key
lines stand in an owner-only file — and the login job sources that file, so the
secret stands in no plist, Profile line, log or command line. Port 443 is never
named here. Opening and closing share the one closing in `_close_steps`, and an opening
refused before anything is touched reads what stands through that closing's own reading
(`_what_stands`), so its words say truly how the door stands, or that this is not known.

Programs are found as install finds them; the job runs the door through
FACTORY_ROOT, as install's jobs name theirs. Every program runs through
run_bounded, and an answer that never arrived is missing, never empty
(docs/conventions/running-other-tools.md). The time limits are the ones a
person meets; a test may set the launchctl, Tailscale-status, start, close
and loopback-answer waits through FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS,
FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS,
FACTORY_DOOR_START_TIMEOUT_SECONDS, FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS and
FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS, as reads.py takes its deadlines from
the environment.
"""
import json
import os
import pwd
import shlex
import shutil
import socket
import sys
import time
import urllib.error
import urllib.request
from xml.sax.saxutils import escape

from factory_core.place import BIN, FACTORY_ROOT
from factory_core.reads import _deadline_seconds_from_env, run_bounded

# The one public port the door takes. Funnel works on 443, 8443 and 10000 only, and
# 443 carries the private status page, so 8443 — the port the first proof with the
# person's assistant used — is the door's, and no other is ever published for it.
PUBLIC_PORT = 8443
DEFAULT_LOCAL_PORT = 8797
LABEL = "factory.assistant-door"

_ENTRY_FILE = os.path.join(".config", "factory", "assistant-door.env")
_ENTRY_SHOWN = "~/.config/factory/assistant-door.env"
_AGENTS = os.path.join("Library", "LaunchAgents")
_LOG_SHOWN = "~/.local/share/factory/assistant-door.log"


class Refused(Exception):
    """Opening or closing was refused, in plain words for the caller to print."""


def _home():
    """This Mac's home folder, as the account running this command sees it."""
    return os.path.expanduser("~")


def _entry_path():
    """The file holding the GitHub sign-in entry: FACTORY_DOOR_GITHUB_* lines."""
    return os.path.join(_home(), _ENTRY_FILE)


def _plist_path():
    """The login job's plist file for factory.assistant-door."""
    return os.path.join(_home(), _AGENTS, LABEL + ".plist")


def _log_path():
    """Where the door server's own output goes, named in the job and in refusals."""
    return os.path.join(_home(), ".local", "share", "factory", "assistant-door.log")


def _door_program():
    """The door program through FACTORY_ROOT where one stands there, else this version's.

    A login job outlives the version that wrote it, and a version's folder is
    deleted once it goes out of use; LASTING_FOLDER would give the command and
    install different folders, restarting the door in turn.
    """
    lasting = os.path.join(FACTORY_ROOT, "bin", "assistant-door")
    if os.access(lasting, os.X_OK):
        return lasting
    return os.path.join(BIN, "assistant-door")


def _local_port():
    """The loopback port the door listens on: FACTORY_DOOR_LOCAL_PORT, or 8797."""
    raw = os.environ.get("FACTORY_DOOR_LOCAL_PORT")
    if raw is None:
        return DEFAULT_LOCAL_PORT
    if raw.isdigit() and 1 <= int(raw) <= 65535:
        return int(raw)
    raise Refused(f"FACTORY_DOOR_LOCAL_PORT names no port ({raw})")


def _public_url(dns_name):
    """The address clients reach the door at: this Mac's Tailscale name on 8443."""
    return f"https://{dns_name}:{PUBLIC_PORT}"


def _run(command, timeout):
    """Runs one outside program bounded, or None where it never answered.

    An OSError (the program is not there) is the caller's to word, so it stands.
    """
    return run_bounded(command, default_timeout=timeout, track=False)


def _tailscale_bin():
    """FACTORY_TAILSCALE, then PATH, then the app's binary, as install finds it.

    A stand-in named by FACTORY_TAILSCALE is the only program looked for.
    """
    named = os.environ.get("FACTORY_TAILSCALE")
    if named:
        return named
    found = shutil.which("tailscale")
    return found or "/Applications/Tailscale.app/Contents/MacOS/Tailscale"


def _launchctl_bin():
    """The launchctl program, refusing where this home is not the account's own.

    FACTORY_LAUNCHCTL names a stand-in and no other is looked for; without it,
    macOS keeps login jobs for the account, so another home is left alone.
    """
    named = os.environ.get("FACTORY_LAUNCHCTL")
    if named:
        if os.access(named, os.X_OK):
            return named
        raise Refused(f"FACTORY_LAUNCHCTL names no program at {named}")
    account_home = None
    try:
        account_home = pwd.getpwuid(os.getuid()).pw_dir
    except (KeyError, OSError):
        account_home = None
    same = False
    if account_home:
        try:
            same = os.path.samefile(_home(), account_home)
        except OSError:
            same = os.path.realpath(_home()) == os.path.realpath(account_home)
    if not same:
        raise Refused(
            f"the login jobs were left out: {_home()} is not this account's own home folder, "
            "and macOS keeps one set of login jobs for the account"
        )
    return shutil.which("launchctl") or "/bin/launchctl"


def _funnel_step():
    """The exact step that allows Funnel in Tailscale, with the command to run again."""
    return (
        "To allow it, open https://console.tailscale.com/admin/acls in your browser, "
        "expand the Funnel section and choose \"Add Funnel to policy\", save the policy file, "
        "then run: factory settings ASSISTANT_DOOR yes"
    )


def _tailscale_name():
    """This Mac's DNS name from `tailscale status --json`, or the refusing step.

    Name and permission stand under Self (DNSName, Capabilities) in the real
    answer; an answer that never arrived is missing, never an allowed empty.
    """
    tailscale = _tailscale_bin()
    if not os.access(tailscale, os.X_OK):
        raise Refused(
            f"no Tailscale command was found (looked on PATH and at {tailscale}). "
            "Install Tailscale and sign in to your tailnet, then run: factory settings ASSISTANT_DOOR yes"
        )
    try:
        result = _run([tailscale, "status", "--json"], timeout=_deadline_seconds_from_env("FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS", 15))
    except OSError as error:
        raise Refused(f"Tailscale could not be run ({error.strerror or error})")
    if result is None or result.returncode != 0:
        raise Refused(
            "Tailscale did not name this Mac. "
            "Sign in to Tailscale on this Mac, then run: factory settings ASSISTANT_DOOR yes"
        )
    try:
        status = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError):
        status = None
    dns_name = ""
    capabilities = []
    if isinstance(status, dict):
        self_info = status.get("Self") or {}
        if isinstance(self_info, dict):
            dns_name = str(self_info.get("DNSName") or "").rstrip(".")
            if isinstance(self_info.get("Capabilities"), list):
                capabilities = [str(each) for each in self_info["Capabilities"]]
    if not dns_name:
        raise Refused(
            "Tailscale did not name this Mac. "
            "Sign in to Tailscale on this Mac, then run: factory settings ASSISTANT_DOOR yes"
        )
    ports = []
    for capability in capabilities:
        prefix = "https://tailscale.com/cap/funnel-ports?ports="
        if capability.startswith(prefix):
            ports = [each.strip() for each in capability[len(prefix) :].split(",")]
    if "funnel" not in capabilities or str(PUBLIC_PORT) not in ports:
        raise Refused(f"Funnel is not allowed for this Mac in Tailscale. {_funnel_step()}")
    return dns_name


def _github_step(dns_name, first_sentence):
    """The exact steps that make the GitHub sign-in entry, after its first sentence.

    Only key names are ever stood here, never a value: the Client ID and secret the
    new OAuth app shows are the person's to copy into the file.
    """
    public = _public_url(dns_name)
    return (
        f"{first_sentence}\n"
        "To make one:\n"
        f"1. Open https://github.com/settings/applications/new and create a new OAuth app: "
        f"name it \"Factory assistant door\", Homepage URL {public}, Redirect URI: {public}/auth/callback.\n"
        "2. Copy the Client ID and client secret the new app shows.\n"
        f"3. Create the file so only you can read it (install -m 600 /dev/null {_ENTRY_SHOWN}), "
        "then put each of these lines in it, on its own line:\n"
        "FACTORY_DOOR_GITHUB_CLIENT_ID=<the client id>\n"
        "FACTORY_DOOR_GITHUB_CLIENT_SECRET=<the client secret>\n"
        "FACTORY_DOOR_ALLOWED_GITHUB_LOGIN=<your GitHub login name>\n"
        "4. Run again: factory settings ASSISTANT_DOOR yes"
    )


def _require_sign_in_entry(dns_name):
    """Refuses unless the GitHub entry stands complete and owner-only.

    Only key names and non-emptiness are checked; no value is kept or passed on.
    """
    path = _entry_path()
    if not os.path.exists(path):
        raise Refused(_github_step(dns_name, f"no GitHub sign-in entry was found at {_ENTRY_SHOWN}."))
    mode = os.stat(path).st_mode & 0o077
    if mode:
        raise Refused(
            f"{_ENTRY_SHOWN} can be read by other people on this Mac. "
            f"Run: chmod 600 {_ENTRY_SHOWN}, then run: factory settings ASSISTANT_DOOR yes"
        )
    present = set()
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            for raw_line in handle:
                line = raw_line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("export "):
                    line = line[len("export ") :].strip()
                key, separator, value = line.partition("=")
                if separator and value.strip().strip("'\""):
                    present.add(key.strip())
    except OSError as error:
        raise Refused(_github_step(dns_name, f"the GitHub sign-in entry at {_ENTRY_SHOWN} could not be read ({error.strerror or error})."))
    missing = [key for key in ("FACTORY_DOOR_GITHUB_CLIENT_ID", "FACTORY_DOOR_GITHUB_CLIENT_SECRET") if key not in present]
    if "FACTORY_DOOR_ALLOWED_GITHUB_LOGIN" not in present and "FACTORY_DOOR_ALLOWED_GITHUB_ID" not in present:
        missing.append("FACTORY_DOOR_ALLOWED_GITHUB_LOGIN or FACTORY_DOOR_ALLOWED_GITHUB_ID")
    if missing:
        raise Refused(_github_step(dns_name, f"{_ENTRY_SHOWN} is missing {', '.join(missing)}."))


def _install_kit():
    """Fetches the door's packages with uv, or refuses before anything opens.

    Running the door to its usage line is what makes uv fetch its header's
    packages; that line, and only it, says the kit stands installed.
    """
    door = _door_program()
    try:
        result = _run([door], timeout=180)
    except OSError as error:
        raise Refused(
            f"the sign-in kit could not be installed because {door} could not be run ({error.strerror or error}). "
            "Install uv, then run: factory settings ASSISTANT_DOOR yes"
        )
    if result is None:
        raise Refused(
            "the sign-in kit could not be installed: fetching it took too long. "
            "Check the connection, then run: factory settings ASSISTANT_DOOR yes"
        )
    said = f"{result.stdout}\n{result.stderr}"
    if "usage: assistant-door" not in said:
        first = next((line.strip() for line in result.stderr.splitlines() if line.strip()), "no answer")
        raise Refused(
            f"the sign-in kit could not be installed ({first[:200]}). "
            "Check the connection, then run: factory settings ASSISTANT_DOOR yes"
        )


def _entry_stamp():
    """The entry file's time and size, stamped in the plist.

    The job reads the file only at start, so a corrected entry (size or time
    changed, never a value) changes the plist and restarts it.
    """
    try:
        info = os.stat(_entry_path())
    except OSError:
        return "missing"
    return f"{info.st_mtime_ns}:{info.st_size}"


def _plist_text(dns_name, local_port):
    """The login job's plist: the door sourced from its entry file, at login.

    The job sources the file itself, so the secret stands in no plist or
    command line; only the file's path travels.
    """
    door = _door_program()
    home = _home()
    path = "/opt/homebrew/bin:" + os.path.join(home, ".local", "bin") + ":/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    command = f"set -a; . {shlex.quote(_entry_path())}; exec {shlex.quote(door)} {local_port}"
    log = _log_path()
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        f"<!-- assistant-door.env {_entry_stamp()} -->",
        "<plist version=\"1.0\">",
        "<dict>",
        f"\t<key>Label</key><string>{escape(LABEL)}</string>",
        "\t<key>ProgramArguments</key>",
        f"\t<array><string>/bin/sh</string><string>-c</string><string>{escape(command)}</string></array>",
        "\t<key>EnvironmentVariables</key>",
        "\t<dict>",
        f"\t\t<key>PATH</key><string>{escape(path)}</string>",
        f"\t\t<key>FACTORY_DOOR_BASE_URL</key><string>{escape(_public_url(dns_name))}</string>",
        "\t</dict>",
        "\t<key>RunAtLoad</key><true/>",
        "\t<key>KeepAlive</key><true/>",
        f"\t<key>StandardOutPath</key><string>{escape(log)}</string>",
        f"\t<key>StandardErrorPath</key><string>{escape(log)}</string>",
        "</dict>",
        "</plist>",
    ]
    return "\n".join(lines) + "\n"


def _domain():
    """The launchd domain of the signed-in account, as install names it."""
    return f"gui/{os.getuid()}"


def _loaded_from(launchctl):
    """(state, path) for LABEL: loaded from path, absent, or missing.

    Missing is an answer that never arrived, never read as absent.
    """
    try:
        result = _run([launchctl, "print", f"{_domain()}/{LABEL}"], timeout=_deadline_seconds_from_env("FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS", 15))
    except OSError:
        return "missing", None
    if result is None:
        return "missing", None
    if result.returncode != 0:
        return "absent", None
    for line in result.stdout.splitlines():
        if line.startswith("\tpath = "):
            return "loaded", line[len("\tpath = ") :]
    return "loaded", ""


def _is_own_plist(path):
    """Whether a loaded-from path is this home's own plist for LABEL, as install asks."""
    if path == _plist_path():
        return True
    if os.path.basename(path) != LABEL + ".plist":
        return False
    try:
        return os.path.samefile(os.path.dirname(path), os.path.join(_home(), _AGENTS))
    except OSError:
        return False


def _stop_job(launchctl):
    """Asks launchd to stop LABEL and waits, bounded, for it to let go. Says nothing back.

    Whether the job went is read at the end of the closing, not taken from
    this: a bootout cut off may still have stopped it, and one answered
    quickly may still be letting go.
    """
    try:
        result = _run([launchctl, "bootout", f"{_domain()}/{LABEL}"], timeout=_deadline_seconds_from_env("FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS", 15))
    except OSError:
        return
    if result is None:
        return
    deadline = time.monotonic() + _deadline_seconds_from_env("FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS", 10)
    while time.monotonic() < deadline:
        state, _path = _loaded_from(launchctl)
        if state == "absent":
            return
        time.sleep(0.1)


def _port_taken(local_port):
    """Whether binding the loopback port fails, which is how a taken port stands.

    SO_REUSEADDR on the test socket only: a just-stopped door's TIME_WAIT would
    otherwise read as another program holding the port.
    """
    sock = socket.socket()
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", local_port))
        return False
    except OSError:
        return True
    finally:
        sock.close()


def _responds(local_port):
    """Whether anything answers HTTP on the loopback port, whoever it is."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{local_port}/.well-known/oauth-authorization-server", timeout=_deadline_seconds_from_env("FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS", 2)) as reply:
            reply.read(1)
        return True
    except urllib.error.HTTPError:
        return True
    except (OSError, urllib.error.URLError):
        return False


def _answers_as_door(local_port):
    """Whether the loopback answer is this door's discovery document.

    Any other holder answers something else and must never be published.
    """
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{local_port}/.well-known/oauth-authorization-server", timeout=_deadline_seconds_from_env("FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS", 2)) as reply:
            body = reply.read(65536)
    except (OSError, urllib.error.HTTPError, urllib.error.URLError):
        return False
    try:
        data = json.loads(body)
    except (json.JSONDecodeError, TypeError):
        return False
    if not isinstance(data, dict):
        return False
    endpoint = data.get("authorization_endpoint")
    return isinstance(endpoint, str) and endpoint.endswith("/authorize")


def _wait_until_answers_as_door(local_port, seconds=None):
    """Waits, polling the port itself, for the door to answer as this door."""
    if seconds is None:
        seconds = _deadline_seconds_from_env("FACTORY_DOOR_START_TIMEOUT_SECONDS", 30)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if _answers_as_door(local_port):
            return True
        time.sleep(0.5)
    return _answers_as_door(local_port)


def _wait_until_closed(local_port, seconds=None):
    """Waits, polling the port itself, for nothing to answer there."""
    if seconds is None:
        seconds = _deadline_seconds_from_env("FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS", 10)
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not _responds(local_port):
            return True
        time.sleep(0.25)
    return not _responds(local_port)


def _funnel_status(tailscale):
    """`funnel status --json` as a dict, or None where it never answered.

    A dict that arrived, {} included, is handed back as it answered.
    """
    try:
        result = _run([tailscale, "funnel", "status", "--json"], timeout=_deadline_seconds_from_env("FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS", 15))
    except OSError:
        return None
    if result is None or result.returncode != 0:
        return None
    try:
        parsed = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _funnel_published(status):
    """Whether a funnel status answer publishes 8443: only where AllowFunnel names it.

    No AllowFunnel, {} included, means nothing is published there.
    """
    allow = status.get("AllowFunnel")
    if not isinstance(allow, dict):
        return False
    return any(str(host_port).endswith(f":{PUBLIC_PORT}") and bool(allowed) for host_port, allowed in allow.items())


def _port_off():
    """Takes 8443 off the internet where funnel status says it is published. Says nothing back.

    Reading first means an already-off port runs no off (real Tailscale
    refuses off where Funnel is not allowed, and ends "handler does not
    exist" where nothing is published). No Tailscale program, or no answer
    from one, takes nothing off here; what that leaves is read at the end.
    """
    tailscale = _tailscale_bin()
    if not os.access(tailscale, os.X_OK):
        return
    status = _funnel_status(tailscale)
    if status is None or not _funnel_published(status):
        return
    try:
        _run([tailscale, "funnel", f"--https={PUBLIC_PORT}", "off"], timeout=60)
    except OSError:
        pass


def _remove_plist():
    """Takes the plist away where it can. Whether it still stands is read at the end."""
    try:
        os.unlink(_plist_path())
    except OSError:
        pass


def _close_steps(launchctl, local_port):
    """The one closing: every step tried first, then the residue read once.

    Port off, job stopped, file removed — whatever any step answered, with
    no answer taken as its result (a bootout cut off may still have stopped
    the job). Only then are the port, the job, the loopback port and the
    file read, and the message built from those readings alone: an answer
    that never arrived at the reading is missing, never still-loaded. A
    loopback answer is named where the job stands loaded or unknown, and
    where no job stands only when the answer is this door's own: another
    program holding the port is not named as the door.
    """
    _port_off()
    state, loaded_path = _loaded_from(launchctl)
    if state == "loaded" and _is_own_plist(loaded_path):
        _stop_job(launchctl)
        _wait_until_closed(local_port)
    elif state == "missing":
        try:
            _run([launchctl, "bootout", f"{_domain()}/{LABEL}"], timeout=_deadline_seconds_from_env("FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS", 15))
        except OSError:
            pass
        _wait_until_closed(local_port)
    _remove_plist()

    problems, _facts, _missing = _what_stands(launchctl, local_port)
    return problems


def _what_stands(launchctl, local_port):
    """What stands now, read as the closing reads its residue: (problems, facts, missing).

    The problems are closing's sentences, in its order, for whatever is still there: the
    public port, the login job, an answering server, the job file. The facts are what
    _standing_sentence words from: `published` (True, False where Tailscale answered
    that 8443 is off, or None where that answer never arrived), `own_job` (this home's
    job loaded), `door_answers` (this door itself answering on the loopback port) and
    `job_unread` (the job could not be read: launchctl did not answer, or fetching it
    for the reading was refused, launchctl None). An answer that never arrived is
    missing -- named in `missing` -- never read as an answer. Nothing here touches
    anything.
    """
    problems = []
    missing = []
    published = None
    tailscale = _tailscale_bin()
    if os.access(tailscale, os.X_OK):
        status = _funnel_status(tailscale)
        if status is None:
            problems.append(f"port {PUBLIC_PORT} could not be checked (Tailscale did not answer), so it is not known off the internet")
            missing.append(f"port {PUBLIC_PORT} could not be checked (Tailscale did not answer)")
        elif _funnel_published(status):
            published = True
            problems.append(f"port {PUBLIC_PORT} may still be public")
        else:
            published = False
    own_job = False
    job_unread = launchctl is None
    if launchctl is not None:
        state, loaded_path = _loaded_from(launchctl)
        if state == "missing":
            job_unread = True
            problems.append("launchctl did not answer whether the door's login job is loaded")
            missing.append("launchctl did not answer whether the door's login job is loaded")
        elif state == "loaded":
            if _is_own_plist(loaded_path):
                own_job = True
                problems.append("its login job is still loaded")
            else:
                problems.append(f"a {LABEL} job loaded from {loaded_path} is another home's and was left alone")
    else:
        state = "unknown"
        missing.append("the door's login job could not be read")
    answers = _answers_as_door(local_port) if state == "absent" else _responds(local_port)
    if answers:
        problems.append(f"a server still answers on 127.0.0.1:{local_port}")
    if os.path.exists(_plist_path()):
        problems.append(f"its login job file at {_plist_path()} still stands and will start it at the next login")
    # door_answers is always what the loopback port answered as this door, whatever
    # launchctl said; a loaded job is never taken as a running server. Where the job
    # is absent, `answers` already is that reading.
    if state == "absent":
        door_answers = answers
    else:
        door_answers = _answers_as_door(local_port)
    facts = {
        "published": published,
        "own_job": own_job,
        "door_answers": door_answers,
        "job_unread": job_unread,
    }
    return problems, facts, missing


def _standing_sentence(local_port):
    """How the door stands, read without touching anything, as one sentence.

    The reading is `_what_stands`, the one closing reads its residue by. launchctl is
    fetched here only for the reading, where the opening has not fetched it yet; where
    that fetch itself is refused, the refusal is named beside what else never arrived.
    Closed is said only where the job was read and no server answers as the door: an
    answer that never arrived is reported as not known, whatever Tailscale answered,
    a running server is claimed only where this door itself answers, and a loaded
    job alone never counts as a running server.
    """
    refused = None
    try:
        launchctl = _launchctl_bin()
    except Refused as error:
        launchctl = None
        refused = str(error)
    _problems, facts, missing = _what_stands(launchctl, local_port)
    named = list(missing)
    if refused:
        named.append(refused)
    not_known = f"Whether the door is open is not known: {'; '.join(named)}."
    if facts["door_answers"] and facts["published"] is not False:
        return "The door is still open as it was."
    if facts["door_answers"]:
        return (
            f"The door is not open to the assistant: its server answers on the loopback port, "
            f"but port {PUBLIC_PORT} is not published."
        )
    if facts["published"]:
        return f"Port {PUBLIC_PORT} is published, but no door server answers on the loopback port."
    if facts["job_unread"]:
        if facts["published"] is False:
            return f"Port {PUBLIC_PORT} is not published, but whether the door is open is not known: {'; '.join(named)}."
        return not_known
    if facts["own_job"]:
        if facts["published"] is False:
            return (
                f"The door is not open to the assistant: port {PUBLIC_PORT} is not published "
                f"and nothing answers on the loopback port."
            )
        return "The door is not open to the assistant: nothing answers on the loopback port."
    return "The door is closed."


def _with_standing(message, local_port):
    """A pre-opening refusal closed with what stands, as its own sentence."""
    if not message.endswith("."):
        message += "."
    return f"{message} {_standing_sentence(local_port)}"


def _left_sentence(problems):
    """What closing left standing, as one clause beside a refusal, or nothing."""
    if not problems:
        return ""
    return "; " + "; ".join(problems)


def open_door():
    """Opens the door, or refuses before opening.

    Checks first (Tailscale, entry, the launchctl home, kit), port free before
    the job loads, and 8443 published only once the port answers as this door.
    Each of those checks, failing before anything is touched, refuses having
    read what stands — through `_what_stands`, the reading closing uses — so
    its words say how the door stands, or that this is not known and what did
    not answer, and the reading touches nothing. Two refusals say less: a bad
    loopback port name, refused before the checks, says only that; a job
    loaded from another home says this home opened nothing. From the first
    refusal on, and before starting afresh on a reopening, `_close_steps` runs.
    """
    local_port = _local_port()
    try:
        dns_name = _tailscale_name()
        _require_sign_in_entry(dns_name)
        launchctl = _launchctl_bin()
        _install_kit()
    except Refused as error:
        raise Refused(_with_standing(str(error), local_port)) from error

    def refuse(reason, after="", answer_named=False):
        # Every refusal from here on undoes through the one closing first, then
        # names what that closing left standing beside the step that failed.
        # Where the reason already names the server holding the port, that
        # server is not named a second time among what stands.
        problems = _close_steps(launchctl, local_port)
        if answer_named:
            problems = [problem for problem in problems if not problem.startswith("a server still answers")]
        raise Refused(f"{reason}{_left_sentence(problems)}{after}")

    state, loaded_path = _loaded_from(launchctl)
    if state == "missing":
        refuse(
            "launchctl did not answer whether the door's login job is loaded, so the door was closed again",
            ". Run again: factory settings ASSISTANT_DOOR yes",
        )
    if state == "loaded" and not _is_own_plist(loaded_path):
        raise Refused(
            f"a {LABEL} job is already loaded from {loaded_path}, so this home opened nothing. "
            "That job is another home's; close the door from that home's Profile instead"
        )

    plist = _plist_path()
    text = _plist_text(dns_name, local_port)
    changed = True
    if os.path.exists(plist):
        with open(plist, encoding="utf-8", errors="replace") as handle:
            changed = handle.read() != text
    if state == "loaded" and changed:
        # Opening again with changed facts (a new address, or a corrected entry
        # file) closes first, through the same closing, and only then starts
        # afresh — never a bare bootout leaving 8443 public pointing at the
        # freed port. What the closing leaves standing refuses the reopening.
        problems = _close_steps(launchctl, local_port)
        if problems:
            raise Refused(
                f"opening again closed the door first and something still stands{_left_sentence(problems)}. "
                "Run again: factory settings ASSISTANT_DOOR yes"
            )
        state = "absent"
    if state != "loaded" and _port_taken(local_port):
        refuse(
            f"127.0.0.1:{local_port} is already held by another program, so the door cannot start there",
            ". Stop that program, then run: factory settings ASSISTANT_DOOR yes",
            answer_named=True,
        )

    if changed:
        try:
            os.makedirs(os.path.dirname(plist), exist_ok=True)
            os.makedirs(os.path.dirname(_log_path()), exist_ok=True)
            temporary = plist + ".tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                handle.write(text)
            os.replace(temporary, plist)
        except OSError as error:
            refuse(f"the door's login job file at {plist} could not be written ({error.strerror or error}), so the door was closed again")

    if state != "loaded":
        try:
            result = _run([launchctl, "bootstrap", _domain(), plist], timeout=_deadline_seconds_from_env("FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS", 15))
        except OSError as error:
            result = None
            bootstrap_error = error.strerror or str(error)
        else:
            bootstrap_error = ""
        if result is None or result.returncode != 0:
            detail = bootstrap_error or next((line.strip() for line in (result.stderr if result else "").splitlines() if line.strip()), "no answer")
            refuse(f"the door's login job could not be loaded ({detail[:200]}), so the door was closed again")

    start_seconds = _deadline_seconds_from_env("FACTORY_DOOR_START_TIMEOUT_SECONDS", 30)
    if not _wait_until_answers_as_door(local_port, seconds=start_seconds):
        refuse(
            f"the door did not start answering as this door on 127.0.0.1:{local_port} within {start_seconds:g} seconds, so the door was closed again",
            f". Its log is at {_LOG_SHOWN}",
        )

    tailscale = _tailscale_bin()
    try:
        result = _run([tailscale, "funnel", "--bg", f"--https={PUBLIC_PORT}", f"http://127.0.0.1:{local_port}"], timeout=60)
    except OSError as error:
        result = None
        funnel_error = error.strerror or str(error)
    else:
        funnel_error = ""
    if result is None or result.returncode != 0:
        detail = funnel_error or next((line.strip() for line in (result.stderr if result else "").splitlines() if line.strip()), "no answer")
        refuse(
            f"Tailscale refused to publish port {PUBLIC_PORT} ({detail[:200]}), so the door was stopped again",
            f". {_funnel_step()}",
        )

    public = _public_url(dns_name)
    return [
        "Assistant door is open.",
        f"Address for your assistant: {public}/mcp",
        f"Give your assistant this sentence: \"Add a connector with the address {public}/mcp and sign in there with your GitHub.\"",
        "Text shaped like a password or key is blanked in everything the door sends, but a password written as an ordinary word is not blanked.",
    ]


def close_door():
    """Closes the door through `_close_steps`, or refuses naming what stands.

    The setting is recorded no even on refusal, so nothing reopens it. A
    sentence about a standing job file (and install retrying) is said only
    where that file still stands. Nothing is touched from another home.
    """
    local_port = _local_port()
    launchctl = _launchctl_bin()
    problems = _close_steps(launchctl, local_port)
    if problems:
        if any("could not be checked" in problem for problem in problems):
            guidance = "run again when Tailscale runs: factory settings ASSISTANT_DOOR no"
        elif any("may still be public" in problem for problem in problems):
            guidance = f"run: tailscale funnel --https={PUBLIC_PORT} off, or run again: factory settings ASSISTANT_DOOR no"
        else:
            guidance = "run again: factory settings ASSISTANT_DOOR no"
        left = ""
        if os.path.exists(_plist_path()):
            left = f" Its job file at {_plist_path()} was left in place, so the next install retries the closing."
        raise Refused(f"the door is not fully closed: {'; '.join(problems)}. {guidance}.{left}")
    return [f"Assistant door is closed. Port {PUBLIC_PORT} is off the internet and the door server is stopped."]


def main(argv):
    """`open` or `close`, printing refusal words on stderr and ending 1 on refusal."""
    if argv not in (["open"], ["close"]):
        sys.exit("usage: assistant-door-control open|close")
    try:
        lines = open_door() if argv == ["open"] else close_door()
    except Refused as error:
        sys.exit(f"assistant-door: {error}")
    for line in lines:
        print(line)
