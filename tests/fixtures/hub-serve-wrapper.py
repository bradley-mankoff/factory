"""Runs the hub page server for tests/hub.test.ts, so the server ends with the test process.

Usage: hub-serve-wrapper.py <hub-serve command> <port>

The caller names the server to run and its port, and holds this process's
stdin pipe open for as long as the server should live. The wrapper loads that
server as a module and runs its main() — the server's own main, unchanged,
with no bytecode written beside it — in a thread, while the wrapper's main
thread waits on stdin. When the pipe closes the wrapper exits, threads and
all, and the server in it ends with the wrapper. The wrapper reads stdin only
once the server module has loaded, so a pipe closed during the load ends the
wrapper after it.

The pipe is what stops a killed test process leaving a page server behind:
SIGKILLing the test process closes its end of the pipe whether or not any
handler in it could run, the wrapper sees the end of its stdin, and the
server ends within moments. Running the server in this process, rather
than as a child this wrapper would have to find and kill, means the death of
this wrapper for any reason — a signal included — is the server's death too,
with no grandchild left behind for anyone to hunt down. bin/hub-serve itself
is untouched: run as the live login job it reads no stdin and behaves
exactly as before, because nothing about this wrapper reaches it there.
"""
import importlib.machinery
import importlib.util
import os
import sys
import threading

if len(sys.argv) != 3:
    sys.exit("usage: hub-serve-wrapper.py <hub-serve> <port>")

command, port = sys.argv[1], sys.argv[2]

loader = importlib.machinery.SourceFileLoader("hub_serve_under_test", command)
spec = importlib.util.spec_from_loader("hub_serve_under_test", loader)
hub = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = hub

# Compiling the server file must write no bytecode beside it, so the flag is
# set only while its code is read, and put back to the value it had — usually
# unset — before the module runs. Restoring it matters beyond this wrapper:
# bin/hub-serve sets the flag itself when it loads bin/factory, and the test
# that proves it can only see that if nothing here has already set it for
# the whole process. A wrapper-wide flag would pass that test whatever the
# server did, and a live server that had lost its own line would dirty bin/
# with no test noticing.
previous_dont_write_bytecode = sys.dont_write_bytecode
sys.dont_write_bytecode = True
try:
    code = loader.get_code(spec.name)
finally:
    sys.dont_write_bytecode = previous_dont_write_bytecode

# The server's main() reads its port from argv[1], as it does when launchd or
# a test runs bin/hub-serve as a program: the name of the program first, then
# the port, and nothing else it needs to know.
sys.argv = [command, port]
exec(code, hub.__dict__)


def serve():
    try:
        hub.main()
    except BaseException as error:
        print(f"hub-serve-wrapper: the page server ended: {error}", file=sys.stderr)
        os._exit(1)


threading.Thread(target=serve, daemon=True).start()

while os.read(0, 1):
    pass

os._exit(0)
