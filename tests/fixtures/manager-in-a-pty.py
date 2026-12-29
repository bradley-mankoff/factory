#!/usr/bin/env python3
"""Starts real Managers with a real pi in terminals of their own, for tests/self-restart.test.ts.

    manager-in-a-pty.py <repo> <scratch home> <pi> <test provider> <projects dir> <manager>... <restart|two>

Each <manager> is <launcher>=<folder>=<pane>, a launcher in project-manager/, the folder to start
it in, and its herdr pane, or nothing when it stands in no pane. The GM always stands in
<projects dir>, which the profile written here names. In `two` the test has put factoryHome's
stand-in herdr first on PATH and named STAND_INS, and this prints the resume command each Manager
reported to it; in `restart` it prints what the Factory's record said of the one Manager after
each thing done to it. Only a real terminal shows what these are about: a text box with words in
it, keys pressed, and a process that becomes another in the same place.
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
with open(os.path.join(factory, "commands", "pi"), "w") as handle:
    handle.write(f'#!/bin/sh\nexec "{pi}" "$@"\n')
os.chmod(os.path.join(factory, "commands", "pi"), 0o755)
extensions = os.path.join(factory, "pm-agent", "extensions")
for name in ("factory-manager", "record"):
    os.symlink(os.path.join(factory, "project-manager", f"{name}.ts"), os.path.join(extensions, f"{name}.ts"))
shutil.copy(provider, os.path.join(extensions, "zz-test-provider.ts"))


def stamp(words):
    with open(os.path.join(factory, "managers-stamp"), "w") as handle:
        handle.write(words + "\n")


stamp("one")
env = {
    "HOME": home, "PATH": os.environ["PATH"], "TERM": "xterm-256color", "LANG": "en_US.UTF-8", "TMPDIR": os.environ.get("TMPDIR", "/tmp"),
    "FACTORY_MANAGER_QUIET_MS": "1000", "FACTORY_MANAGER_SPREAD_MS": "0", "FACTORY_MANAGER_LOOK_MS": "200",
    "PI_SKIP_VERSION_CHECK": "1", "PI_OFFLINE": "1", "PI_TELEMETRY": "0",
}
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


def rows():
    done = subprocess.run(["sqlite3", "-json", os.path.join(factory, "record.db"), "SELECT label, folder, pid, started_at, state, session_file, ended_at FROM managers"], capture_output=True, text=True)
    return json.loads(done.stdout) if done.returncode == 0 and done.stdout.strip() else []


def wait_for(holds, seconds=20):
    """The Manager's row once it is as wanted, or as it stands when the time is up."""
    until = time.time() + seconds
    while time.time() < until:
        found = rows()
        if found and holds(found[0]):
            return found[0]
        look(0.2)
    found = rows()
    return found[0] if found else {}


def two_managers():
    """Every Manager started once each stands idle in the record and has reported to herdr: the
    record's label and folder for each, and the resume command each reported."""
    until = time.time() + 60
    found = []
    reports = []
    while time.time() < until:
        found = rows()
        try:
            with open(os.path.join(os.environ["STAND_INS"], "herdr.log")) as handle:
                told = handle.read().splitlines()
        except (KeyError, OSError):
            told = []
        reports = [line.rsplit(" -- ", 1)[-1] for line in told if "report-agent" in line]
        if len(found) >= len(children) and all(row["state"] == "idle" for row in found) and len(reports) >= len(children):
            break
        look(0.2)
    return {"folder": projects, "managers": [{"label": row["label"], "folder": row["folder"]} for row in found], "reports": reports}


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
seen = {"child": child}
try:
    first = seen["started"] = wait_for(lambda row: row["state"] == "idle")
    look(0.5)
    os.write(screen, b"half written")
    look(0.5)
    stamp("two")
    look(3)
    seen["with words in its box"] = wait_for(lambda row: True)
    os.write(screen, b"\x15")
    second = seen["once the box is empty"] = wait_for(lambda row: row["started_at"] != first["started_at"] and row["state"] == "idle")
    asked = subprocess.run([os.path.join(factory, "bin", "factory"), "restart", "gm", "a test asked"], env=env, capture_output=True, text=True)
    seen["said"] = asked.stdout + asked.stderr
    third = seen["asked to"] = wait_for(lambda row: row["started_at"] != second["started_at"] and row["state"] == "idle")
    seen["requests left"] = os.listdir(os.path.join(factory, "restart"))
    look(0.5)
    os.write(screen, b"/quit\r")
    seen["quit"] = wait_for(lambda row: row["state"] == "ended")
finally:
    kill_started()
print(json.dumps(seen))
