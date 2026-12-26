#!/usr/bin/env python3
"""Starts a real GM with a real pi in a terminal of its own, and follows it, for tests/self-restart.test.ts.

    manager-in-a-pty.py <repo> <scratch home> <pi> <test provider>

It prints one JSON object: what the Factory's record said of the Manager after each thing done to it.
Only a real terminal shows what this is about: a text box with words in it, keys pressed, and a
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

repo, home, pi, provider = sys.argv[1:]
factory = os.path.join(home, ".local", "share", "factory")
for folder in ("commands", "pm-agent/extensions"):
    os.makedirs(os.path.join(factory, folder))
os.makedirs(os.path.join(home, ".config", "factory"))
for folder in ("bin", "project-manager", "skills"):
    shutil.copytree(os.path.join(repo, folder), os.path.join(factory, folder))
shutil.copy(os.path.join(repo, "GLOSSARY.md"), factory)
with open(os.path.join(home, ".config", "factory", "profile"), "w") as handle:
    handle.write(f"GM_MODEL=reply-test/reply\nPROJECTS_DIR={home}/projects\n")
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
child, screen = pty.fork()
if child == 0:
    launcher = os.path.join(factory, "project-manager", "gm")
    os.execve(launcher, [launcher], env)
fcntl.ioctl(screen, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))


def look(seconds):
    """Lets the terminal run on for a while, reading what it draws so that it never blocks."""
    until = time.time() + seconds
    while time.time() < until:
        if select.select([screen], [], [], 0.05)[0]:
            try:
                os.read(screen, 65536)
            except OSError:
                return


def rows():
    done = subprocess.run(["sqlite3", "-json", os.path.join(factory, "record.db"), "SELECT pid, started_at, state, session_file, ended_at FROM managers"], capture_output=True, text=True)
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
    try:
        os.kill(child, 9)
    except OSError:
        pass
print(json.dumps(seen))
