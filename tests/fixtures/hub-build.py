"""Builds the hub page's data once, in-process, for tests/hub.test.ts (fac-as77.102).

Loads bin/hub-serve as a module (writing no bytecode beside it, the way the
cache-race fixture does) and prints one JSON line: the same object GET
/data.json carries, so a caller can read the page's data without a live server
where the live server adds nothing. The caller names the server to load and
the scratch Mac's folders through the same HUB_* environment the server reads,
so the build is the server's own build_data, not a second implementation.
"""
import importlib.machinery
import importlib.util
import json
import sys

sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("hub", sys.argv[1])
spec = importlib.util.spec_from_loader("hub", loader)
hub = importlib.util.module_from_spec(spec)
loader.exec_module(hub)

print(json.dumps(hub.build_data()))
