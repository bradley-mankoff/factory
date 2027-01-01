"""The Factory's own record: which Managers run on this Mac, what every agent runs on, and what it cost.

One SQLite file, ~/.local/share/factory/record.db, holds four tables. Each fact has one
writer, and every screen and program reads it here instead of working it out from a pane's
label, its screen or a conversation file.

- `managers`: one row a Manager process. Its launcher (project-manager/start, project-manager/gm)
  writes the row just before it becomes pi, so the row stands from the first moment and names
  the pid pi runs under; project-manager/factory-manager.ts then keeps the state (idle, working or
  asking) from inside pi, and marks the row ended when the Manager is quit. A row that never
  ended and whose process is gone is a Manager that died: that is what bin/watchdog looks for.
  The person's own pi is started by no launcher and loads no Manager extension, so it never has
  a row, whatever label its pane still carries.
- `sessions`: one row a conversation, replaced in place, with the login, model and thinking
  level it runs on now. project-manager/record.ts writes it for a Manager, a helper agent a
  Manager sent, and every AI step of a Run.
- `calls`: one row a model call, never changed, with each token count apart. A count pi did
  not report is empty, never zero, so a missing number is not read as none.
- `guide_openings`: one row a playbook or design guide a conversation opened, with how it was
  opened and when first. A second opening changes nothing. A row whose guide is empty notes only
  that the conversation's openings are being noted, written when the conversation starts: a build
  whose builder has no such row ran before openings were noted or its notes could not be written,
  so what it opened is unknown and `factory guides` leaves it out.

A process is told from a later one with the same number by the moment it started, so a number
the system reused never counts as the Manager that had it before. The moment is worded by `ps`
in UTC and the C locale on both sides, so a Mac that changes its time zone still matches.

    record manager-started <label> <role> <epic> <branch> <folder> <pid>
    record manager-state <pid> <state> <session id> <session file>
    record manager-ended <pid>
    record session <one field for each of SESSION_COLUMNS>
    record call <one field for each of CALL_COLUMNS>
    record answer <session fields> <call fields>
    record guide <session id> <guide> <via> <at>

The first three take the herdr pane from HERDR_PANE_ID. Reading is `factory managers`
(factory_core/managers.py), `factory sessions`, `factory costs` and `factory guides`, below.
Reading opens the file read-only and makes nothing, so a Mac with no record answers an empty list.
"""
import datetime
import json
import os
import sqlite3
import subprocess
import sys

from factory_core.place import FACTORY_ROOT, verb_usage

STORE = os.path.join(FACTORY_ROOT, "record.db")
USAGE = "usage: record manager-started|manager-state|manager-ended|session|call|answer|guide <fields>"

MANAGER_COLUMNS = (
    "pid", "pid_started", "label", "role", "epic", "branch", "folder", "herdr_pane", "started_at",
    "state", "state_at", "session_id", "session_file", "ended_at",
)
SESSION_COLUMNS = (
    "session_id", "kind", "pane", "project", "role", "epic", "bead", "run", "workflow", "node",
    "login", "model", "thinking_level", "pid", "pid_started", "started_at", "changed_at",
    "last_answer_at", "ended_at",
)
CALL_COLUMNS = (
    "session_id", "kind", "at", "entry_id", "login", "model", "thinking_level", "input", "output",
    "cache_read", "cache_write", "cache_write_1h", "reasoning", "total", "cost_usd",
)
COUNTS = ("input", "output", "cache_read", "cache_write", "cache_write_1h", "reasoning", "total")
GUIDE_COLUMNS = ("session_id", "guide", "via", "at")


def _table(name, columns, key, extra=""):
    kinds = {"pid": "INTEGER", "cost_usd": "REAL", **{count: "INTEGER" for count in COUNTS}}
    held = ", ".join(f"{column} {kinds.get(column, 'TEXT NOT NULL')}" for column in columns)
    return f"CREATE TABLE IF NOT EXISTS {name} ({held}, {key});{extra}"


SCHEMA = "\n".join([
    _table("managers", MANAGER_COLUMNS, "PRIMARY KEY (pid, pid_started)"),
    _table("sessions", SESSION_COLUMNS, "PRIMARY KEY (session_id)", " CREATE INDEX IF NOT EXISTS sessions_run ON sessions (run);"),
    _table("calls", CALL_COLUMNS, "PRIMARY KEY (session_id, entry_id)", " CREATE INDEX IF NOT EXISTS calls_at ON calls (at);"),
    _table("guide_openings", GUIDE_COLUMNS, "PRIMARY KEY (session_id, guide)"),
])


def now():
    """This moment in UTC, as every time in the record is written."""
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _since(days):
    """The moment `days` before now, in the record's wording. A span wider than the calendar
    reaches back past the calendar's start and so reaches every row: the empty moment compares
    before all of them."""
    try:
        moment = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=days)
    except OverflowError:
        return ""
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def started_moments(pids):
    """When each of these processes started, by its number; a process that is gone has no entry."""
    wanted = sorted({int(pid) for pid in pids if pid})
    if not wanted:
        return {}
    listed = subprocess.run(
        ["ps", "-o", "pid=,lstart=", "-p", ",".join(map(str, wanted))],
        capture_output=True, text=True, env={**os.environ, "TZ": "UTC", "LC_ALL": "C"},
    )
    moments = {}
    for line in listed.stdout.splitlines():
        pid, _space, moment = line.strip().partition(" ")
        if pid.isdigit():
            moments[int(pid)] = " ".join(moment.split())
    return moments


def _write_many(writes):
    """Writes made together, in one transaction committed once at the end, making the store
    on the first. A write that fails rolls every write of this start back, so none of them
    stands without the others. Several panes write at once, so a writer waits up to five
    seconds for another's short write rather than dropping what it came to record. The store
    keeps SQLite's plain journal: one with a write-ahead log cannot be opened read-only by
    the older SQLite in macOS's own python3, which a program started at login may run on."""
    os.makedirs(os.path.dirname(STORE), exist_ok=True)
    store = sqlite3.connect(STORE, timeout=5)
    try:
        store.executescript(SCHEMA)
        with store:
            for statement, values in writes:
                store.execute(statement, values)
    finally:
        store.close()


def _write(statement, values):
    """One write on its own, through the one place that writes."""
    _write_many([(statement, values)])


def read(statement, values=()):
    """The rows one read answers with, as dicts: none where this Mac has no record yet."""
    if not os.path.exists(STORE):
        return []
    store = sqlite3.connect(f"file:{STORE}?mode=ro", uri=True, timeout=5)
    store.row_factory = sqlite3.Row
    try:
        return [dict(row) for row in store.execute(statement, values)]
    except sqlite3.OperationalError as error:
        if "no such table" in str(error):
            return []
        raise
    finally:
        store.close()


def _fields(given, columns, verb):
    if len(given) != len(columns):
        sys.exit(f"record: {verb} takes {len(columns)} fields: {', '.join(columns)}\n{USAGE}")
    return given


def manager_started(fields):
    label, role, epic, branch, folder, pid = _fields(fields, ("label", "role", "epic", "branch", "folder", "pid"), "manager-started")
    moment = now()
    row = {
        "pid": int(pid), "pid_started": started_moments([pid]).get(int(pid), ""), "label": label, "role": role,
        "epic": epic, "branch": branch, "folder": os.path.realpath(folder), "herdr_pane": os.environ.get("HERDR_PANE_ID", ""),
        "started_at": moment, "state": "starting", "state_at": moment, "session_id": "", "session_file": "", "ended_at": "",
    }
    # A Manager that restarted itself keeps its process, so its row is started afresh in place.
    # The fresher row names no conversation yet, so its session columns are left out of the
    # update and the row keeps the conversation it had, until the Manager reports its own
    # with manager-state: if pi then ends before it can, that conversation still stands in
    # the record for last_known.
    updated = ", ".join(
        f"{column} = excluded.{column}"
        for column in MANAGER_COLUMNS
        if column not in ("pid", "pid_started", "session_id", "session_file")
    )
    _write(
        f"INSERT INTO managers ({', '.join(MANAGER_COLUMNS)}) VALUES ({', '.join('?' * len(MANAGER_COLUMNS))}) "
        f"ON CONFLICT(pid, pid_started) DO UPDATE SET {updated}",
        [row[column] for column in MANAGER_COLUMNS],
    )


def manager_state(fields):
    """A Manager's state. After its goodbye none counts: one quit in the middle of a turn writes the end
    of that turn at the same moment, and a goodbye undone reads as a Manager that died."""
    pid, state, session_id, session_file = _fields(fields, ("pid", "state", "session id", "session file"), "manager-state")
    _write(
        "UPDATE managers SET state = ?, state_at = ?, session_id = ?, session_file = ? WHERE pid = ? AND pid_started = ? AND ended_at = ''",
        [state, now(), session_id, session_file, int(pid), started_moments([pid]).get(int(pid), "")],
    )


def manager_aside(pid, pid_started, label, role):
    """Sets one Manager row aside under another label and role, by the process it names
    (number and start together): install's switch to the new Epic agent name (fac-as77.189.9)
    puts the retired agent's rows under a label and role no program looks for, so every row
    still answering to the new name is the renamed agent's own."""
    _write(
        "UPDATE managers SET label = ?, role = ? WHERE pid = ? AND pid_started = ?",
        [label, role, int(pid), pid_started],
    )


def manager_ended_at(pid, pid_started):
    """Marks one Manager row ended, by the process it names, where it has not ended yet:
    the row's own start moment names the process, so this still matches after the process
    has been ended (`manager_ended` asks `ps` afresh for it)."""
    _write(
        "UPDATE managers SET state = 'ended', state_at = ?, ended_at = ? WHERE pid = ? AND pid_started = ? AND ended_at = ''",
        [now(), now(), int(pid), pid_started],
    )


def manager_ended(fields):
    (pid,) = _fields(fields, ("pid",), "manager-ended")
    _write(
        "UPDATE managers SET state = 'ended', state_at = ?, ended_at = ? WHERE pid = ? AND pid_started = ?",
        [now(), now(), int(pid), started_moments([pid]).get(int(pid), "")],
    )


def _session_write(fields):
    """The statement and values for one conversation's row, replaced in place, worked out
    before anything is written. When it first started stays as first written, and a write
    that names no answer leaves the time of the last one standing."""
    row = dict(zip(SESSION_COLUMNS, _fields(fields, SESSION_COLUMNS, "session")))
    row["pid"] = int(row["pid"] or 0)
    replaced = [column for column in SESSION_COLUMNS if column not in ("session_id", "started_at", "last_answer_at")]
    return (
        f"INSERT INTO sessions ({', '.join(SESSION_COLUMNS)}) VALUES ({', '.join('?' * len(SESSION_COLUMNS))}) "
        f"ON CONFLICT(session_id) DO UPDATE SET {', '.join(f'{column} = excluded.{column}' for column in replaced)}, "
        "last_answer_at = CASE WHEN excluded.last_answer_at <> '' THEN excluded.last_answer_at ELSE sessions.last_answer_at END",
        [row[column] for column in SESSION_COLUMNS],
    )


def session(fields):
    _write(*_session_write(fields))


def _call_write(fields):
    """The statement and values for one model call's row, worked out before anything is
    written. A recorder that scans a conversation twice writes it once."""
    row = dict(zip(CALL_COLUMNS, _fields(fields, CALL_COLUMNS, "call")))
    for column in (*COUNTS, "cost_usd"):
        row[column] = (float if column == "cost_usd" else int)(row[column]) if row[column] else None
    return (
        f"INSERT OR IGNORE INTO calls ({', '.join(CALL_COLUMNS)}) VALUES ({', '.join('?' * len(CALL_COLUMNS))})",
        [row[column] for column in CALL_COLUMNS],
    )


def call(fields):
    _write(*_call_write(fields))


def answer(fields):
    """One model answer's two rows together: its session row, replaced in place, and its
    call row, from one start. Both statements are worked out before the store is opened
    and run in one transaction, committed once at the end, so the two land together or
    not at all: a session row that cannot be written leaves no call row either. A call
    that carries no session row of its own (a compaction's summary, a branch summary, a
    prompt-cache refresh) keeps `call` alone, and a session row written on its own
    keeps `session`. The fields are SESSION_COLUMNS, then CALL_COLUMNS."""
    _fields(fields, (*SESSION_COLUMNS, *CALL_COLUMNS), "answer")
    session_write = _session_write(fields[:len(SESSION_COLUMNS)])
    call_write = _call_write(fields[len(SESSION_COLUMNS):])
    _write_many([session_write, call_write])


def with_running(rows):
    """Each row with whether the process that wrote it still runs."""
    alive = started_moments([row["pid"] for row in rows if not row["ended_at"]])
    for row in rows:
        row["running"] = not row["ended_at"] and bool(row["pid_started"]) and alive.get(row["pid"]) == row["pid_started"]
    return rows


def sessions(argv):
    """`factory sessions [--all] [--run <run id>]... [--json]`: what each running agent is on.

    `--all` adds the ended ones, and `--run` gives every AI step of that Run, running and ended.
    """
    everything, runs, as_json, rest = False, [], False, list(argv)
    while rest:
        flag = rest.pop(0)
        if flag == "--all":
            everything = True
        elif flag == "--json":
            as_json = True
        elif flag == "--run" and rest:
            runs.append(rest.pop(0))
        else:
            sys.exit(f"factory: sessions does not take '{flag}'\n{verb_usage('sessions')}")
    if runs:
        where, values = f"WHERE run IN ({', '.join('?' * len(runs))})", runs
    else:
        where, values = "" if everything else "WHERE ended_at = ''", []
    rows = with_running(read(f"SELECT * FROM sessions {where} ORDER BY started_at, session_id", values))
    rows = [row for row in rows if runs or everything or row["running"]]
    if as_json:
        print(json.dumps(rows, indent=2))
        return
    for row in rows:
        who = row["pane"] or (f"Run {row['run'][:8]} {row['node']}" if row["run"] else row["kind"])
        on = f"{row['login']}/{row['model']} {row['thinking_level']}".strip(" /") or "nothing yet"
        print(f"{row['last_answer_at'] or row['started_at']}  {who}  {row['kind']}  {on}{'' if row['running'] else '  ended'}")


def _price_list():
    """What each model costs a million tokens at its maker's list price, from the pi model catalogs
    on this Mac: {model: {input, output, cacheRead, cacheWrite}}."""
    prices = {}
    for folder in ("pm-agent", "pi-agent"):
        try:
            with open(os.path.join(FACTORY_ROOT, folder, "models-store.json"), encoding="utf8") as handle:
                catalog = json.load(handle)
        except (OSError, ValueError):
            continue
        stack = [catalog]
        while stack:
            part = stack.pop()
            if isinstance(part, list):
                stack.extend(part)
            elif isinstance(part, dict):
                cost = part.get("cost")
                if isinstance(cost, dict) and isinstance(part.get("id"), str) and any(cost.get(kind) for kind in ("input", "output")):
                    prices.setdefault(part["id"], cost)
                stack.extend(part.values())
    return prices


def _dollars(row, prices):
    """What one call cost at list price, or None when nothing says.

    A subscription reports a cost of zero, so the reported cost stands only when it is above
    zero. A cache write that lasts an hour costs twice the input price.
    """
    if row["cost_usd"]:
        return row["cost_usd"]
    price = prices.get(row["model"])
    if price is None or row["input"] is None or row["output"] is None:
        return None
    hour = row["cache_write_1h"] or 0
    return (
        row["input"] * (price.get("input") or 0)
        + row["output"] * (price.get("output") or 0)
        + (row["cache_read"] or 0) * (price.get("cacheRead") or 0)
        + max(0, (row["cache_write"] or 0) - hour) * (price.get("cacheWrite") or 0)
        + hour * 2 * (price.get("input") or 0)
    ) / 1_000_000


def costs(argv):
    """`factory costs [--days <n>] [--by epic|role|project|login|model]... [--json]`.

    What the model calls of the last days (seven unless named) came to, by login and Epic
    unless told otherwise. By project names the project a session's folder belongs to
    (`managers.project_of_folder`), so a main checkout, an Epic's worktree and a Run's
    worktree count together, also for rows whose folders are gone. The dollars are the
    makers' API list prices, which a subscription does not charge; a call nothing
    prices is counted apart, never as nothing.
    """
    days, by, as_json, rest = 7.0, [], False, list(argv)
    allowed = {"epic": "sessions.epic", "role": "sessions.role", "project": "sessions.project", "login": "calls.login", "model": "calls.model"}
    while rest:
        flag = rest.pop(0)
        if flag == "--json":
            as_json = True
        elif flag == "--days" and rest and rest[0].replace(".", "", 1).isdigit():
            days = float(rest.pop(0))
        elif flag == "--by" and rest and rest[0] in allowed:
            by.append(rest.pop(0))
        else:
            sys.exit(f"factory: costs does not take '{flag}'\n{verb_usage('costs')}")
    by = by or ["login", "epic"]
    data = costs_data(days, by)
    if as_json:
        print(json.dumps(data, indent=2))
        return
    print(f"API list prices, last {data['days']:g} days. A subscription does not charge these.")
    for each in data["rows"]:
        unpriced = f", {each['without_price']} calls with no known price" if each["without_price"] else ""
        print(
            f"${each['dollars']:.2f}  {'  '.join(str(each[part]) for part in data['by'])}  {each['calls']} calls, "
            f"{each['input']:,} in, {each['output']:,} out, {each['cache_read']:,} read from cache, {each['cache_write']:,} written to it{unpriced}"
        )


def costs_data(days, by):
    """What the model calls of the last `days` came to, grouped by the parts named in `by`, as data.

    The one reading behind `factory costs` above and the assistant door's costs tool, so the two
    cannot answer differently for the same days: `{days, by, rows}`, each row carrying its grouping
    values and its calls, dollars, unpriced count and token counts. `days` and `by` stand as given:
    the caller names the grouping, as `--by` does for the verb.
    """
    since = _since(days)
    rows = read(
        "SELECT calls.*, sessions.epic, sessions.role, sessions.project FROM calls LEFT JOIN sessions USING (session_id) WHERE calls.at >= ?", (since,)
    )
    # Imported here, not at the top: managers imports this module for the record it answers from.
    from factory_core.managers import project_of_folder

    prices, totals, projects = _price_list(), {}, {}
    for row in rows:
        parts = []
        for part in by:
            if part != "project":
                parts.append(row[part] or "")
                continue
            folder = row[part] or ""
            if folder not in projects:
                projects[folder] = project_of_folder(folder) if folder else ""
            parts.append(projects[folder])
        key = tuple(part or "none" for part in parts)
        total = totals.setdefault(key, {"calls": 0, "dollars": 0.0, "without_price": 0, **{count: 0 for count in COUNTS}})
        total["calls"] += 1
        for count in COUNTS:
            total[count] += row[count] or 0
        dollars = _dollars(row, prices)
        if dollars is None:
            total["without_price"] += 1
        else:
            total["dollars"] += dollars
    listed = [{**dict(zip(by, key)), **total} for key, total in sorted(totals.items(), key=lambda each: -each[1]["dollars"])]
    return {"days": days, "by": list(by), "rows": listed}


def guide(fields):
    """One guide opening's row, or the note that a conversation's openings are being noted when the
    guide is empty. A second opening of the same guide in the same conversation changes nothing:
    the first opening, how it was made and when, stands."""
    row = dict(zip(GUIDE_COLUMNS, _fields(fields, GUIDE_COLUMNS, "guide")))
    _write(
        f"INSERT OR IGNORE INTO guide_openings ({', '.join(GUIDE_COLUMNS)}) VALUES ({', '.join('?' * len(GUIDE_COLUMNS))})",
        [row[column] for column in GUIDE_COLUMNS],
    )


BUILDER_NODES = ("work", "rounds.work", "mend")


def guides(argv):
    """`factory guides [--days <n>] [--json]`: each recent build with what its builder opened.

    A build is one Run of Workflow `factory-build`, and its builder is the Run's `work` and `mend`
    conversations: a helper a step started is not the builder, and neither is the spec review. A
    build of several passes is one line, with everything its builder opened in any of them.
    A build whose builder conversations were not all noted from their start is left out, because
    nobody knows what it opened: that covers a builder that ran before openings were noted and
    one whose notes could not be written. A build whose builder opened nothing is listed as such.
    The days choose the builds, by any of their builder conversations' starts; every builder
    conversation of a chosen build then counts, whenever it started, so a build whose passes
    fall on either side of the limit is listed whole or not at all.
    """
    days, as_json, rest = 7.0, False, list(argv)
    while rest:
        flag = rest.pop(0)
        if flag == "--json":
            as_json = True
        elif flag == "--days" and rest and rest[0].replace(".", "", 1).isdigit():
            days = float(rest.pop(0))
        else:
            sys.exit(f"factory: guides does not take '{flag}'\n{verb_usage('guides')}")
    since = _since(days)
    builders = read(
        "SELECT session_id, bead, run, started_at FROM sessions WHERE kind = 'run-step' AND workflow = 'factory-build' "
        f"AND node IN ({', '.join('?' * len(BUILDER_NODES))}) ORDER BY started_at, session_id",
        BUILDER_NODES,
    )
    recent = {row["run"] for row in builders if row["started_at"] >= since}
    builders = [row for row in builders if row["run"] in recent]
    noted = {row["session_id"] for row in read("SELECT session_id FROM guide_openings WHERE guide = ''")}
    opened = read("SELECT session_id, guide, via, at FROM guide_openings WHERE guide <> '' ORDER BY at, guide, session_id")
    by_run = {}
    for row in builders:
        by_run.setdefault(row["run"], []).append(row)
    builds = []
    for run, rows in by_run.items():
        if not run or any(row["session_id"] not in noted for row in rows):
            continue
        sessions = {row["session_id"] for row in rows}
        seen, guides_opened = set(), []
        for row in opened:
            if row["session_id"] in sessions and row["guide"] not in seen:
                seen.add(row["guide"])
                guides_opened.append({"guide": row["guide"], "via": row["via"], "at": row["at"]})
        builds.append({
            "run": run,
            "bead": next((row["bead"] for row in rows if row["bead"]), ""),
            "guides": guides_opened,
            "latest": max(row["started_at"] for row in rows),
        })
    builds.sort(key=lambda build: (build["latest"], build["run"]), reverse=True)
    if as_json:
        print(json.dumps({"days": days, "builds": [{key: build[key] for key in ("run", "bead", "guides")} for build in builds]}, indent=2))
        return
    for build in builds:
        named = ", ".join(each["guide"] for each in build["guides"]) or "opened none"
        print(f"{'  '.join(part for part in (build['bead'], build['run']) if part)}  {named}")


WRITERS = {
    "manager-started": manager_started, "manager-state": manager_state, "manager-ended": manager_ended,
    "session": session, "call": call, "answer": answer, "guide": guide,
}


def main(argv):
    if not argv or argv[0] not in WRITERS:
        sys.exit(USAGE)
    WRITERS[argv[0]](argv[1:])
