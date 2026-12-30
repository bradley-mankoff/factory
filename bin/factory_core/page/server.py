"""The page's server: hosting, who may act, and one address for each screen.

A screen is its facts, in one module here, and its view, in one .html and one .js file here. A new
screen is those files and one address below. shared.js is what every screen uses, and style.css is the
one stylesheet, on Open Props' tokens (MIT, its licence beside it). The page asks nothing of the
internet: it is served on the loopback address and over the tailnet, and works offline.
"""
import contextlib
import functools
import json
import mimetypes
import os
import re
import sys
import threading
import time
from factory_core.page import actions
from factory_core.page.actions import (
    action_key, answer_ask, apply_upkeep, cancel_upkeep, change_priority_floor, change_project_limit,
    change_run_limit, change_setting, refusal, set_all_projects_going, set_priority, set_project_going,
)
from factory_core.page.bars import (
    bar_page_has_settings, bar_settings, bar_snapshot, pages_on, save_bar_settings, sidebar_pages,
    touch_bar_wanted,
)
from factory_core.page.chains_screen import chains_page, save_chain
from factory_core.page.epics_screen import epics_page, place_epic_move
from factory_core.page.freshness import page_data
from factory_core.page.questions import runs_waiting_on_a_question
from factory_core.page.runs_facts import runs_page
from factory_core.page.settings_facts import setting_warnings, settings_page
from factory_core.place import FACTORY_DEMOS, LASTING_FOLDER
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit


def bar_page_data(page):
    """One menu bar app's page: its sidebar, its snapshot, and a plain line when it has none."""
    snapshot, message = bar_snapshot(page)
    return {"title": page["title"], "pages": sidebar_pages("../", page["path"]), "snapshot": snapshot, "message": message}


# A Range request's bytes, in the three forms a player uses: a span (bytes=2-5), everything
# from one byte (bytes=0-) and a number of bytes at the end (bytes=-4). Anything else, such
# as several spans in one request, is answered as the whole file, which HTTP allows.
# bin/demos-serve answers its published demos the same way, because Safari on iPhone plays
# an mp4 only from a server that does.
RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


HERE = os.path.dirname(os.path.realpath(__file__))


@functools.lru_cache(maxsize=None)
def file_of(name):
    """One of the page's own files, read once: a new version comes with a new server."""
    with open(os.path.join(HERE, name), encoding="utf8") as handle:
        return handle.read()


def screen(name, **filled):
    """A screen as it is served: its HTML with the shared script and its own in it, and the words
    this answer fills in. One request brings the whole screen, which suits a phone on a slow link."""
    script = f"<script>\n{file_of('shared.js')}{file_of(name + '.js')}</script>"
    shown = file_of(name + ".html").replace("__SCRIPTS__", script).replace("__HUB_ACTION_KEY__", action_key())
    for place, words in filled.items():
        shown = shown.replace(place, words)
    return shown


class Hub(BaseHTTPRequestHandler):
    """Answers GET / with the page, GET /data.json with its data, GET /style.css with
    the one shared stylesheet every page links and GET /open-props-license.txt with
    that stylesheet's Open Props licence (fac-as77.24.8), GET /runs/ and
    GET /runs/data.json with the Runs page and its facts, GET /settings/ and
    GET /settings/data.json with the Settings page and every setting's facts,
    GET /<page>/,
    GET /<page>/data.json with each bar page and its snapshot (fac-as77.24.1),
    GET /<page>/settings.json with a bar page's settings (fac-as77.24.3),
    GET /epics/ and GET /epics/data.json?project=<name> with the Epics page and one project's
    Epics in their order (epics_screen.py), POST /epics/place to move one Epic to where a
    dropped row landed, from the person alone,
    and GET /demos/<file> with a demo, a slideshow or a video, that this
    server itself serves, records an answer at
    POST /answer, changes a priority at POST /priority, changes the priority
    floor at POST /floor, sets projects going at POST /go and POST /go-all,
    changes the Run limit at POST /runs-limit and the project limit at POST /project-limit,
    changes one setting at POST /settings/save, asks for an Apply at
    POST /settings/apply and drops a waiting one at POST /settings/apply/cancel, and
    hands a Bar settings save at POST /<page>/settings to that page's Bar settings
    program, from the person alone, GET /chains/ and GET /chains/data.json with the Chains
    screen and its facts (chains_screen.py), POST /chains/save to save one role's Chain
    through pi-chains-config, from the person alone, and refuses the rest."""

    def log_message(self, *args):
        """Says nothing: the page asks every few seconds, and a log line each time is noise."""

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path
        if path == "/":
            self.answer(200, "text/html; charset=utf-8", screen("main").encode())
        elif path == "/data.json":
            # The sidebar is named fresh with each poll, so a bar page this
            # Mac gains or loses joins and leaves without a rebuild; the
            # build itself is the cached one. The mistyped-setting warnings
            # are named fresh the same way, so a hand edit to the Profile or
            # a project's file warns — or goes — on the very next poll,
            # inside the build cache's seconds, instead of waiting for a
            # rebuild the poll only starts in the background.
            payload = dict(page_data())
            payload["pages"] = sidebar_pages("", "main")
            payload["setting_warnings"] = setting_warnings()
            self.answer(200, "application/json", json.dumps(payload).encode())
        elif path == "/runs/":
            self.answer(200, "text/html; charset=utf-8", screen("runs").encode())
        elif path == "/runs/data.json":
            facts = {"pages": sidebar_pages("../", "runs"), **runs_page(parsed.query, runs_waiting_on_a_question)}
            self.answer(200, "application/json", json.dumps(facts).encode())
        elif path == "/settings/":
            self.answer(200, "text/html; charset=utf-8", screen("settings").encode())
        elif path == "/settings/data.json":
            facts = {"pages": sidebar_pages("../", "settings"), **settings_page()}
            self.answer(200, "application/json", json.dumps(facts).encode())
        elif path in ("/runs", "/settings", "/chains", "/epics", *(f"/{page['path']}" for page in pages_on())):
            # Without its trailing slash the page's relative links would
            # resolve outside the mount it was reached through (under
            # /hub/, to /), so send the browser to the relative
            # <page>/, which stays inside it, carrying any filter the
            # bare address named (fac-as77.24.2) with it.
            location = f"{path[1:]}/" + (f"?{parsed.query}" if parsed.query else "")
            self.answer(301, "text/plain; charset=utf-8", b"", headers=(("Location", location),))
        elif path == "/style.css":
            # The one shared stylesheet (fac-as77.24.8), named by each page
            # relative to its own address — style.css from Main, ../style.css
            # from every other page — so it resolves inside this server's root on
            # the Mac and inside the /hub/ mount on the phone alike.
            self.answer(200, "text/css; charset=utf-8", file_of("style.css").encode())
        elif path == "/open-props-license.txt":
            self.answer(200, "text/plain; charset=utf-8", file_of("open-props-license.txt").encode())
        elif path == "/epics/":
            self.answer(200, "text/html; charset=utf-8", screen("epics").encode())
        elif path == "/epics/data.json":
            facts = {"pages": sidebar_pages("../", "epics"), **epics_page(parsed.query)}
            self.answer(200, "application/json", json.dumps(facts).encode())
        elif path == "/chains/":
            self.answer(200, "text/html; charset=utf-8", screen("chains").encode())
        elif path == "/chains/data.json":
            chains, message = chains_page()
            payload = {"title": "Chains", "pages": sidebar_pages("../", "chains"), "chains": chains, "message": message}
            self.answer(200, "application/json", json.dumps(payload).encode())
        elif path.startswith("/demos/"):
            self.serve_demo(path)
        else:
            served = False
            for page in pages_on():
                if path == f"/{page['path']}/settings.json":
                    settings, message = bar_settings(page)
                    self.answer(200, "application/json", json.dumps({"title": page["title"], "settings": settings, "message": message}).encode())
                    served = True
                    break
                if path == f"/{page['path']}/data.json":
                    self.answer(200, "application/json", json.dumps(bar_page_data(page)).encode())
                    served = True
                    break
                if path == f"/{page['path']}/":
                    touch_bar_wanted(page["source"])
                    settings_button = '<button id="settings-button" type="button" aria-label="Settings">\u2699\ufe0f</button>' if bar_page_has_settings(page) else ""
                    shown = screen("bar", __BAR_TITLE__=page["title"], __SETTINGS_BUTTON__=settings_button)
                    self.answer(200, "text/html; charset=utf-8", shown.encode())
                    served = True
                    break
            if not served:
                self.answer(404, "text/plain; charset=utf-8", b"not found\n")

    def serve_demo(self, path):
        """Answers one GET or HEAD for a file in the demos folder, read only.

        The route exists for a demo with no published address: the folder is the
        whole of what it publishes, so a name resolving outside the folder — by
        .., an encoded climb or a link — and a missing file are both answered
        404, never with anything outside the folder. A Range request is answered
        with only the bytes it names and status 206, as a player that seeks asks.
        """
        name = unquote(path[len("/demos/"):])
        folder = os.path.realpath(FACTORY_DEMOS)
        try:
            target = os.path.realpath(os.path.join(folder, name)) if name else folder
        except ValueError:
            target = None
        inside = target is not None and os.path.commonpath([folder, target]) == folder
        if "\x00" in name or not name or not inside or not os.path.isfile(target):
            self.answer(404, "text/plain; charset=utf-8", b"not found\n")
            return
        size = os.path.getsize(target)
        start, end, status = 0, size - 1, 200
        match = RANGE.match(self.headers.get("Range", "").strip())
        if match and size > 0:
            begin, last = match.groups()
            start = int(begin) if begin else max(size - int(last or 0), 0)
            end = min(int(last), size - 1) if begin and last else size - 1
            if start >= size or start > end:
                self.answer(416, "text/plain; charset=utf-8", b"", headers=(("Content-Range", f"bytes */{size}"),))
                return
            status = 206
        length = max(0, end - start + 1)
        content_type = mimetypes.guess_type(target)[0] or "video/mp4"
        headers = [("Accept-Ranges", "bytes")]
        if content_type == "text/html":
            # A slideshow is a file an agent made: held apart even opened alone on
            # this server's own origin, so its scripts run in an opaque origin and
            # cannot read this page or its answer key from the same host.
            headers.append(("Content-Security-Policy", "sandbox allow-scripts"))
        if status == 206:
            headers.append(("Content-Range", f"bytes {start}-{end}/{size}"))
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        for header_name, header_value in headers:
            self.send_header(header_name, header_value)
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(target, "rb") as demo:
                demo.seek(start)
                remaining = length
                while remaining:
                    chunk = demo.read(min(remaining, 64 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        """Records one Ask's answer, changes a priority, the floor, a limit or one setting, asks for an Apply or drops a waiting one, sets projects going or hands a Bar page's settings save to its settings program, from the person alone.

        Every action is refused — and changes nothing — unless it carries the
        key the page was served with and arrives at the loopback address at this
        server's port or at this Mac's recorded Tailscale name with the
        person's recorded login (refusal). The writes this server ever
        takes are POST /answer, POST /priority, POST /floor, POST /runs-limit,
        POST /project-limit, POST /go, POST /go-all, POST /settings/save,
        POST /settings/apply and POST /settings/apply/cancel, POST /epics/place,
        which moves one Epic through place_epic (epics_screen.py), POST /chains/save,
        which saves one role's Chain through pi-chains-config and writes nothing itself,
        and POST /<page>/settings, which hands a bar page's
        settings save to that bar's settings program and writes nothing
        itself (fac-as77.24.3); every other POST is refused as before.
        """
        path = urlsplit(self.path).path
        # Every write this server takes, with what its guard answers someone who
        # is not the person: one map, so a new action is named once, here.
        actions = {
            "/epics/place": (place_epic_move, "only the person can move an Epic from this page"),
            "/chains/save": (save_chain, "only the person can change Chains from this page"),
            "/answer": (answer_ask, "only the person can answer from this page"),
            "/priority": (set_priority, "only the person can change a priority from this page"),
            "/go": (set_project_going, "only the person can set a project going from this page"),
            "/go-all": (set_all_projects_going, "only the person can set projects going from this page"),
            "/floor": (change_priority_floor, "only the person can change the priority floor from this page"),
            "/runs-limit": (change_run_limit, "only the person can change the Run limit from this page"),
            "/project-limit": (change_project_limit, "only the person can change the project limit from this page"),
            "/settings/save": (change_setting, "only the person can change a setting from this page"),
            "/settings/apply": (apply_upkeep, "only the person can apply settings from this page"),
            "/settings/apply/cancel": (cancel_upkeep, "only the person can cancel applying settings from this page"),
        }
        # A bar page's settings save (fac-as77.24.3): one POST under each bar
        # page's own path, guarded exactly as an answer is, handing the new
        # values to that bar's settings program. Its handler also hands back
        # the program's new settings document, answered beside the message.
        for bar_page in pages_on():
            actions[f"/{bar_page['path']}/settings"] = (
                lambda payload, page=bar_page: save_bar_settings(page, payload),
                "only the person can change settings from this page",
            )
        if path not in actions:
            self.answer(405, "text/plain; charset=utf-8", b"read only\n", headers=(("Allow", "GET"),))
            return
        handler, not_the_person = actions[path]
        refused = refusal(self, not_the_person)
        if refused:
            self.answer(403, "application/json", json.dumps({"message": refused}).encode())
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        # An answer may carry pictures decoded to 20 MB together (actions.PICTURE_LIMIT), which as
        # the base64 the page sends them in is under 28 MB; every other request keeps the small
        # limit it has always had. The refusal still comes before any picture is read or saved.
        limit = 32 * 1024 * 1024 if path == "/answer" else 65536
        if length < 0 or length > limit:
            message = (
                "The answer is too long to be one reply, and pictures together are more than 20 MB, so nothing was changed."
                if path == "/answer" and length > limit
                else "the request is too long to be one reply"
            )
            self.answer(400, "application/json", json.dumps({"message": message}).encode())
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8")) if length else None
        except (ValueError, UnicodeDecodeError):
            payload = None
        # Every handler hands back its status and its message; a handler that
        # redraws its screen (a Bar settings save, a Chains save) also hands
        # back the document to redraw from as a third item, a mapping named
        # for the body field that carries it.
        status, message, *extra = handler(payload)
        body = {"message": message}
        if extra and isinstance(extra[0], dict):
            body.update(extra[0])
        self.answer(status, "application/json", json.dumps(body).encode())

    def read_only(self):
        """Refuses every request that would change anything but an answer."""
        self.answer(405, "text/plain; charset=utf-8", b"read only\n", headers=(("Allow", "GET"),))

    do_DELETE = do_PATCH = do_PUT = read_only
    do_HEAD = do_GET

    def answer(self, status, content_type, body, headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


def what_it_runs_on(folder):
    """The Factory's modules and the page's own files as they stand, and the version's folder they are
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
    a page that is already up. It waits until they stand still for one look, because an install writes
    them one by one."""
    started = last = what_it_runs_on(folder)
    while True:
        time.sleep(look_every)
        now = what_it_runs_on(folder)
        if now != started and now == last:
            os.execv(sys.argv[0], sys.argv)
        last = now


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: hub-serve <port>")
    actions.HUB_PORT = int(sys.argv[1])
    action_key()  # Now, so two first requests at once cannot each make one.
    modules = os.path.join(LASTING_FOLDER, "bin", "factory_core")
    threading.Thread(target=start_again_when_replaced, args=(modules,), daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", actions.HUB_PORT), Hub).serve_forever()
