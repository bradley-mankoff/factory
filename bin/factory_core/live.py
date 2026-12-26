"""How far landed work has travelled on this Mac: `factory live`.

    factory live [--json] [<bead or epic id>]

With an id it answers in one sentence: on the project's landing branch, on main, first in
which release, and, for the Factory's own project, the only one installed on a Mac, whether
what this Mac has installed holds it. Any other project's answer stops at its branches and
names a release only where a tag holds the landing.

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

With no id it goes through every project on this Mac's list and names what landed in the
last month and is not yet where it goes, oldest first, with how long each has waited: for the
Factory, work not yet installed here; for any other project, work on develop that is not on
main. A project landing on any other branch, such as a fork's version branch, has nothing
waiting: its main follows another history, so every landing would seem to wait.

Both forms read origin first and, where it cannot be read, answer from what the repo already
holds and say so. --json holds the facts one by one, not only the sentence; for the list it
is one object holding the waiting work and the projects whose origin could not be read, so an
empty list is told apart from an unread one. The list is asked every morning, so git is asked
once for each branch, tag or installed commit what it holds, not once for each landing and tag.
"""
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import cached_property
from importlib.machinery import SourceFileLoader

from factory_core.epics import bead_record, epic_branch_of, epic_of_bead
from factory_core.place import BIN, USAGE
from factory_core.projects import has_beads_project, listed_repos, main_checkout, project_name, repo_groups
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


def fetch_origin(repo):
    """Fetches origin, branches and tags, for one repo, or False when origin cannot be read.

    Nothing may prompt: ssh reads /dev/tty rather than stdin, so it is asked in BatchMode,
    which refuses a passphrase or an unknown host without trusting that host for the person.
    BatchMode is added to the repo's own core.sshCommand where it has one, so the key or
    program the repo chose still serves. The tags are not forced: git's own tag following
    takes new ones, and a tag moved on origin neither fails the fetch nor moves the
    person's tag.
    """
    status, configured = git_at(repo, "config", "--get", "core.sshCommand")
    ssh = configured if status == 0 and configured else (os.environ.get("GIT_SSH_COMMAND") or "ssh")
    if "BatchMode" not in ssh:
        ssh += " -o BatchMode=yes"
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_ASKPASS="false", GIT_SSH_COMMAND=ssh)
    try:
        done = subprocess.run(
            ["git", "-C", repo, "fetch", "--quiet", "origin"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=FETCH_TIMEOUT_SECONDS,
            env=env,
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


def landing_branch_of(repo):
    """The project's landing branch, as bin/landing-branch chooses it.

    Its function is called rather than its command: the command also refuses a protected
    branch, since no landing may move one, and `factory live` only reads.
    """
    loader = SourceFileLoader("factory_landing_branch", os.path.join(BIN, "landing-branch"))
    reader = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(reader)
    return reader.landing_branch(repo)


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
        self.landing_branch = landing_branch_of(repo)
        landing_ref, main_ref = ref_of_branch(repo, self.landing_branch), ref_of_branch(repo, "main")
        histories = {ref: commits_on(repo, ref) for ref in (landing_ref, main_ref) if ref}
        self.landing_branch_commits = {sha for sha, _moment, _subject in histories.get(landing_ref, [])}
        self.main_commits = {sha for sha, _moment, _subject in histories.get(main_ref, [])}
        self.landings = newest_landings(histories.values())
        self.tags = tag_commits(repo)
        self._release_order = sorted(self.tags, key=lambda name: (version_key(name), name))
        self._held = {}

    def held_by(self, commit):
        """The commits one commit holds, asked of git once for that commit."""
        if commit not in self._held:
            status, out = git_at(self.repo, "rev-list", commit)
            self._held[commit] = set(out.splitlines()) if status == 0 else set()
        return self._held[commit]

    def first_release(self, landing_sha):
        """The earliest tag in release order that holds the landing, or None."""
        return next((name for name in self._release_order if landing_sha in self.held_by(self.tags[name])), None)

    def installed(self, landing_sha):
        """Whether what is installed holds a landing (True, False or "unknown"), and the record."""
        commit, record = self._installed_commit
        return ("unknown" if commit is None else landing_sha in self.held_by(commit)), record

    @cached_property
    def _installed_commit(self):
        """The commit version.json's record names, or None where this repo knows none, and the record."""
        try:
            version, _source = read_version_record()
        except SystemExit:
            return None, None
        record = str(version or "")
        if not record:
            return None, None
        named = re.search(r" at commit ([0-9a-fA-F]{7,40})$", record.strip())
        if named:
            commit = named.group(1)
        else:
            wanted = normalize_version(record)
            commit = next((sha for name, sha in self.tags.items() if normalize_version(name) == wanted), None)
        if commit is None:
            return None, record
        status, resolved = git_at(self.repo, "rev-parse", "--verify", "-q", f"{commit}^{{commit}}")
        return (resolved if status == 0 and resolved else None), record


def answering(view, asked):
    """Which work answers for an asked id: (its full id, kind, that work's id, its Epic's branch).

    The kind is None where neither bd nor a landing says what the id names.
    """
    record = bead_record(view.repo, asked) if has_beads_project(view.repo) else None
    if record is None:
        kind = next((kind for kind in ("bead", "epic") if (kind, asked) in view.landings), None)
        return asked, kind, asked, None
    bead_id = str(record.get("id") or asked)
    if record.get("issue_type") == "epic":
        return bead_id, "epic", bead_id, epic_branch_of(record)
    if ("bead", bead_id) not in view.landings:
        epic = epic_of_bead(view.repo, bead_id)
        if epic and epic.get("id"):
            return bead_id, "epic", str(epic["id"]), epic_branch_of(epic)
    return bead_id, "bead", bead_id, None


def iso_moment(moment):
    """A committer time as an ISO moment naming UTC."""
    return datetime.fromtimestamp(moment, timezone.utc).isoformat().replace("+00:00", "Z")


def waited_text(seconds):
    """How long a landing has waited, in the largest whole unit it fills."""
    if seconds < 60:
        return "under a minute"
    if seconds < 3_600:
        minutes = int(seconds // 60)
        return f"{minutes} minute" + ("" if minutes == 1 else "s")
    if seconds < 86_400:
        hours = int(seconds // 3_600)
        return f"{hours} hour" + ("" if hours == 1 else "s")
    days = int(seconds // 86_400)
    return f"{days} day" + ("" if days == 1 else "s")


def core_sentence(facts):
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
    if asked != answered:
        return f"{asked} travels with its Epic {answered}; {core}"
    return core[:1].upper() + core[1:] if stage == "no-landing-found" else core


def facts_of(view, bead_id, kind, work_id, epic_branch=None, *, origin_read):
    """The facts of an id, answered by the work `answering` names, and the sentence that carries them."""
    landing = view.landings.get((kind, work_id))
    sha, moment = landing or (None, None)
    on_main = sha in view.main_commits if landing else None
    installed = installed_version = branch = None
    if not landing:
        stage = "no-landing-found"
        if epic_branch and ref_of_branch(view.repo, epic_branch):
            branch = epic_branch
    else:
        stage = "main" if on_main else "landing-branch"
        if view.project == FACTORY_PROJECT:
            installed, installed_version = view.installed(sha)
    facts = {
        "id": bead_id,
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
        "origin_read": origin_read,
    }
    sentence = core_sentence(facts)
    if not origin_read:
        sentence += "; this rests on what this Mac already had, because origin could not be read"
    facts["sentence"] = sentence + "."
    return facts


def waiting_items(view, origin_read, now):
    """What landed in this project in the last month and is not yet where it goes."""
    newest = {}
    for (kind, bead_id), (_sha, moment) in sorted(view.landings.items(), key=lambda item: item[1][1]):
        newest[bead_id] = (kind, moment)
    items = []
    for bead_id, (kind, moment) in newest.items():
        waited = now - moment
        if not 0 <= waited <= MONTH_SECONDS:
            continue
        facts = facts_of(view, bead_id, kind, bead_id, origin_read=origin_read)
        if view.project == FACTORY_PROJECT:
            waits = facts["installed"] is not True
        else:
            waits = view.landing_branch == "develop" and not facts["on_main"]
        if waits:
            items.append({**facts, "waited": waited_text(waited), "waited_seconds": int(waited)})
    return items


def live(argv):
    """`factory live`: see the top of this module."""
    as_json = False
    asked = []
    for arg in argv:
        if arg == "--json":
            as_json = True
        elif arg.startswith("-"):
            sys.exit(f"factory: live does not take '{arg}'\n{USAGE}")
        else:
            asked.append(arg)
    if len(asked) > 1:
        sys.exit(f"factory: live takes one bead or epic id, or none to list what waits\n{USAGE}")
    if asked and not asked[0].strip():
        sys.exit(f"factory: live needs a bead or epic id, or none to list what waits; an empty id has no answer\n{USAGE}")

    if asked:
        repo = main_checkout(os.getcwd())
        status, _git_dir = git_at(repo, "rev-parse", "--git-dir")
        if status != 0:
            sys.exit(f"factory: {repo} is not a project: no git repository holds it, so factory live has nothing to ask there\n{USAGE}")
        origin_read = fetch_origin(repo)
        view = RepoView(repo)
        facts = facts_of(view, *answering(view, asked[0]), origin_read=origin_read)
        print(json.dumps(facts, indent=2) if as_json else facts["sentence"])
        return

    readers = [reader for reader, _members in repo_groups(listed_repos()) if os.path.isdir(reader)]
    fetched = fetch_origins(readers)
    now = int(time.time())
    items = []
    for repo in readers:
        items.extend(waiting_items(RepoView(repo), fetched[repo], now))
    items.sort(key=lambda fact: (fact["landed_at"], fact["id"]))
    stale = sorted({project_name(repo) for repo in readers if not fetched[repo]})
    if as_json:
        print(json.dumps({"waiting": items, "origin_unreadable": stale}, indent=2))
        return
    if not items:
        print("factory: nothing that landed in the last month is waiting to reach where it goes")
    for item in items:
        core = core_sentence(item).removeprefix(f"{item['id']} ")
        print(f"{item['id']} ({item['project']}): {core} — waited {item['waited']}.")
    if stale:
        print(f"These answers rest on what this Mac already had, because origin could not be read for: {', '.join(stale)}.")
