"""Runs the status page's server for a test, and ends with it: page-server.py <port>.

The test holds this process's standard input open. When the test ends for any reason, killed outright
included, the pipe closes and the server goes with it, so no test leaves a server behind.
"""
import os
import sys
import threading

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "bin"))
from factory_core.page.server import main  # noqa: E402

threading.Thread(target=main, daemon=True).start()
while os.read(0, 1):
    pass
os._exit(0)
