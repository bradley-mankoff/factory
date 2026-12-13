"""Watch several herdr panes' agent status over one socket connection and print each change.

Usage: python3 -I watch-panes.py <seconds> <pane id>...   Exits after <seconds>.
"""

import json
import os
import socket
import sys
import time

# The id herdr echoes on the subscribe acknowledgement, so the reply can be told from an event.
REQUEST_ID = "gm_watch"


def main(argv: list[str]) -> int:
    if len(argv) < 3 or argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0 if len(argv) > 1 else 2

    try:
        seconds = float(argv[1])
    except ValueError:
        print(__doc__)
        return 2
    if seconds < 0:
        print(__doc__)
        return 2
    pane_ids = argv[2:]

    with socket.socket(socket.AF_UNIX) as sock:
        sock.connect(os.environ.get("HERDR_SOCKET_PATH", os.path.expanduser("~/.config/herdr/herdr.sock")))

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
                event = json.loads(line)
                if event.get("id") == REQUEST_ID:
                    print("ack" if "result" in event else "error " + json.dumps(event.get("error")), flush=True)
                    continue
                data = event.get("data") or event.get("params") or event
                print(time.strftime("%H:%M:%S"), json.dumps(data)[:300], flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
