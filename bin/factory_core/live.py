"""How far landed work has travelled on this Mac, and the other Mac: `factory live`.

    factory live [--json] [<bead or epic id>]

With an id it answers in one sentence: on the project's landing branch, on main, first in
which release, and, for the Factory's own project, the only one installed on a Mac, whether
what this Mac has installed holds it and whether the other Mac does. Any other project's
answer stops at its branches and names a release only where a tag holds the landing.

A landing is found by the title its commit gives it, on the landing branch or main:
`Epic <id>: ...` for an Epic, `Bead <id>, ...` for a Bead landed by itself, the id matched
whole, so fac-as77.15 is not fac-as77.159. A shortened id bd accepts is searched for as the
full id bd gives back. Of several landings of one id the newest counts. A Bead is answered by
its own landing where there is one, whatever Epic stands above it, as most Beads landed
before Epics had branches; only a Bead with none travels with its Epic. Where no commit
names the id, the answer says that no landing was found, and adds that the Epic's branch
still stands where it does. It guesses nothing from a closed Bead or a branch left over, and
never says the work has not landed: six Epics landed in one commit that names none of them
(#270), and their branches still stand.

The installed version is what version.json records: a release, whose tag names the commit,
or any words ending in `at commit <sha>`, as a clone's record reads. Installed means that
commit holds the landing. A record whose commit the repo does not know answers unknown,
never no.

Where GM_PEER names a peer Mac, the Factory's answer also carries the other Mac: its own
version.json, read over ssh in batch mode with about five seconds allowed and with
StrictHostKeyChecking=yes passed outright, so an unknown host is refused whatever this
Mac's ssh config says of new hosts, and no prompt of any kind. The other Mac is asked while
origin is being read, once for each command however many Epics it lists, so a sleeping Mac
adds no wait of its own to the ten seconds origin may take; where it does not answer in
time, or its answer cannot be read as a version record, it counts as not answering. It is
asked each time, and only GM_PEER and that Mac's record are used, none of the GM link's
code. The last version read from it is kept with its time, naming the peer it was read
from, only for when it does not answer: one id's sentence then says the other Mac is
unknown, with that version and when it was read, or unknown alone where no version read
from it is known, and the words never claim that it never answered. A Mac with no peer is
never mentioned, and neither is a project other than the Factory: ssh is not called for
either.

With no id it goes through every project on this Mac's list and names what landed in the
last month and is not yet where it goes, oldest first, with how long each has waited: for the
Factory, work not yet installed here or not on the other Mac, its line saying which it waits
for; for any other project, work on develop that is not on main. A Mac that cannot be asked
is judged in the list by its last known version and said to be so. Whenever it did not
answer just now, or the version in hand names no commit this repo has, the list closes with
one line about it, also when nothing else waits: that it was judged by the version it had
at such a time, or that what it has cannot be judged and why. Where no version read from
it is known the line says the other Mac is unknown and claims no more than that. A Mac
that cannot be judged does not have every Epic named for it. A project
landing on any other branch, such as a fork's version branch, has nothing waiting: its main
follows another history, so every landing would seem to wait.

Both forms read origin first and, where it cannot be read, answer from what the repo already
holds and say so. --json holds the facts one by one, not only the sentence: for the Factory,
`peer_installed`, `peer_version`, `peer_read_at` and `peer_answered` beside this Mac's; for
the list it is one object holding the waiting work, the projects whose origin could not be
read and the other Mac's reading, so an empty list is told apart from an unread one. The list
is asked every morning, so git is asked once for each branch, tag or installed commit what it
holds, not once for each landing and tag.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import cached_property

from factory_core import settings
from factory_core.epics import bead_record, epic_branch_of, epic_of_bead
from factory_core.place import FACTORY_ROOT, verb_usage
from factory_core.projects import PARALLEL_LIMIT, has_beads_project, landing_branch, listed_repos, main_checkout, project_name, repo_groups
from factory_core.reads import git_at
from factory_core.release import normalize_version, read_version_record, version_key


# How long one fetch from origin may run. origin is read first so the answer is current,
# but a sleeping or unreachable origin must never hold the command: past this limit the
# repo's own refs answer instead, and the answer says so.
FETCH_TIMEOUT_SECONDS = 10


# How far back the bare list looks: what landed in the last month and is not yet where it
# goes. Work older than that is history, not waiting.
MONTH_SECONDS = 30 * 86_400


# The Factory's own project is the one installed on a Mac, so only its answer carries what
# this Mac has installed. A project is named by its folder, as everywhere else.
FACTORY_PROJECT = "factory"


# Shorter than the fetch's limit, so a sleeping other Mac, asked meanwhile, adds no wait.
PEER_TIMEOUT_SECONDS = 5


def origin_read_env(repo):
    """The environment origin is read under, so nothing may prompt: ssh reads /dev/tty
    rather than stdin, so it is asked in BatchMode, which refuses a passphrase or an
    unknown host without trusting that host for the person. BatchMode is added to the
    repo's own core.sshCommand where it has one, so the key or program the repo chose
    still serves. fetch_origin and bin/daily-promotion's direct question to origin
    run under it."""
    status, configured = git_at(repo, "config", "--get", "core.sshCommand")
    ssh = configured if status == 0 and configured else (os.environ.get("GIT_SSH_COMMAND") or "ssh")
    if "BatchMode" not in ssh:
        ssh += " -o BatchMode=yes"
    return dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_ASKPASS="false", GIT_SSH_COMMAND=ssh)


def fetch_origin(repo):
    """Fetches origin, branches and tags, for one repo, or False when origin cannot be read.

    The fetch runs under origin_read_env. The tags are not forced: git's own tag following
    takes new ones, and a tag moved on origin neither fails the fetch nor moves the
    person's tag.
    """
    try:
        done = subprocess.run(
            ["git", "-C", repo, "fetch", "--quiet", "origin"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=FETCH_TIMEOUT_SECONDS,
            env=origin_read_env(repo),
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return done.returncode == 0


def fetch_origins(repos):
    """Whether origin could be read for each repo, every fetch running at once."""
    if not repos:
        return {}
    with ThreadPoolExecutor(max_workers=min(len(repos), 8)) as pool:
        return dict(zip(repos, pool.map(fetch_origin, repos)))


def peer_cache_file():
    """The record of the last version read from the other Mac, kept for when it is asleep."""
    return os.path.join(FACTORY_ROOT, "live-peer.json")


def version_in(record):
    """The version a parsed version record holds, or "" where it holds none."""
    version = record.get("version") if isinstance(record, dict) else None
    return version.strip() if isinstance(version, str) else ""


def last_known_peer(peer):
    """The last version read from this peer and when, or None where none is known for it.

    The record names the peer it was read from, so a version read from one Mac is never
    said of another after GM_PEER is changed. A missing or unreadable record knows none.
    """
    try:
        with open(peer_cache_file(), encoding="utf-8") as handle:
            record = json.load(handle)
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or record.get("peer") != peer:
        return None
    version, read_at = version_in(record), record.get("read_at")
    if not version or not isinstance(read_at, str) or not read_at:
        return None
    return version, read_at


def remember_peer(peer, version, read_at):
    """Keeps the last version read from the other Mac and when, best effort.

    A record that cannot be written loses only the fallback for a sleeping Mac, so a
    failure here never fails the answer that was just read.
    """
    path = peer_cache_file()
    temporary = None
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".live-peer.", suffix=".tmp")
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump({"peer": peer, "version": version, "read_at": read_at}, handle)
            handle.write("\n")
        os.replace(temporary, path)
    except OSError:
        if temporary:
            try:
                os.unlink(temporary)
            except OSError:
                pass


def read_peer(peer):
    """The other Mac's version record over ssh: `answered`, `version` and `read_at`.

    Where it did not answer just now, `version` and `read_at` are the last ones read from
    it, or None where none is known: the caller decides what that last version may judge.
    """
    remote = 'cat "$HOME/.local/share/factory/version.json"'
    version = read_at = None
    answered = False
    try:
        done = subprocess.run(
            [
                "ssh",
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=yes",
                "-o", f"ConnectTimeout={PEER_TIMEOUT_SECONDS}",
                peer,
                remote,
            ],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=PEER_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.TimeoutExpired, ValueError):
        # ValueError covers an answer that is not text: decoding it fails before any record can be read.
        done = None
    if done is not None and done.returncode == 0:
        try:
            version = version_in(json.loads(done.stdout)) or None
        except ValueError:
            pass
        answered = version is not None
    if answered:
        read_at = iso_moment(int(time.time()))
        remember_peer(peer, version, read_at)
    else:
        known = last_known_peer(peer)
        if known:
            version, read_at = known
    return {"answered": answered, "version": version, "read_at": read_at}


def read_beside_peer(repos, read_here):
    """What read_here() gives, and the other Mac's reading, taken while it runs.

    The reading is None, and ssh is not called, where none of the repos is the Factory's
    or this Mac has no peer.
    """
    peer = ""
    if any(project_name(repo) == FACTORY_PROJECT for repo in repos):
        peer = settings.get_value("GM_PEER").strip()
    with ThreadPoolExecutor(max_workers=1) as pool:
        reading = pool.submit(read_peer, peer) if peer else None
        here = read_here()
        return here, reading.result() if reading else None


def ref_of_branch(repo, branch):
    """The ref a branch is read through: origin's where origin's stands, else the local branch.

    Origin is fetched first, so its ref is the freshest picture of the branch; a repo with
    no origin answers through its own branches instead.
    """
    for ref in (f"refs/remotes/origin/{branch}", f"refs/heads/{branch}"):
        status, _ = git_at(repo, "rev-parse", "--verify", "-q", ref)
        if status == 0:
            return ref
    return None


def commits_on(repo, ref):
    """A ref's commits as (sha, committer time, subject), newest first as git lists them."""
    if not ref:
        return []
    status, out = git_at(repo, "log", "--format=%H%x09%ct%x09%s", ref)
    if status != 0:
        return []
    commits = []
    for line in out.splitlines():
        parts = line.split("\t", 2)
        if len(parts) == 3 and parts[1].isdigit():
            commits.append((parts[0], int(parts[1]), parts[2]))
    return commits


def tag_commits(repo):
    """Every tag of the repo as its commit: tag name to the commit the tag names."""
    status, out = git_at(
        repo, "for-each-ref", "--format=%(refname:strip=2)%09%(objectname)%09%(*objectname)", "refs/tags/*"
    )
    if status != 0:
        return {}
    tags = {}
    for line in out.splitlines():
        parts = line.split("\t")
        # git_at strips the whole output, so a lightweight tag on the last line
        # arrives with its empty peeled field already gone: two fields is enough.
        if len(parts) >= 2 and parts[0]:
            tags[parts[0]] = (parts[2] if len(parts) > 2 else "") or parts[1]
    return tags


# The title a landing gives its commit. The colon or comma ends the id, so it matches whole.
LANDING_TITLE = re.compile(r"^(?:Epic (?P<epic>[^:\s]+): |Bead (?P<bead>[^,\s]+), )")


def newest_landings(histories):
    """The newest landing in these histories of each (kind, id), as (sha, committer time)."""
    landings = {}
    for sha, moment, subject in (commit for history in histories for commit in history):
        title = LANDING_TITLE.match(subject)
        if not title:
            continue
        key = (title.lastgroup, title[title.lastgroup])
        if key not in landings or moment > landings[key][1]:
            landings[key] = (sha, moment)
    return landings


class RepoView:
    """One repo read once, so every landing judged in it shares what git answered."""

    def __init__(self, repo):
        self.repo = repo
        self.project = project_name(repo)
        # Not the command bin/landing-branch, which also refuses a protected branch: this only reads.
        self.landing_branch = landing_branch(repo)
        landing_ref, main_ref = ref_of_branch(repo, self.landing_branch), ref_of_branch(repo, "main")
        histories = {ref: commits_on(repo, ref) for ref in (landing_ref, main_ref) if ref}
        self.landing_branch_commits = {sha for sha, _moment, _subject in histories.get(landing_ref, [])}
        self.main_commits = {sha for sha, _moment, _subject in histories.get(main_ref, [])}
        self.landings = newest_landings(histories.values())
        self.tags = tag_commits(repo)
        self._release_order = sorted(self.tags, key=lambda name: (version_key(name), name))
        self._held = {}
        self._record_commits = {}

    def held_by(self, commit):
        """The commits one commit holds, asked of git once for that commit."""
        if commit not in self._held:
            status, out = git_at(self.repo, "rev-list", commit)
            self._held[commit] = set(out.splitlines()) if status == 0 else set()
        return self._held[commit]

    def first_release(self, landing_sha):
        """The earliest tag in release order that holds the landing, or None."""
        return next((name for name in self._release_order if landing_sha in self.held_by(self.tags[name])), None)

    def holds_record(self, landing_sha, record):
        """Whether a Mac's version record holds a landing: True, False or "unknown"."""
        commit = self.record_commit(str(record or ""))
        return "unknown" if commit is None else landing_sha in self.held_by(commit)

    def record_commit(self, record):
        """The commit a version record names, resolved in this repo, or None, asked once per record."""
        if record not in self._record_commits:
            named = re.search(r" at commit ([0-9a-fA-F]{7,40})$", record.strip())
            if named:
                commit = named.group(1)
            elif record.strip():
                wanted = normalize_version(record)
                commit = next((sha for name, sha in self.tags.items() if normalize_version(name) == wanted), None)
            else:
                commit = None
            if commit is None:
                self._record_commits[record] = None
            else:
                status, resolved = git_at(self.repo, "rev-parse", "--verify", "-q", f"{commit}^{{commit}}")
                self._record_commits[record] = resolved if status == 0 and resolved else None
        return self._record_commits[record]

    @cached_property
    def installed_record(self):
        """version.json's record, or None where this Mac has none."""
        try:
            version, _source = read_version_record()
        except SystemExit:
            return None
        return str(version or "") or None


def answering(view, asked):
    """Which work answers for an asked id: (its full id, kind, that work's id, its Epic's branch).

    The kind is None where neither bd nor a landing says what the id names.
    """
    record = bead_record(view.repo, asked) if has_beads_project(view.repo) else None
    if record is None:
        kind = next((kind for kind in ("bead", "epic") if (kind, asked) in view.landings), None)
        return asked, kind, asked, None
    full_id = str(record.get("id") or asked)
    if record.get("issue_type") == "epic":
        return full_id, "epic", full_id, epic_branch_of(record)
    if ("bead", full_id) not in view.landings:
        epic = epic_of_bead(view.repo, full_id)
        if epic and epic.get("id"):
            return full_id, "epic", str(epic["id"]), epic_branch_of(epic)
    return full_id, "bead", full_id, None


def iso_moment(moment):
    """A committer time as an ISO moment naming UTC."""
    return datetime.fromtimestamp(moment, timezone.utc).isoformat().replace("+00:00", "Z")


def waited_text(seconds):
    """How long a landing has waited, in the largest whole unit it fills."""
    for size, unit in ((86_400, "day"), (3_600, "hour"), (60, "minute")):
        if seconds >= size:
            count = int(seconds // size)
            return f"{count} {unit}" + ("" if count == 1 else "s")
    return "under a minute"


def core_sentence(facts, *, for_list=False):
    """The one sentence of facts, before any word about where the answer rests."""
    asked, answered = facts["id"], facts["epic"] or facts["id"]
    stage, first = facts["stage"], facts["first_release"]
    if stage == "no-landing-found":
        core = f"no landing was found for {answered}"
        if facts["branch"]:
            core += f"; its Epic branch {facts['branch']} still stands"
    elif stage == "landing-branch":
        core = f"{answered} is on {facts['landing_branch']}, not yet on main"
        if first:
            core += f"; first in release {first}"
    else:
        core = f"{answered} is on main"
        if first:
            core += f", first in release {first}"
        elif facts["project"] == FACTORY_PROJECT:
            core += "; no release holds it"
    installed = facts["installed"]
    if installed == "unknown":
        core += "; whether this Mac has it installed is unknown"
    elif installed is not None:
        negation = "" if installed else "not "
        if stage == "main" and first:
            core += f"{'' if installed else ','} and is {negation}installed on this Mac"
        else:
            core += f"; it is {negation}installed on this Mac"
    peer_installed = facts["peer_installed"]
    # The list says once, in its closing line, that no version of the other Mac is known.
    unsaid = for_list and not facts["peer_answered"] and facts["peer_version"] is None
    if peer_installed is not None and not unsaid:
        if peer_installed is True:
            clause = "; it is on the other Mac"
        elif peer_installed is False:
            clause = "; it is not on the other Mac"
        else:
            clause = "; whether it is on the other Mac is unknown"
        if facts["peer_version"]:
            reading = f"version {facts['peer_version']}, read {facts['peer_read_at']}"
            if not facts["peer_answered"]:
                judged = "" if peer_installed == "unknown" else "judged by its "
                clause += f" ({judged}last known {reading})"
            elif peer_installed == "unknown":
                clause += f" ({reading})"
        core += clause
    if asked != answered:
        return f"{asked} travels with its Epic {answered}; {core}"
    return core[:1].upper() + core[1:] if stage == "no-landing-found" else core


def facts_of(view, asked_id, kind, work_id, epic_branch=None, *, origin_read, peer=None, for_list=False):
    """The facts of an id, answered by the work `answering` names, and the sentence that carries them.

    `peer` is `read_peer`'s answer, or None where no other Mac is asked. A last known version
    judges only in the bare list (`for_list`); for one id it is named and the state is unknown.
    """
    landing = view.landings.get((kind, work_id))
    sha, moment = landing or (None, None)
    on_main = sha in view.main_commits if landing else None
    installed = installed_version = branch = None
    peer_installed = peer_version = peer_read_at = peer_answered = None
    if not landing:
        stage = "no-landing-found"
        if epic_branch and ref_of_branch(view.repo, epic_branch):
            branch = epic_branch
    else:
        stage = "main" if on_main else "landing-branch"
        if view.project == FACTORY_PROJECT:
            installed_version = view.installed_record
            installed = view.holds_record(sha, installed_version)
            if peer is not None:
                peer_version, peer_read_at, peer_answered = peer["version"], peer["read_at"], peer["answered"]
                judged = "unknown" if peer_version is None else view.holds_record(sha, peer_version)
                peer_installed = judged if (peer_answered or for_list) else "unknown"
    facts = {
        "id": asked_id,
        "epic": work_id if kind == "epic" else None,
        "kind": kind,
        "project": view.project,
        "landing_branch": view.landing_branch,
        "stage": stage,
        "branch": branch,
        "landing_commit": sha,
        "landed_at": iso_moment(moment) if landing else None,
        "on_landing_branch": sha in view.landing_branch_commits if landing else None,
        "on_main": on_main,
        "first_release": view.first_release(sha) if landing else None,
        "installed": installed,
        "installed_version": installed_version,
        "peer_installed": peer_installed,
        "peer_version": peer_version,
        "peer_read_at": peer_read_at,
        "peer_answered": peer_answered,
        "origin_read": origin_read,
    }
    sentence = core_sentence(facts, for_list=for_list)
    if not origin_read:
        sentence += "; this rests on what this Mac already had, because origin could not be read"
    facts["sentence"] = sentence + "."
    return facts


def waiting_items(view, origin_read, now, peer=None):
    """What landed in this project in the last month and is not yet where it goes."""
    newest = {}
    for (kind, landed_id), (_sha, moment) in sorted(view.landings.items(), key=lambda item: item[1][1]):
        newest[landed_id] = (kind, moment)
    items = []
    for landed_id, (kind, moment) in newest.items():
        waited = now - moment
        if not 0 <= waited <= MONTH_SECONDS:
            continue
        facts = facts_of(view, landed_id, kind, landed_id, origin_read=origin_read, peer=peer, for_list=True)
        if view.project == FACTORY_PROJECT:
            waits = facts["installed"] is not True or facts["peer_installed"] is False
        else:
            waits = view.landing_branch == "develop" and not facts["on_main"]
        if waits:
            items.append({**facts, "waited": waited_text(waited), "waited_seconds": int(waited)})
    return items


def other_mac_list_line(reading, view):
    """The line the bare list closes with about the other Mac, or None where it needs none."""
    version, read_at, answered = reading["version"], reading["read_at"], reading["answered"]
    if version is None:
        return "The other Mac is unknown: no version read from it is known, so this list cannot say whether the Factory's work is on it."
    known = view.record_commit(version) is not None
    if answered:
        if known:
            return None
        return f"What the other Mac has cannot be judged: its version {version}, read at {read_at}, names no commit this repo has."
    if known:
        return f"The other Mac did not answer just now, so it was judged by its last known version {version}, read at {read_at}."
    return f"The other Mac did not answer just now, and its last known version {version}, read at {read_at}, names no commit this repo has, so what it has cannot be judged."


def live(argv):
    """`factory live`: see the top of this module."""
    as_json = False
    asked = []
    for arg in argv:
        if arg == "--json":
            as_json = True
        elif arg.startswith("-"):
            sys.exit(f"factory: live does not take '{arg}'\n{verb_usage('live')}")
        else:
            asked.append(arg)
    if len(asked) > 1:
        sys.exit(f"factory: live takes one bead or epic id, or none to list what waits\n{verb_usage('live')}")
    if asked and not asked[0].strip():
        sys.exit(f"factory: live needs a bead or epic id, or none to list what waits; an empty id has no answer\n{verb_usage('live')}")

    if asked:
        repo = main_checkout(os.getcwd())
        status, _git_dir = git_at(repo, "rev-parse", "--git-dir")
        if status != 0:
            sys.exit(f"factory: {repo} is not a project: no git repository holds it, so factory live has nothing to ask there\n{verb_usage('live')}")
        (origin_read, view), reading = read_beside_peer([repo], lambda: (fetch_origin(repo), RepoView(repo)))
        facts = facts_of(view, *answering(view, asked[0]), origin_read=origin_read, peer=reading)
        print(json.dumps(facts, indent=2) if as_json else facts["sentence"])
        return

    facts, _unreadable, views = waiting_list()
    items, stale, reading = facts["waiting"], facts["origin_unreadable"], facts["other_mac"]
    if as_json:
        print(json.dumps(facts, indent=2))
        return
    if not items:
        print("factory: nothing that landed in the last month is waiting to reach where it goes")
    for item in items:
        core = core_sentence(item, for_list=True).removeprefix(f"{item['id']} ")
        print(f"{item['id']} ({item['project']}): {core} — waited {item['waited']}.")
    if stale:
        print(f"These answers rest on what this Mac already had, because origin could not be read for: {', '.join(stale)}.")
    if reading:
        factory_view = next(view for view in views if view.project == FACTORY_PROJECT)
        closing = other_mac_list_line(reading, factory_view)
        if closing:
            print(closing)


def waiting_list(limits=None, readers=None):
    """What landed in the last month and is not yet where it goes, over every listed project.

    Returns (facts, unreadable, views): facts is the bare list's --json object — waiting items
    oldest first, the projects whose origin could not be read, and the other Mac's reading —
    unreadable names each project whose git repository itself could not be read, as
    {project, detail}, and views are the RepoViews the facts were read through. A project whose
    origin simply cannot be fetched still answers from what this Mac already holds and stands in
    origin_unreadable, never in unreadable: only a repository git cannot read at all is named
    there, since nothing of its landed work can be known. Readers handed in are the calling
    server's own grouped readers, taken instead of grouping the projects again. Each repo is
    read beside the others — the reads are git process waits, not work here — and the views
    keep the readers' order either way.
    """
    if readers is None:
        readers = [reader for reader, _members in repo_groups(listed_repos(), limits=limits)]
    readers = [reader for reader in readers if os.path.isdir(reader)]

    def read_views():
        if not readers:
            return []
        with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(readers))) as pool:
            return list(pool.map(RepoView, readers))

    (fetched, views), reading = read_beside_peer(
        readers, lambda: (fetch_origins(readers), read_views())
    )
    now = int(time.time())
    items = [item for view in views for item in waiting_items(view, fetched[view.repo], now, peer=reading)]
    items.sort(key=lambda fact: (fact["landed_at"], fact["id"]))
    stale = sorted({project_name(repo) for repo in readers if not fetched[repo]})
    unreadable = [
        {"project": project_name(repo), "detail": "git could not read its repository"}
        for repo in readers
        if git_at(repo, "rev-parse", "--git-dir", timeout=10)[0] != 0
    ]
    return {"waiting": items, "origin_unreadable": stale, "other_mac": reading}, unreadable, views
