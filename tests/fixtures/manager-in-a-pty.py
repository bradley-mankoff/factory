#!/usr/bin/env python3
"""Starts real Managers with a real pi in terminals of their own, for tests/self-restart.test.ts.

    manager-in-a-pty.py <repo> <scratch home> <pi> <test provider> <projects dir> <manager>... <restart|two>

Each <manager> is <launcher>=<folder>=<pane>, a launcher in project-manager/, the folder to start
it in, and its herdr pane, or nothing when it stands in no pane. The GM always stands in
<projects dir>, which the profile written here names. It prints one JSON object. In `two` the test
has put factoryHome's stand-in herdr first on PATH and named STAND_INS, and the object holds the
resume command each Manager reported to it. In `rename` the one Manager is the planning agent
of an Epic open at the install (fac-as77.189.9): started by its old launcher under its eo label
with unread lines in both its Notice files, it restarts itself on the stamp change in its own
process, and the object holds its record rows and what the test provider was sent. In `restart` it holds what the Factory's record said of
the one Manager after each thing done to it, under `rows`, and the logged arguments of every pi
start under `args`, plus `child`, `said` (what `factory restart` said) and `requests_left` (the
restart requests left behind).
Only a real terminal shows what these are about: a text box with words in it, keys pressed, and a
process that becomes another in the same place.
"""
import fcntl
import json
import os
import pty
import select
import shutil
import struct
import subprocess
import sys
import termios
import time

# Five minutes, as hangLimit in hang-limit.ts: every wait here for something to happen takes it,
# so that only a hang reaches it and a busy Mac is never taken for one.
HANG_SECONDS = 5 * 60

repo, home, pi, provider, projects = sys.argv[1:6]
scenario = sys.argv[-1]
factory = os.path.join(home, ".local", "share", "factory")
for folder in ("commands", "pm-agent/extensions"):
    os.makedirs(os.path.join(factory, folder))
os.makedirs(os.path.join(home, ".config", "factory"))
for folder in ("bin", "project-manager", "skills"):
    shutil.copytree(os.path.join(repo, folder), os.path.join(factory, folder))
shutil.copy(os.path.join(repo, "GLOSSARY.md"), factory)
with open(os.path.join(home, ".config", "factory", "profile"), "w") as handle:
    handle.write(f"GM_MODEL=reply-test/reply\nPM_MODEL=reply-test/reply\nPROJECTS_DIR={projects}\n")
    if scenario == "rename":
        handle.write("EM_MODEL=reply-test/reply\n")
with open(os.path.join(factory, "commands", "pi"), "w") as handle:
    # Each start begins with a `start` line, so a test can read the arguments of the last one.
    handle.write(f'#!/bin/sh\n{{ printf "start\\n"; for arg in "$@"; do printf "arg=%s\\n" "$arg"; done; }} >> "{home}/pi-args.log"\nexec "{pi}" "$@"\n')
os.chmod(os.path.join(factory, "commands", "pi"), 0o755)
extensions = os.path.join(factory, "pm-agent", "extensions")
for name in ("factory-manager", "record") + (("notices",) if scenario == "rename" else ()):
    os.symlink(os.path.join(factory, "project-manager", f"{name}.ts"), os.path.join(extensions, f"{name}.ts"))
shutil.copy(provider, os.path.join(extensions, "zz-test-provider.ts"))
shutil.copy(os.path.join(repo, "tests", "fixtures", "chain-model.ts"), os.path.join(extensions, "zz-test-chain.ts"))


def stamp(words):
    with open(os.path.join(factory, "managers-stamp"), "w") as handle:
        handle.write(words + "\n")


def profile_model(model):
    with open(os.path.join(home, ".config", "factory", "profile"), "w") as handle:
        handle.write(f"GM_MODEL={model}\nPROJECTS_DIR={projects}\n")


stamp("one")
env = {
    "HOME": home, "PATH": os.environ["PATH"], "TERM": "xterm-256color", "LANG": "en_US.UTF-8", "TMPDIR": os.environ.get("TMPDIR", "/tmp"),
    "FACTORY_MANAGER_QUIET_MS": "1000", "FACTORY_MANAGER_CLOSE_QUIET_MS": "10000", "FACTORY_MANAGER_SPREAD_MS": "0", "FACTORY_MANAGER_LOOK_MS": "200",
    "REPLY_TEST_HOLD": os.path.join(home, "hold-reply"),
    "PI_SKIP_VERSION_CHECK": "1", "PI_OFFLINE": "1", "PI_TELEMETRY": "0",
}
if scenario == "rename":
    env["FACTORY_NOTICES_READ_EVERY_MS"] = "15000"
    env["REPLY_TEST_LOG"] = os.path.join(home, "requests.log")
    # The planning agent as the install found it: started by the old launcher under its eo
    # label, reading the eo Notice file, its environment naming the Epic in FACTORY_EO_EPIC.
    # The unread lines stand in both files already: its own eo file's, and the retired
    # agent's em file's, which no session has taken in. Its first read is long past the
    # restart the stamp change below asks for, so both lines wait for the renamed session.
    rename_folder = sys.argv[6].split("=", 2)[1]
    rename_labels = {}
    for role in ("eo", "em"):
        named = subprocess.run([os.path.join(factory, "bin", "pm-pane"), rename_folder, "fac-123", role], capture_output=True, text=True)
        rename_labels[role] = named.stdout.strip()
    notices_dir = os.path.join(factory, "notices")
    os.makedirs(notices_dir, exist_ok=True)
    with open(os.path.join(notices_dir, rename_labels["eo"] + ".md"), "w") as handle:
        handle.write("2026-12-31 09:00 A line that waited unread in the old file.\n")
    with open(os.path.join(notices_dir, rename_labels["em"] + ".md"), "w") as handle:
        handle.write("2026-12-31 09:05 A line the retired agent left unread in the new file.\n")
    old_start = [
        "#!/bin/sh",
        'factory=$(cd "$(dirname "$0")/.." && pwd)',
        'export FACTORY_PM_AGENT="' + rename_labels["eo"] + '"',
        "export FACTORY_EO_EPIC=fac-123",
        "export FACTORY_PM_BRANCH=fac-123-work",
        'export FACTORY_NOTICES_FILE="$factory/notices/' + rename_labels["eo"] + '.md"',
        'export PI_CODING_AGENT_DIR="$factory/pm-agent"',
        "export FACTORY_MANAGER_PID=$$",
        '"$factory/bin/record" manager-started "$FACTORY_PM_AGENT" eo fac-123 fac-123-work "$PWD" "$$" || true',
        'exec "$factory/commands/pi" --model reply-test/reply',
        "",
    ]
    with open(os.path.join(factory, "project-manager", "old-start"), "w") as handle:
        handle.write("\n".join(old_start))
    os.chmod(os.path.join(factory, "project-manager", "old-start"), 0o755)

children = []
screens = []


def start_manager(launcher, folder, pane):
    """Starts one real Manager in its own terminal. A pane names it in herdr, so it reports its
    resume command there, as it does for real; STAND_INS, when the test gave one, is factoryHome's
    stand-in herdr's folder, passed on for it to log to."""
    child, screen = pty.fork()
    if child == 0:
        os.chdir(folder)
        own = dict(env)
        if pane:
            own.update(HERDR_ENV="1", HERDR_PANE_ID=pane)
            if "STAND_INS" in os.environ:
                own["STAND_INS"] = os.environ["STAND_INS"]
        os.execve(launcher, [launcher], own)
    fcntl.ioctl(screen, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
    children.append(child)
    screens.append(screen)


for spec in sys.argv[6:-1]:
    launcher, folder, pane = spec.split("=", 2)
    start_manager(os.path.join(factory, "project-manager", launcher), folder, pane)


def look(seconds):
    """Lets the terminals run on for a while, reading what they draw so that they never block."""
    until = time.time() + seconds
    while time.time() < until:
        ready, _, _ = select.select(screens, [], [], 0.05)
        for each in ready:
            try:
                os.read(each, 65536)
            except OSError:
                pass


def pi_args():
    with open(os.path.join(home, "pi-args.log")) as handle:
        return handle.read()


def rows():
    done = subprocess.run(["sqlite3", "-json", os.path.join(factory, "record.db"), "SELECT label, folder, pid, started_at, state, session_file, ended_at FROM managers"], capture_output=True, text=True)
    return json.loads(done.stdout) if done.returncode == 0 and done.stdout.strip() else []


def until_true(what, found, rest=lambda: look(0.2)):
    """What `found` gives once it gives something; stops the scenario, naming `what`, on a hang."""
    end = time.time() + HANG_SECONDS
    while True:
        value = found()
        if value:
            return value
        if time.time() > end:
            raise RuntimeError(f"waited {HANG_SECONDS} seconds for {what}")
        rest()


def first_row(holds):
    found = rows()
    return found[0] if found and holds(found[0]) else None


def wait_for(what, holds=lambda row: True):
    """The Manager's row once it is as wanted."""
    return until_true(what, lambda: first_row(holds))


def two_managers():
    """Every Manager started once each stands idle in the record and has reported to herdr: the
    record's label and folder for each, and the resume command each reported."""
    def all_reported():
        found = rows()
        try:
            with open(os.path.join(os.environ["STAND_INS"], "herdr.log")) as handle:
                told = handle.read().splitlines()
        except (KeyError, OSError):
            told = []
        reports = [line.rsplit(" -- ", 1)[-1] for line in told if "report-agent" in line]
        if len(found) >= len(children) and all(row["state"] == "idle" for row in found) and len(reports) >= len(children):
            return {"folder": projects, "managers": [{"label": row["label"], "folder": row["folder"]} for row in found], "reports": reports}
        return None

    return until_true("every Manager to stand idle and report to herdr", all_reported)


def kill_started():
    for each in children:
        try:
            os.kill(each, 9)
        except OSError:
            pass


if scenario == "two":
    try:
        print(json.dumps(two_managers()))
    finally:
        kill_started()
    sys.exit(0)

child, screen = children[0], screens[0]


def idle_row():
    """The Manager's row once idle, polled tightly: the caller acts in the first moments
    after the start, before the Manager's first look for a change."""
    def drain():
        if select.select([screen], [], [], 0.01)[0]:
            try:
                os.read(screen, 65536)
            except OSError as error:
                raise RuntimeError("the Manager's terminal closed before the Manager stood idle") from error

    return until_true("the Manager to stand idle after its start", lambda: first_row(lambda row: row["state"] == "idle"), drain)


def stage(key, before, words=None):
    """Waits for the restart a stage asks for, stores its row under key, and hands it back."""
    row = wait_for(f"the Manager to restart {words or key}", lambda found: found["started_at"] != before["started_at"] and found["state"] == "idle")
    seen[key] = row
    return row


if scenario == "rename":
    seen = {"child": child}
    try:
        first = seen["started"] = idle_row()
        stamp("two")
        seen["restarted"] = wait_for("the Manager to restart at the install", lambda found: found["label"].startswith("em-") and found["started_at"] != first["started_at"] and found["state"] == "idle")
        # Both unread lines reach the renamed session: poll the provider's log, letting the
        # terminal run so nothing blocks, then a little longer so a second handing-over
        # would show in it before the test counts each line once.
        def sent():
            try:
                with open(os.path.join(home, "requests.log")) as handle:
                    return handle.read()
            except OSError:
                return ""

        def both_lines_sent():
            text = sent()
            return text if "waited unread in the old file" in text and "retired agent left unread" in text else None

        until_true("the two unread lines to reach the renamed session", both_lines_sent, lambda: look(0.5))
        look(3)
        seen["requests"] = sent()
    finally:
        kill_started()
    print(json.dumps({"rows": {key: value for key, value in seen.items() if isinstance(value, dict)}, "requests": seen.get("requests", ""), "child": child}))
    sys.exit(0)

seen = {"child": child}
args = {}
try:
    first = seen["started"] = idle_row()
    stamp("early")
    first = stage("after the early stamp", first)
    look(0.5)
    os.write(screen, b"half written")
    look(0.5)
    stamp("two")
    look(3)
    seen["with words in its box"] = wait_for("the Manager's row")
    os.write(screen, b"\x15")
    second = stage("once the box is empty", first)
    asked = subprocess.run([os.path.join(factory, "bin", "factory"), "restart", "gm", "a test asked"], env=env, capture_output=True, text=True)
    seen["said"] = asked.stdout + asked.stderr
    third = stage("asked to", second, "when asked to")
    seen["requests left"] = os.listdir(os.path.join(factory, "restart"))
    stamp("three")
    os.write(screen, b"/new\r")
    look(0.5)
    fourth = stage("after /new", third)
    look(3)
    seen["still after /new"] = wait_for("the Manager's row")
    stamp("four")
    os.write(screen, b"/reload\r")
    look(0.5)
    stage("after /reload", fourth)
    look(3)
    seen["still after /reload"] = wait_for("the Manager's row")
    os.write(screen, b"/model reply-test/reply-two\r")
    look(0.5)
    os.write(screen, b"/thinking high\r")
    look(0.5)
    stamp("five")
    fifth = stage("after the hand-picked model", seen["after /reload"])
    args["after the hand-picked model"] = pi_args()
    stamp("five again")
    fifth_again = stage("after the hand-picked model again", fifth)
    args["after the hand-picked model again"] = pi_args()
    profile_model("reply-test/reply-two")
    stamp("six")
    sixth = stage("after the profile model", fifth_again)
    profile_model("reply-test/reply")
    stamp("seven")
    seventh = stage("back on the profile model", sixth)
    args["back on the profile model"] = pi_args()
    profile_model("reply-test/reply-two:high")
    stamp("eight")
    eighth = stage("after the suffixed profile model", seventh)
    args["after the suffixed profile model"] = pi_args()
    profile_model("reply-test/reply")
    stamp("nine")
    ninth = stage("back on reply after the suffix", eighth)
    args["back on reply after the suffix"] = pi_args()
    profile_model("reply-two")
    stamp("ten")
    tenth = stage("after the bare profile model", ninth)
    args["after the bare profile model"] = pi_args()
    profile_model("reply-test/reply")
    stamp("eleven")
    eleventh = stage("back on reply after the bare model", tenth)
    args["back on reply after the bare model"] = pi_args()
    profile_model("reply-tw")
    stamp("twelve")
    twelfth = stage("after the partial profile model", eleventh)
    args["after the partial profile model"] = pi_args()
    profile_model("reply-test/reply")
    stamp("thirteen")
    thirteenth = stage("back on reply after the partial model", twelfth)
    args["back on reply after the partial model"] = pi_args()
    profile_model("chain/pm")
    stamp("fourteen")
    fourteenth = stage("after the chain profile model", thirteenth)
    args["after the chain profile model"] = pi_args()
    os.write(screen, b"/model reply-test/reply-two\r")
    look(0.5)
    os.write(screen, b"/thinking high\r")
    look(0.5)
    stamp("fifteen")
    fifteenth = stage("after the hand-picked model on the chain", fourteenth)
    args["after the hand-picked model on the chain"] = pi_args()
    stamp("sixteen")
    stage("after the hand-picked model on the chain again", fifteenth)
    args["after the hand-picked model on the chain again"] = pi_args()
    # Closing itself (fac-as77.36.2): a request older than two minutes is dropped, and a fresh
    # one is not acted on over words in the box, with a prompt open or at work, or idle while a
    # message stands queued -- each held longer than the close's ten seconds after the last
    # key, so that condition alone keeps the Manager standing -- or within those ten seconds
    # of a key pressed for /new or just before its own restart. The queued message is the one
    # /compact leaves behind when it aborts a held turn, below. Once the box is empty and it
    # is quiet with nothing queued the Manager quits itself and its
    # record holds its goodbye, leaving the request for the tidying to take away.
    close_dir = os.path.join(factory, "close")
    os.makedirs(close_dir, exist_ok=True)
    close_file = os.path.join(close_dir, str(child))

    def leave_close_request(age_seconds=0):
        with open(close_file, "w") as handle:
            handle.write("gm\n")
        if age_seconds:
            old = time.time() - age_seconds
            os.utime(close_file, (old, old))

    def take_close_request():
        try:
            os.unlink(close_file)
        except OSError:
            pass

    hold_file = os.path.join(home, "hold-reply")
    current = seen["after the hand-picked model on the chain again"]
    leave_close_request(180)
    look(1.5)
    seen["stale close dropped"] = wait_for("the Manager's row")
    seen["close requests after the stale one"] = os.listdir(close_dir)
    # A key pressed for /new still counts after the reload it makes: no key is pressed after
    # it, so a Manager that had forgotten it would close at once instead of standing.
    os.write(screen, b"/new\r")
    look(3)
    current = wait_for("the Manager to stand idle", lambda row: row["state"] == "idle")
    seen["after /new for closing"] = current
    leave_close_request()
    look(2)
    seen["close after /new, a recent key"] = wait_for("the Manager's row")
    take_close_request()
    # A key pressed just before a stamp restart still counts in the process that follows it.
    os.write(screen, b"x\x15")
    stamp("seventeen")
    current = stage("after a restart that followed a key", current)
    leave_close_request()
    look(2)
    seen["close after a restart, a recent key"] = wait_for("the Manager's row")
    take_close_request()
    look(0.5)
    # A prompt open is not quiet, although the box behind it is empty: held open longer than
    # the close's ten seconds after the last key that opened it.
    os.write(screen, b"/reply-test-prompt\r")
    current = wait_for("the Manager to show a prompt", lambda row: row["state"] == "asking")
    seen["with a prompt open"] = current
    leave_close_request()
    look(12)
    seen["close with a prompt open"] = wait_for("the Manager's row")
    take_close_request()
    os.write(screen, b"\x1b")
    current = wait_for("the Manager to stand idle", lambda row: row["state"] == "idle")
    # A turn starting drops a close request left while the Manager stood idle.
    with open(hold_file, "w") as handle:
        handle.write("hold\n")
    leave_close_request()
    os.write(screen, b"start please\r")
    current = wait_for("the Manager to be at work", lambda row: row["state"] == "working")
    seen["working after a close request"] = current
    look(1)
    seen["close requests after agent start"] = os.listdir(close_dir)
    os.unlink(hold_file)
    current = wait_for("the Manager to stand idle", lambda row: row["state"] == "idle")
    # A Manager at work is not quiet: held at work longer than the close's ten seconds after
    # the last key that started the turn, so the work alone keeps it standing. A message sent
    # behind that turn queues in pi, and /compact below shows that queue outliving the turn:
    # compacting aborts the held turn, the aborted run ends without draining the queue, and
    # the Manager stands idle with the message still queued -- the state where the queued
    # check alone, held past the close's ten seconds after the last key (/compact's), keeps
    # it standing. The hold file stays through the compact, or the turn would answer and
    # drain the queue before /compact could abort it.
    with open(hold_file, "w") as handle:
        handle.write("hold\n")
    os.write(screen, b"hold please\r")
    current = wait_for("the Manager to be at work", lambda row: row["state"] == "working")
    leave_close_request()
    look(12)
    seen["close while working"] = wait_for("the Manager's row")
    os.write(screen, b"queued please\r")
    look(1)
    seen["close while queued"] = wait_for("the Manager's row")
    take_close_request()
    os.write(screen, b"/compact\r")
    look(3)
    current = wait_for("the Manager to stand idle", lambda row: row["state"] == "idle")
    leave_close_request()
    look(20)
    seen["close while queued and idle"] = wait_for("the Manager's row")
    seen["close requests while queued and idle"] = os.listdir(close_dir)
    take_close_request()
    os.unlink(hold_file)
    # The queued message is restored to the text box (alt+up) and the box emptied, so no
    # message stays queued for the stages after this one.
    os.write(screen, b"\x1bp")
    look(0.5)
    os.write(screen, b"\x15")
    look(0.5)
    current = wait_for("the Manager to stand idle", lambda row: row["state"] == "idle")
    look(0.5)
    # Words in the box hold the close past the full fifteen minutes (ten seconds here, against
    # the restart's one second above): held there longer than those ten seconds after the last
    # key, so the words alone keep the Manager standing. Emptying the box is then a recent key.
    os.write(screen, b"half written")
    look(0.5)
    leave_close_request()
    look(12)
    seen["close with words in its box"] = wait_for("the Manager's row")
    seen["close requests with words in its box"] = os.listdir(close_dir)
    os.write(screen, b"\x15")
    look(2)
    seen["close just after its box was emptied"] = wait_for("the Manager's row")
    seen["closed"] = wait_for("the Manager to close itself", lambda row: row["state"] == "ended")
    seen["close requests after closing"] = os.listdir(close_dir)
    seen["before closing"] = seen["after the hand-picked model on the chain again"]
    seen["before the final close"] = current
finally:
    kill_started()
print(json.dumps({"rows": {key: value for key, value in seen.items() if isinstance(value, dict)}, "args": args, "child": child, "said": seen.get("said", ""), "requests_left": seen.get("requests left", []), "close_requests_after_the_stale_one": seen.get("close requests after the stale one", []), "close_requests_with_words_in_its_box": seen.get("close requests with words in its box", []), "close_requests_after_closing": seen.get("close requests after closing", []), "close_requests_after_agent_start": seen.get("close requests after agent start", []), "close_requests_while_queued_and_idle": seen.get("close requests while queued and idle", [])}))
