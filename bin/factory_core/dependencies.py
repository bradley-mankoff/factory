"""Gives a fresh worktree of a Node project its locked dependencies, before a check runs there.

Such a worktree has the lockfile and no node_modules, and its check would fail on a missing linter
instead of judging the work (fac-as77.115). They come from the project's one shared install
(bin/shared-deps), or from npm ci where sharing does not fit. A project with no root lockfile, or with
its dependencies standing, is left alone. Where installing fails the check still runs, and what it
cannot find says why.
"""
import os
import subprocess
import time

from factory_core.place import BIN


def install(clamp=()):
    """Installs them into the current folder, each installer started behind the words of `clamp`.
    Returns the sentence to show, or "" when there was nothing to do."""
    if not os.path.isfile("package-lock.json") or os.path.lexists("node_modules"):
        return ""
    began, said = time.monotonic(), ""
    for command in ([os.path.join(BIN, "shared-deps"), "."], ["npm", "ci"]):
        try:
            done = subprocess.run([*clamp, *command], capture_output=True, text=True, errors="replace")
        except OSError as error:
            said = str(error)
            continue
        said = (done.stdout + done.stderr).strip()
        if os.path.lexists("node_modules"):
            return f"installed the project's locked dependencies in {time.monotonic() - began:.0f} seconds"
    return f"the project's locked dependencies could not be installed: {said.splitlines()[-1]}" if said else ""
