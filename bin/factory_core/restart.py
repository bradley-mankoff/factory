"""Starting again when replaced: a long-running server becomes its new version by itself.

The status page (bin/hub-serve) and the assistant door (bin/assistant-door) both run for days,
started by a login job. An install puts each version in its own folder and swings the
versions/in-use link to the new one, so the files a running server imported change under it
without any command being given to it. The watcher here reads what stands in the modules
folder through that link; once it has changed and stands still for one look, the server
replaces itself with `os.execv(sys.argv[0], sys.argv)` — its own command line, whose path is
the lasting one the login job names, so the new image is the new version, on the same port,
with the same environment. Standing still for one look matters because an install writes the
files one by one: replacing itself half-way could exec a version still being written.
"""
import contextlib
import os
import sys
import time


def what_it_runs_on(folder):
    """The Factory's modules and the servers' own files as they stand, and the version's folder they are
    in, to see that an install changed them."""
    found = [(os.path.realpath(folder), "", 0, 0)]
    for where, _folders, files in os.walk(folder):
        for name in files:
            if name.endswith((".py", ".js", ".css", ".html")):
                with contextlib.suppress(OSError):
                    now = os.stat(os.path.join(where, name))
                    found.append((where, name, now.st_mtime_ns, now.st_size))
    return sorted(found)


def start_again_when_replaced(folder, look_every=10.0):
    """Becomes a new server on the same port once the files it runs on have changed, so an update reaches
    a server that is already up. It waits until they stand still for one look, because an install writes
    them one by one."""
    started = last = what_it_runs_on(folder)
    while True:
        time.sleep(look_every)
        now = what_it_runs_on(folder)
        if now != started and now == last:
            os.execv(sys.argv[0], sys.argv)
        last = now
