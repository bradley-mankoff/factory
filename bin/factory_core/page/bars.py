"""The pages drawn from the menu bar apps' own snapshots, usage and memory. Each app is the one writer of
its numbers, and a Mac without the app has no such page. PARTS switches each page on or off, apart from
the app itself: a page draws from the app's snapshot program while the app is closed.
"""
import json
import os
import subprocess
import threading
import time

from factory_core import settings as settings_module


# The pages the sidebar can open beside Main: the app each is drawn from, the path it answers under,
# and its name; then the app's login job and the names PARTS takes for the app and for its page. The Runs
# page's facts are the Factory's own (runs_facts.py), drawn by the same script, and nothing switches it off.
BAR_PAGES = (
    {"source": "memory-bar", "path": "memory", "title": "Memory",
     "job": "com.bradley-mankoff.memory-bar", "app_part": "memory-app", "page_part": "memory-page"},
    {"source": "usage-bar", "path": "usage", "title": "Usage",
     "job": "com.bradley-mankoff.usagebar", "app_part": "usage-app", "page_part": "usage-page"},
    {"source": "factory", "path": "runs", "title": "Runs"},
)


_BAR_PROGRAM_CACHE = {}


_BAR_PROGRAM_ATTEMPTS = {}


_BAR_PROGRAM_LOCK = threading.Lock()


def bars_folder():
    """The folder the bars publish their snapshots and wanted markers in."""
    return os.path.join(os.path.expanduser("~"), ".local", "state", "bars")


def bar_snapshot_path(source):
    """One bar's snapshot file."""
    return os.path.join(bars_folder(), f"{source}.json")


def bar_wanted_path(source):
    """One bar's wanted marker, touched while one of its pages is open."""
    return os.path.join(bars_folder(), f"{source}.wanted")


def bar_snapshot_program(source):
    """One bar's snapshot program, printing a fresh snapshot on stdout."""
    return os.path.join(os.path.expanduser("~"), ".local", "bin", f"{source}-snapshot")


def bar_config_program(source):
    """One bar's settings program, printing its bar-config/1 settings on `get` and saving checked values on `set`."""
    return os.path.join(os.path.expanduser("~"), ".local", "bin", f"{source}-config")


def bar_page_has_settings(page):
    """Whether this Mac can serve one bar page's settings: its settings program is there."""
    return os.path.isfile(bar_config_program(page["source"]))


def app_pages():
    """The pages drawn from an app, each with its app's login job and its switches."""
    return [page for page in BAR_PAGES if "job" in page]


def pages_on():
    """The pages this server answers for: those PARTS switches on, and the Runs page."""
    parts = settings_module.words_in(settings_module.get_value("PARTS"))
    return [page for page in BAR_PAGES if "job" not in page or page["page_part"] in parts]


def bar_page_available(page):
    """Whether this Mac can serve one bar page: its snapshot file is there, or its snapshot program is."""
    if page["source"] == "factory":
        # The Runs come from the Factory itself, so every Mac has this page.
        return True
    return os.path.isfile(bar_snapshot_path(page["source"])) or os.path.isfile(bar_snapshot_program(page["source"]))


def sidebar_pages(prefix, current):
    """The sidebar's pages, each address relative to the page carrying it.

    Main's address is the page's own path; a bar page under it is named from
    the same root, so the links work on the Mac and through the Tailscale
    /hub/ mount alike. `current` names the page open ("main", or a bar
    page's path segment), and a bar page that is switched off, or has neither
    file nor program on this Mac, is left out.
    """
    pages = [{"title": "Main", "href": prefix or "./", "current": current == "main"}]
    for page in pages_on():
        if bar_page_available(page):
            pages.append({"title": page["title"], "href": f"{prefix}{page['path']}/", "current": current == page["path"]})
    return pages


def parse_bar_document(text, schema, list_key):
    """One bar document as data, or None when it is not a document of the schema
    named holding a list under the key named.

    A document the server cannot read as one — not JSON, another schema, no
    such list — is no document of that kind, never a guess at one.
    """
    try:
        document = json.loads(text)
    except (ValueError, TypeError):
        return None
    if not isinstance(document, dict) or document.get("schema") != schema or not isinstance(document.get(list_key), list):
        return None
    return document


def parse_bar_snapshot(text):
    """One snapshot document as data, or None when it is not a bar-snapshot/1 snapshot."""
    return parse_bar_document(text, "bar-snapshot/1", "sections")


def bar_refresh_seconds(snapshot):
    """How often one snapshot's bar refreshes while someone looks, or 60 seconds when it names none."""
    value = snapshot.get("refreshSeconds") if isinstance(snapshot, dict) else None
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 60


def read_bar_snapshot(source):
    """One bar's snapshot file as (snapshot or None, needs a fresh one, refreshSeconds).

    The file needs a fresh one when it is missing, cannot be read as a
    snapshot, or is older than twice the snapshot's own refreshSeconds.
    """
    path = bar_snapshot_path(source)
    # A file holding bytes that are not text raises UnicodeDecodeError (a
    # ValueError) on read: it is unreadable like any other, never an error
    # shown to the person.
    try:
        with open(path) as handle:
            text = handle.read()
        modified = os.path.getmtime(path)
    except (OSError, ValueError):
        return None, True, 60
    snapshot = parse_bar_snapshot(text)
    if snapshot is None:
        return None, True, 60
    refresh = bar_refresh_seconds(snapshot)
    return snapshot, time.time() - modified > 2 * refresh, refresh


def touch_bar_wanted(source):
    """Touches one bar's wanted marker, so it reads its expensive detail while its page is open.

    A touch that cannot be written changes nothing the person sees, so it is
    left alone rather than failing the page over it.
    """
    try:
        os.makedirs(bars_folder(), exist_ok=True)
        path = bar_wanted_path(source)
        with open(path, "a"):
            pass
        os.utime(path, None)
    except OSError:
        pass


def run_bar_program(program, arguments, parse):
    """Runs one bar program once with the arguments named, handing back what
    `parse` makes of what it printed, or None.

    A program that is missing, cannot be run, times out, fails, prints
    nothing its parser accepts or prints bytes that are not text (a
    UnicodeDecodeError, a ValueError, while its output is decoded) hands
    back None: the caller falls back to the file, or to one plain line.
    """
    if not os.path.isfile(program):
        return None
    try:
        result = subprocess.run([program, *arguments], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return None
    if result.returncode != 0:
        return None
    return parse(result.stdout)


def run_bar_snapshot_program(source):
    """Runs one bar's snapshot program once, handing back the snapshot it printed or None."""
    return run_bar_program(bar_snapshot_program(source), [], parse_bar_snapshot)


def _refresh_bar_cache(source):
    """Runs one bar's snapshot program in the background and caches its answer.

    The main page's stale-or-missing snapshot refresh (bar_snapshot with
    `wanted` false): the program's answer lands in the same cache the
    waiting path fills, so the next build serves it inside its refresh
    window. A program that cannot answer caches nothing, and the attempt
    already recorded keeps another run from starting sooner.
    """
    fresh = run_bar_snapshot_program(source)
    if fresh is not None:
        with _BAR_PROGRAM_LOCK:
            _BAR_PROGRAM_CACHE[source] = {"at": time.monotonic(), "wall": time.time(), "snapshot": fresh, "refresh": bar_refresh_seconds(fresh)}


def _cached_bar_snapshot_newer_than_file(source):
    """The last program answer for one bar when it is newer than its snapshot file, or None.

    The cache entry's wall time against the file's modification time: an answer
    a program printed after the file was last written is the newer reading of
    the bar however long ago the refresh window ran out, so a build never
    flips back to the older file while a refresh of that answer is pending
    (fac-as77.24.14). A file written after the answer stands newer instead and
    is served as it stands, as before.
    """
    with _BAR_PROGRAM_LOCK:
        cached = _BAR_PROGRAM_CACHE.get(source)
    if cached is None:
        return None
    try:
        modified = os.path.getmtime(bar_snapshot_path(source))
    except OSError:
        modified = 0
    return cached["snapshot"] if cached.get("wall", 0) >= modified else None


def bar_snapshot(page, wanted=True):
    """One bar page's snapshot and its plain line: (snapshot or None, line or None).

    While the page is open the wanted marker is touched, unless the caller
    reads for the main page (`wanted` false): the main page needs only a
    bar's cheap facts, so it never asks the bar for its expensive detail. A fresh file is
    read as it stands and no process is started for it. A missing or stale
    file runs the snapshot program once — a fresh answer is served from
    that one run until the snapshot's own refreshSeconds pass, and a
    failing program is not asked again sooner — and a stale readable file
    is served when the program cannot answer. With neither, the one plain
    line is handed back instead of a snapshot. For the main page the one
    exception is timing: a stale or missing file serves what stands now
    (the last program answer while it is fresh or newer than the file, else
    the file) and one background run refreshes the cache for the next build,
    so a main-page build never waits on a bar program that takes seconds
    under load (fac-as77.24.14). A bar page itself still waits for its fresh
    answer, and falls back to that same newer cached answer — never the older
    file — when its program cannot answer in time.
    """
    source = page["source"]
    if wanted:
        touch_bar_wanted(source)
    snapshot, needs_fresh, refresh = read_bar_snapshot(source)
    if snapshot is not None and not needs_fresh:
        return snapshot, None
    if os.path.isfile(bar_snapshot_program(source)):
        with _BAR_PROGRAM_LOCK:
            now = time.monotonic()
            cached = _BAR_PROGRAM_CACHE.get(source)
            if cached is not None and now - cached["at"] < cached["refresh"]:
                return cached["snapshot"], None
            attempted = _BAR_PROGRAM_ATTEMPTS.get(source)
            if attempted is None or now - attempted >= refresh:
                _BAR_PROGRAM_ATTEMPTS[source] = now
                if not wanted:
                    threading.Thread(target=_refresh_bar_cache, args=(source,), daemon=True).start()
                else:
                    fresh = run_bar_snapshot_program(source)
                    if fresh is not None:
                        _BAR_PROGRAM_CACHE[source] = {"at": now, "wall": time.time(), "snapshot": fresh, "refresh": bar_refresh_seconds(fresh)}
                        return fresh, None
    newer = _cached_bar_snapshot_newer_than_file(source)
    if newer is not None:
        return newer, None
    if snapshot is not None:
        return snapshot, None
    return None, f"{page['title']} is not available right now."


def without_server_link_marks(value):
    """A snapshot with every serverLink mark taken out. A page opens an address inside this server only on
    a link the server itself marked, and a mark in an app's own snapshot is never the server's."""
    if isinstance(value, dict):
        return {key: without_server_link_marks(item) for key, item in value.items() if key != "serverLink"}
    if isinstance(value, list):
        return [without_server_link_marks(item) for item in value]
    return value


def parse_bar_config(text):
    """One settings document as data, or None when it is not a bar-config/1 document."""
    return parse_bar_document(text, "bar-config/1", "fields")


def run_bar_config_get(source):
    """Runs one bar's settings program's `get` once, handing back its settings document or None.

    A program that is missing, cannot be run, times out, fails, prints no
    settings document or prints bytes that are not text hands back None: the
    caller answers with one plain line instead.
    """
    return run_bar_program(bar_config_program(source), ["get"], parse_bar_config)


def bar_settings(page):
    """One bar page's settings and its plain line: (settings document or None, line or None)."""
    settings = run_bar_config_get(page["source"])
    if settings is None:
        return None, f"{page['title']} settings are not available right now."
    return settings, None


def save_bar_settings(page, payload):
    """Hands one save from the settings window to the bar's settings program.

    The payload names the new values, by field id. They go to the program's
    `set` as one bar-config/1 document on its standard input, and this server
    writes no settings file of its own: the program checks every value, and
    either saves them and prints its new settings document, handed back here
    as (200, its saved line, that document), or refuses them changing nothing
    and prints its one refusal sentence, handed back as (409, that sentence,
    None). A program that cannot be run or cannot be understood is (502, one
    plain line, None).
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("values"), dict):
        return 400, "the settings change must name the new values", None
    program = bar_config_program(page["source"])
    if not os.path.isfile(program):
        return 502, f"{page['title']} settings are not available right now.", None
    document = {"schema": "bar-config/1", "values": payload["values"]}
    try:
        result = subprocess.run([program, "set"], input=json.dumps(document), capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return 502, "The settings could not be saved right now.", None
    if result.returncode == 0:
        settings = parse_bar_config(result.stdout)
        if settings is None:
            return 502, "The settings could not be saved right now.", None
        return 200, "Settings saved.", settings
    refusal = None
    try:
        refusal_document = json.loads(result.stdout)
    except (ValueError, TypeError):
        refusal_document = None
    if isinstance(refusal_document, dict) and isinstance(refusal_document.get("error"), dict):
        text = refusal_document["error"].get("text")
        if isinstance(text, str) and text:
            refusal = text
    return 409, refusal or "The settings program refused the change.", None
