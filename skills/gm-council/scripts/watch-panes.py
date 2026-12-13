"""Watch several herdr panes' agent status over one socket connection and print each change.

Usage: python3 -I watch-panes.py <seconds> <pane id>...   Exits after <seconds>.

Output contract, one line per message, read by the GM:

- ``ack`` on its own line when herdr accepts the subscription.
- ``error <json>`` when herdr refuses the subscription; the watcher then
  exits 1 at once instead of waiting out <seconds>.
- ``error cannot connect to herdr at <path>: <reason>`` when no herdr socket
  answers at the socket path; the watcher then exits 1 at once.
- ``error invalid JSON from herdr`` when herdr sends a line that is not
  a JSON object; the watcher then exits 1 at once.
- ``HH:MM:SS <json>`` for each status event, where <json> is the event's
  data cut to 300 characters. The cut keeps one event to one short line the
  GM can scan in its context; the pane and the member's reply file hold the
  full detail, so nothing the GM acts on is lost.

Exit codes: 0 when <seconds> pass or herdr closes the connection, 1 on a
refused subscription, an unreachable herdr or a line from herdr that is
not a JSON object, and 2 on a usage error or bad <seconds> (a non-number,
a negative number, or nan/inf), decided before connecting. Pass 600 seconds
(ten minutes) in a council: the 2026-12-13 trial's replies were all in
within three minutes, and ten minutes leaves a slower member time to settle
before the GM looks again.
"""

import json
import math
import os
import socket
import sys
import time

# The id herdr echoes on the subscribe acknowledgement, so the reply can be told from an event.
REQUEST_ID = "gm_watch"


def usage_error() -> int:
    print(__doc__, file=sys.stderr)
    return 2


def main(argv: list[str]) -> int:
    if len(argv) == 2 and argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0

    try:
        seconds = float(argv[1])
        valid = len(argv) >= 3 and math.isfinite(seconds) and seconds >= 0
    except (IndexError, ValueError):
        valid = False
    if not valid:
        return usage_error()

    pane_ids = argv[2:]

    socket_path = os.environ.get("HERDR_SOCKET_PATH", os.path.expanduser("~/.config/herdr/herdr.sock"))
    with socket.socket(socket.AF_UNIX) as sock:
        try:
            sock.connect(socket_path)
        except OSError as error:
            print(f"error cannot connect to herdr at {socket_path}: {error}", flush=True)
            return 1

        request = {
            "id": REQUEST_ID,
            "method": "events.subscribe",
            "params": {
                "subscriptions": [
                    {"type": "pane.agent_status_changed", "pane_id": pane_id}
                    for pane_id in pane_ids
                ]
            },
        }
        sock.sendall((json.dumps(request) + "\n").encode())
        sock.settimeout(1.0)

        buffer = b""
        end = time.time() + seconds
        while time.time() < end:
            try:
                chunk = sock.recv(65536)
            except socket.timeout:
                continue
            if not chunk:
                break
            buffer += chunk
            while b"\n" in buffer:
                line, buffer = buffer.split(b"\n", 1)
                try:
                    event = json.loads(line)
                except ValueError:
                    event = None
                if not isinstance(event, dict):
                    print("error invalid JSON from herdr", flush=True)
                    return 1
                if event.get("id") == REQUEST_ID:
                    if "result" in event:
                        print("ack", flush=True)
                        continue
                    print("error " + json.dumps(event.get("error")), flush=True)
                    return 1
                data = event.get("data") or event.get("params") or event
                print(time.strftime("%H:%M:%S"), json.dumps(data)[:300], flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
