"""Prints bin/hub-serve's cache length with no override and with one, for tests/hub.test.ts.

Loads the hub server as a module (writing no bytecode beside it, the way the
cache race fixture does) and reads cache_seconds twice: once with
HUB_CACHE_SECONDS taken out of the environment, so the server's own default
shows, and once with it set to 7, so the override shows. It prints one JSON
line: {"default_seconds": ..., "override_seconds": ...}.
"""
import importlib.machinery
import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("hub", sys.argv[1])
spec = importlib.util.spec_from_loader("hub", loader)
hub = importlib.util.module_from_spec(spec)
loader.exec_module(hub)

os.environ.pop("HUB_CACHE_SECONDS", None)
default_seconds = hub.cache_seconds()
os.environ["HUB_CACHE_SECONDS"] = "7"
override_seconds = hub.cache_seconds()

print(json.dumps({"default_seconds": default_seconds, "override_seconds": override_seconds}))
