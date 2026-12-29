"""Runs the status page's server for a test, and ends with it: page-server.py <port> <bin folder>.

The test holds this process's standard input open. When the test ends for any reason, killed outright
included, the pipe closes and the server goes with it, so no test leaves a server behind.
"""
import os
import sys
import threading

folder = sys.argv[2]
sys.argv = [sys.argv[0], sys.argv[1]]
sys.path.insert(0, os.path.abspath(folder))
from factory_core.page.server import main  # noqa: E402

threading.Thread(target=main, daemon=True).start()
while os.read(0, 1):
    pass
os._exit(0)
