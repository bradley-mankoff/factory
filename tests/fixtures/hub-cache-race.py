"""Drives bin/hub-serve's page cache through the stale-rebuild race, for tests/hub.test.ts.

Loads the hub server as a module and stands in for its build with a slow one: a
build reads the priority the moment it starts, then waits until the driver lets
it finish. The driver runs one poll on a stale cache, so a background rebuild
starts and reads the old priority (P2) and waits; then the priority changes to
P0 and the cache is invalidated, exactly as a priority change from the page
does after updating the root Bead; then the next poll builds fresh and shows
P0; then the waiting background rebuild is let go. It prints, as one JSON line,
the priority each poll showed, so the caller can check that a later poll still
shows P0 after the old rebuild has had its chance to overwrite the cache.
"""
import importlib.machinery
import importlib.util
import json
import os
import sys
import threading
import time

# Loading the hub server must write no bytecode beside it: the loader would
# otherwise leave a __pycache__ folder in the bin folder it loads from,
# dirtying every checkout, Run worktree and installed copy that runs this driver.
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("hub", sys.argv[1])
spec = importlib.util.spec_from_loader("hub", loader)
hub = importlib.util.module_from_spec(spec)
loader.exec_module(hub)

state = {"priority": 2}
blocking = threading.Event()
started = threading.Event()
release = threading.Event()


def build_data():
    seen = state["priority"]
    if blocking.is_set():
        started.set()
        release.wait(10)
    return {"priority": seen}


hub.build_data = build_data
os.environ["HUB_CACHE_SECONDS"] = "0"

first = hub.page_data()

blocking.set()
stale = hub.page_data()
assert started.wait(10), "the background rebuild never started"

state["priority"] = 0
hub.invalidate_cache()
blocking.clear()
after_change = hub.page_data()

release.set()
# Wait for the stale rebuild to finish on its own terms, rather than a fixed
# sleep that might let it go too early on a slow Mac: it clears the cache's
# refreshing mark when it is done, whether it stores its build or throws it away.
deadline = time.monotonic() + 10
while hub._cache["refreshing"] and time.monotonic() < deadline:
    time.sleep(0.01)
assert not hub._cache["refreshing"], "the background rebuild never finished"
os.environ["HUB_CACHE_SECONDS"] = "60"
later = hub.page_data()

print(json.dumps({"first": first, "stale": stale, "after_change": after_change, "later": later}))
