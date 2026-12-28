"""Which version of the Factory this Mac runs, and bringing it to the newest one.

`factory update` reads the version and the source install left, fetches the newest release from
that source and installs it, replacing the Factory's own release folder whole. It never touches
what is the person's own: the Profile, the Chains file, his Workflow groups or his projects. When
Runs are going it does not refuse: it takes its turn as upkeep (factory_core/upkeep.py). On a Mac
installed from a clone it says so and changes nothing.

`factory update --extensions` refreshes the pi extensions Managers and Runs load, and the models
both know. Pinned versions move only through a Factory change.

Either ends by naming each Factory role with no model in the Chains file, with the command that
sets it, so a release that brings a new role says so at once.

`factory release <version>` cuts a release from main with the project's own scripts/release and, where
GM_PEER names another Mac, sends it there as a file and tells that Mac to update. `factory land
--promote` does the same once main has moved, and names this command where a step of it failed.
"""
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

from factory_core.place import BIN, FACTORY_ROOT, SETUP_MODELS_COMMAND, UPDATE_USAGE, USAGE
from factory_core import managers, settings, upkeep
from factory_core.projects import main_checkout
from factory_core.reads import git_at, object_id, run_bounded


def read_version_record():
    """The version and the source install recorded, or the command ends naming the install again.

    `factory version` and `factory update` read the same record, so one helper reads it
    for both: a missing file, a broken one or one that holds no record is a Mac the
    install never finished on.
    """
    path = os.path.join(FACTORY_ROOT, "version.json")
    try:
        with open(path) as handle:
            record = json.load(handle)
        if not isinstance(record, dict):
            raise ValueError(f"{path} holds no version record")
    except (OSError, ValueError):
        sys.exit(f"factory: no version is recorded at {path}; run the Factory's install again")
    return record.get("version", "unknown"), record.get("source", "unknown")


def version(argv):
    """Prints which version of the Factory this Mac runs and where it was installed from.

    The install records a release's version and its source, or "a clone at commit <sha>"
    when it ran from a git checkout; a problem report names this record (fac-y6zb.1).
    factory update reads the same record to decide what to do.
    """
    if argv:
        sys.exit(f"factory: version takes no arguments\n{USAGE}")
    current, source = read_version_record()
    print(f"version: {current}\nsource: {source}")


def normalize_version(value):
    """A version without its leading v, so v1.1 and 1.1 name the same release."""
    value = value.strip()
    return value[1:] if value[:1] in ("v", "V") else value


def version_key(value):
    """A version as comparable parts, so 1.10 sorts after 1.9 and a leading v is ignored."""
    key = []
    for part in re.split(r"[.\-+_]", normalize_version(value)):
        if part.isdigit():
            key.append((0, int(part), ""))
        else:
            key.append((1, 0, part))
    return key


def split_release_source(source):
    """The release channel a source names, and whether it names one tagged version.

    A source ending in /releases/tag/<version> names one release of a channel, so the
    channel is what stands before it and the new record names the new tag there;
    anything else names its channel outright.
    """
    match = re.match(r"(.*)/releases/tag/[^/]+$", source.strip().rstrip("/"))
    if match:
        return match.group(1), True
    if source.startswith("file://"):
        return source[len("file://"):], False
    return source, False


def local_newest(source):
    """The newest release a local source holds, as its version and where it is.

    A local source is the folder the install recorded, holding one unpacked tree per
    version, named for it, or one archive per version, <version>.tar.gz. A `latest`
    file names the newest outright; otherwise the highest version wins. The tree or
    archive handed back is only read from, never written to.
    """
    try:
        entries = sorted(os.listdir(source))
    except OSError as failure:
        sys.exit(f"factory: could not read the release source at {source}: {failure}")
    candidates = {}
    for entry in entries:
        if entry == "latest":
            continue
        full = os.path.join(source, entry)
        if os.path.isdir(full):
            candidates[entry] = full
        elif entry.endswith(".tar.gz"):
            candidates[entry[: -len(".tar.gz")]] = full
        elif entry.endswith(".tgz"):
            candidates[entry[: -len(".tgz")]] = full
    if not candidates:
        sys.exit(f"factory: the release source at {source} holds no release, so nothing was installed")
    latest_file = os.path.join(source, "latest")
    if os.path.isfile(latest_file):
        try:
            with open(latest_file) as handle:
                wanted = handle.read().strip()
        except OSError:
            wanted = ""
        if wanted and wanted in candidates:
            return wanted, candidates[wanted]
    newest = max(candidates, key=version_key)
    return newest, candidates[newest]


def unpack_archive(archive):
    """Unpacks a release archive under a temporary folder and hands back its tree.

    A source archive carries one top folder; a tree laid down without one is the
    archive's own folder. Either way the tree handed back is the one holding
    scripts/install.sh, so the install below runs the release's own steps. The
    folder holding the tree is handed back beside it, so the caller can remove
    the unpacked tree once it is installed instead of leaving a whole release
    in $TMPDIR after every update (fac-as77.53).
    """
    unpacked_folder = tempfile.mkdtemp(prefix="factory-release-")
    unpacked = subprocess.run(["tar", "-xzf", archive, "-C", unpacked_folder])
    if unpacked.returncode != 0:
        shutil.rmtree(unpacked_folder, ignore_errors=True)
        sys.exit(f"factory: could not unpack the newest release from {archive}, so nothing was installed")
    if os.path.isfile(os.path.join(unpacked_folder, "scripts", "install.sh")):
        return unpacked_folder, unpacked_folder
    try:
        subdirs = [name for name in sorted(os.listdir(unpacked_folder)) if os.path.isdir(os.path.join(unpacked_folder, name))]
    except OSError:
        subdirs = []
    for name in subdirs:
        if os.path.isfile(os.path.join(unpacked_folder, name, "scripts", "install.sh")):
            return os.path.join(unpacked_folder, name), unpacked_folder
    shutil.rmtree(unpacked_folder, ignore_errors=True)
    sys.exit(f"factory: the newest release in {archive} holds no install, so nothing was installed")


def github_slug(channel):
    """The owner/repo a GitHub release channel names, or the command ends naming it."""
    match = re.search(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$", channel.strip().rstrip("/"))
    if not match:
        sys.exit(f"factory: the release source {channel} names no GitHub repo, so nothing was installed")
    return match.group(1)


def github_newest(slug):
    """The newest release tag GitHub holds for the repo, read through gh."""
    gh = shutil.which("gh")
    if not gh:
        sys.exit("factory: gh is not on PATH, so the newest release cannot be read")
    try:
        result = subprocess.run(
            [gh, "release", "view", "--repo", slug, "--json", "tagName", "--jq", ".tagName"],
            capture_output=True,
            text=True,
        )
    except OSError as failure:
        sys.exit(f"factory: could not read the newest release of {slug}: {failure}")
    tag = result.stdout.strip()
    if result.returncode != 0 or not tag:
        detail = result.stderr.strip()
        sys.exit(
            f"factory: could not read the newest release of {slug}, so nothing was installed"
            + (f": {detail}" if detail else "")
        )
    return tag


def fetch_github_tree(slug, tag):
    """Fetches the tag's source archive from GitHub and hands back its unpacked tree,
    with the folder holding it, as unpack_archive hands back both."""
    download_folder = tempfile.mkdtemp(prefix="factory-release-")
    archive = os.path.join(download_folder, "release.tar.gz")
    url = f"https://github.com/{slug}/archive/refs/tags/{tag}.tar.gz"
    fetched = subprocess.run(["curl", "-fsSL", "-o", archive, url])
    if fetched.returncode != 0:
        shutil.rmtree(download_folder, ignore_errors=True)
        sys.exit(f"factory: could not fetch {tag} from {slug}, so nothing was installed")
    try:
        tree, unpacked_folder = unpack_archive(archive)
    finally:
        # The archive itself has served its turn once unpacked — or the unpack refused
        # and ended the command — so its folder goes either way, rather than with the
        # tree the caller removes after installing.
        shutil.rmtree(download_folder, ignore_errors=True)
    return tree, unpacked_folder


def install_tree(tree, release_version, release_source):
    """Installs the release tree in place of the current one, or ends naming what failed.

    The release's own scripts/install.sh does the work, so an update reaches every
    place an install does: the release folder whole, the helpers, the prompts, the
    skills and the core Workflows, while what is the person's own stays as it is the
    way install leaves it: the Profile, the Chains file, the person's Workflow groups
    and their projects.
    """
    script = os.path.join(tree, "scripts", "install.sh")
    if not os.path.isfile(script):
        sys.exit(f"factory: the newest release at {tree} holds no install, so nothing was installed")
    env = dict(os.environ, FACTORY_VERSION=release_version, FACTORY_SOURCE=release_source)
    done = subprocess.run(["sh", script], cwd=os.path.expanduser("~"), env=env)
    if done.returncode != 0:
        sys.exit(f"factory: installing {release_version} failed, so this Mac still runs its earlier release")


def factory_pi():
    """The Factory's own pi, or one plain line naming the install that puts it there.

    Install pins the Factory's pi under the Factory root and runs it through the commands/pi script,
    so a refresh runs the version the Factory set and never the person's own pi on
    PATH. When that script is missing there is no pi to run, so the command ends
    naming scripts/install.sh rather than falling back to another pi or ending in a
    traceback.
    """
    candidate = os.path.join(FACTORY_ROOT, "commands", "pi")
    if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
        return candidate
    sys.exit(f"update: no Factory pi at {candidate}; run scripts/install.sh")


def note_local_checkouts(folder):
    """Prints one note for each package in a folder's settings that is a local checkout.

    A Profile entry that names a local checkout, which `pi update --extensions` cannot
    pull: Managers and Runs install from pushed git or npm sources, so an unfinished
    edit in a person's own pi never reaches them, and the Profile's own exception is
    reported and left as it is. A settings file that cannot be read names nothing.
    """
    try:
        with open(os.path.join(folder, "settings.json")) as handle:
            packages = json.load(handle).get("packages", [])
    except (OSError, ValueError, AttributeError):
        return
    if not isinstance(packages, list):
        return
    for source in packages:
        if isinstance(source, str) and source.startswith(("file:", "/", "~", ".")):
            print(
                f"note: {source} is a local checkout the Profile chose, so update --extensions leaves it as it is.",
                flush=True,
            )


def refresh_extensions_folder(pi, folder):
    """Refreshes one pi folder with the Factory's pi, then reports its local checkouts.

    The folder is named for the call, whatever PI_CODING_AGENT_DIR the calling shell
    holds, because in a Manager's pane that variable names the Managers' folder and a
    bare refresh there would change the Managers' pi by surprise (fac-rlf). Only
    `update --extensions` runs, so a pinned package keeps its version: pinned
    versions move only through a Factory change to scripts/install.sh. A failed
    refresh ends the command with pi's exit status, before anything else happens.
    """
    done = subprocess.run(
        [pi, "update", "--extensions"], env=dict(os.environ, PI_CODING_AGENT_DIR=folder)
    )
    if done.returncode != 0:
        sys.exit(done.returncode if done.returncode > 0 else 1)
    note_local_checkouts(folder)


def chains_file():
    """The Chains file this Mac's Profile names, or the default under ~/.config/factory.

    The Profile writes the path with $HOME unexpanded, the way install sources it, so the
    value is expanded the way a shell sourcing the Profile expands it.
    """
    return os.path.expanduser(settings.get_value("CHAINS"))


def report_missing_model_roles():
    """Names each Factory role with no model in this Mac's Chains file, as the update's last output.

    bin/missing-model-roles is the one check of which roles are missing, read against the
    Chains file the Profile names. It runs from BIN, beside this command: after a release
    update installs, that folder holds the new release's copies, so only that copy can
    know a role the new release added. With every role set it prints nothing. A missing
    role, and a check that cannot run or cannot answer, never fail the update: the check
    says so in one line instead (fac-as77.139.5).
    """
    chains = chains_file()
    helper = os.path.join(BIN, "missing-model-roles")
    try:
        done = subprocess.run([helper, chains], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        done = None
    if done is not None:
        missing = done.stdout.split()
        if done.returncode == 0 and not missing:
            return
        if done.returncode == 1 and missing:
            print(
                f"factory: these Factory roles have no model in {chains}: {', '.join(missing)}. "
                f"Run {SETUP_MODELS_COMMAND} in a terminal, press Enter at a role to keep the models it already has.",
                flush=True,
            )
            return
    print("factory: the missing model roles could not be checked, so this update does not say whether every role has a model.", flush=True)


def update_extensions(now):
    """Refreshes the extensions Managers and Runs load, and the models both know.

    The Managers' folder is refreshed at once, because a running session keeps what it loaded.
    A Run loads the live folder at each step, so the Runs' folder waits for a moment when nothing
    builds, in the upkeep turn (factory_core/upkeep.py), unless this is that turn. The model
    lists are rewritten either way: that interrupts no session.
    """
    managers_folder = os.path.join(FACTORY_ROOT, "pm-agent")
    runs_folder = os.path.join(FACTORY_ROOT, "pi-agent")
    if not os.path.isdir(managers_folder):
        sys.exit(f"update: no Managers' folder at {managers_folder}; run scripts/install.sh")
    pi = factory_pi()
    if not now:
        print(f"Managers' extensions ({managers_folder}):", flush=True)
        refresh_extensions_folder(pi, managers_folder)
        managers.stamp()
    quiet = True if now else upkeep.quiet_for("extensions")
    if not os.path.isdir(runs_folder):
        print(f"Runs' extensions: skipped, because there is no Runs' folder at {runs_folder}; run scripts/install.sh.", flush=True)
    elif quiet:
        print(f"Runs' extensions ({runs_folder}):", flush=True)
        refresh_extensions_folder(pi, runs_folder)
    else:
        upkeep.ask_for("extensions")
        why = "Archon could not be read" if quiet is None else "Runs are building"
        print(f"Runs' extensions: {why}, so they take their turn once nothing builds; see: factory upkeep", flush=True)
    refresh_models = os.path.join(FACTORY_ROOT, "bin", "refresh-models")
    if not (os.path.isfile(refresh_models) and os.access(refresh_models, os.X_OK)):
        sys.exit(f"update: no model catalog refresh at {refresh_models}; run scripts/install.sh")
    print(f"Model catalogs ({managers_folder}, {runs_folder}):", flush=True)
    done = subprocess.run([refresh_models])
    if done.returncode != 0:
        sys.exit(done.returncode if done.returncode > 0 else 1)
    report_missing_model_roles()


def update(argv):
    """Brings this Mac to the newest release, or refreshes its extensions with `--extensions`.

    A release takes its turn when Runs are going, rather than refusing: `--now` is how the turn
    itself calls this. See the top of this module and factory_core/upkeep.py.
    """
    now = "--now" in argv
    rest = [word for word in argv if word != "--now"]
    if rest == ["--extensions"]:
        update_extensions(now)
        return
    if rest:
        sys.exit(f"factory: update takes no arguments, or --extensions alone\n{UPDATE_USAGE}")
    current, source = read_version_record()
    if source == "clone" or current.startswith("clone at commit"):
        print(
            f"factory: this Mac installs from a clone ({current}), so factory update changes nothing. "
            "Install from a release to update the way a customer does."
        )
        return
    channel, tagged = split_release_source(source)
    is_local = os.path.isdir(channel)
    if is_local:
        newest, found = local_newest(channel)
        new_source = source
    else:
        slug = github_slug(channel)
        newest = github_newest(slug)
        new_source = f"{channel}/releases/tag/{newest}" if tagged else source
    if normalize_version(newest) == normalize_version(current):
        print(f"factory: already at the newest release {current}, so factory update changes nothing.")
        return
    if not now:
        quiet = upkeep.quiet_for("update")
        if quiet is None:
            sys.exit("factory: Archon could not be read, so no Run could be ruled out and factory update changes nothing")
        if not quiet:
            upkeep.ask_for("update")
            print(f"factory: Runs are going, so release {newest} takes its turn when they have ended; new Runs wait meanwhile. See: factory upkeep")
            return
    unpacked_folder = None
    if is_local:
        if os.path.isdir(found):
            tree = found
        else:
            tree, unpacked_folder = unpack_archive(found)
    else:
        tree, unpacked_folder = fetch_github_tree(slug, newest)
    try:
        install_tree(tree, newest, new_source)
    finally:
        # An unpacked tree is this update's scratch, installed or refused: the local
        # source's own tree (never unpacked here) is the person's and stays.
        if unpacked_folder:
            shutil.rmtree(unpacked_folder, ignore_errors=True)
    print(f"factory: updated from {current} to {newest} from {new_source}. Managers whose files changed restart themselves once they are quiet.", flush=True)
    report_missing_model_roles()


class ReleaseStepFailed(Exception):
    """A step of cutting or delivering a release that failed, in words that say which and why."""


def valid_release_version(value):
    """Whether a word can name a release: one word starting with a letter or digit, that git takes as a tag.

    A leading dash is refused, so a version is never read as a flag of the release script or of `gh`.
    """
    return bool(value) and value[0].isalnum() and ".." not in value and not value.endswith(".") and all(char.isalnum() or char in "._+-" for char in value)


def origin_was_read(repo):
    """Fetches origin's branches and tags, or False when origin cannot be read.

    Every question below about main or a tag is asked only after this answered True: the refs a
    repo still holds from an earlier fetch would name a stale main, or miss a tag that stands.
    """
    from factory_core.live import fetch_origin  # here, because live.py imports this module

    return fetch_origin(repo)


def commit_at(repo, ref):
    """The commit a ref names in this repo, or "" where the ref does not stand."""
    return object_id(repo, f"{ref}^{{commit}}")


def holds_release_script(repo, ref):
    """Whether the tree at a ref or commit holds scripts/release."""
    return git_at(repo, "cat-file", "-e", f"{ref}:scripts/release")[0] == 0


def next_minor_version(repo):
    """The next minor version after the newest released tag, or "" where no tag names a release.

    0.15.0 gives 0.16.0. A leading v, as the oldest tags carry, is kept.
    """
    status, listed = git_at(repo, "tag", "--list")
    if status != 0:
        sys.exit(f"factory: the tags of {repo} could not be read, so no version could be counted and nothing was landed")
    released = [tag for tag in listed.splitlines() if re.fullmatch(r"v?\d+\.\d+(\.\d+)?", tag)]
    if not released:
        return ""
    major, minor = max(released, key=version_key).split(".")[:2]
    return f"{major}.{int(minor) + 1}.0"


def promotion_release_version(repo, named_version):
    """The version a promotion will cut, or "" where the project has no release script.

    The version is the named one, or else the next minor. It is settled before main moves, so a
    version that cannot be cut ends the command here, while the Human's yes is still unused.
    A promotion joins main and develop, so a script on either may be the one main will hold.
    """
    if not origin_was_read(repo):
        sys.exit(f"factory: origin could not be read in {repo}, so nothing was landed")
    if not any(holds_release_script(repo, f"refs/remotes/origin/{branch}") for branch in ("main", "develop")):
        return ""
    version = named_version or next_minor_version(repo)
    if not version:
        sys.exit(
            f"factory: no tag in {repo} names a release to count from, so nothing was landed. "
            "Name the version: factory land --promote --release <version>."
        )
    if commit_at(repo, f"refs/tags/{version}"):
        sys.exit(
            f"factory: release {version} is already tagged in {repo}, so nothing was landed. "
            "Name another version: factory land --promote --release <version>."
        )
    return version


# The titles of the Epics main gained since a repo's last release, by repo. A promotion takes the
# carried marks off its Epics, so where its release then fails, nothing in Beads still lists them.
PENDING_TITLES = os.path.join(FACTORY_ROOT, "pending-releases.json")


def read_pending_titles():
    """Every repo's kept titles, or {} where none are kept."""
    try:
        with open(PENDING_TITLES) as handle:
            held = json.load(handle)
    except (OSError, ValueError):
        return {}
    return held if isinstance(held, dict) else {}


def write_pending_titles(held):
    """Writes the kept titles whole. A failure loses only words of a later release's text, so it stops nothing."""
    temporary = f"{PENDING_TITLES}.{os.getpid()}.new"
    try:
        with open(temporary, "w") as handle:
            json.dump(held, handle, indent=1)
        os.replace(temporary, PENDING_TITLES)
    except OSError:
        pass


def keep_pending_titles(repo, titles):
    """Adds titles to the ones kept for a repo, each once, and hands back all of them, first kept first.

    A release cut from main holds the Epics of every earlier promotion whose release failed, so its
    text names theirs too, whatever version either was given.
    """
    held = read_pending_titles()
    lines = [" ".join(title.split()) for title in titles]
    merged = list(dict.fromkeys([*held.get(repo, []), *filter(None, lines)]))
    if merged != held.get(repo, []):
        write_pending_titles({**held, repo: merged})
    return merged


def clear_pending_titles(repo):
    """Drops a repo's kept titles, once a release that names them is cut."""
    held = read_pending_titles()
    if held.pop(repo, None):
        write_pending_titles(held)


def release_notes(version, titles):
    """The release's text, for somebody who uses the Factory: the titles of the Epics it carries."""
    if not titles:
        return f"Factory {version}\n\nThis release moves develop onto main.\n"
    return "\n".join([f"Factory {version}", "", "This release carries:", *(f"- {title}" for title in titles)]) + "\n"


def last_line(text):
    """The last line of an answer that holds words, or ""."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def run_step(step, command, stdin=subprocess.DEVNULL, cwd=None):
    """Runs one step of a release, showing what it says, or raises ReleaseStepFailed with its reason.

    It has no time limit: how long a full check, a file on its way or an update takes is the work itself.
    """
    try:
        done = subprocess.run(command, stdin=stdin, cwd=cwd, capture_output=True, text=True, errors="replace")
    except OSError as failure:
        raise ReleaseStepFailed(f"{step} failed ({failure})")
    sys.stdout.write(done.stdout)
    sys.stdout.flush()
    sys.stderr.write(done.stderr)
    if done.returncode != 0:
        reason = last_line(done.stderr) or last_line(done.stdout) or f"exit status {done.returncode}"
        raise ReleaseStepFailed(f"{step} failed ({reason})")


def cut_release(repo, version, titles, folder):
    """Cuts a release with main's own script and hands back the commit it tagged.

    The script runs in a worktree of its own under `folder`, so no checkout is moved and the release
    is main's whatever they stand on. It refuses a branch without an upstream, and git gives a new
    branch one only when it is made from the remote-tracking ref, never from a bare commit.
    """
    from factory_core.landing import remove_worktree  # here, because landing.py imports this module

    notes = os.path.join(folder, "release-notes.txt")
    with open(notes, "w") as handle:
        handle.write(release_notes(version, titles))
    tree = os.path.join(folder, "tree")
    branch = os.path.basename(folder)
    status, _ = git_at(repo, "worktree", "add", "-q", "-b", branch, tree, "refs/remotes/origin/main")
    if status != 0:
        raise ReleaseStepFailed(f"cutting release {version} failed because no worktree could stand on main")
    try:
        commit = commit_at(tree, "HEAD")
        run_step(f"cutting release {version}", [os.path.join(tree, "scripts", "release"), version, notes], cwd=tree)
    finally:
        remove_worktree(repo, tree)
        git_at(repo, "branch", "-D", branch)
    clear_pending_titles(repo)
    return commit


def peer_command(peer, remote):
    """The ssh call that runs a command on the other Mac: no prompt, and seconds to connect, as the GM link calls it."""
    return ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", peer, remote]


def peer_release_folder(peer):
    """The folder the other Mac's install names as its source, read from that Mac's version record.

    Only an absolute folder is one: `factory update` there reads any other source as a GitHub repo.
    """
    step = f"reading the release folder of the other Mac at {peer}"
    done = run_bounded(peer_command(peer, 'cat "$HOME/.local/share/factory/version.json"'), default_timeout=15)
    if done is None:
        raise ReleaseStepFailed(f"{step} failed (it did not answer)")
    if done.returncode != 0:
        raise ReleaseStepFailed(f"{step} failed ({last_line(done.stderr) or f'exit status {done.returncode}'})")
    try:
        folder, _tagged = split_release_source(json.loads(done.stdout)["source"])
    except (ValueError, KeyError, TypeError, AttributeError):
        raise ReleaseStepFailed(f"{step} failed (its version record names no source)")
    if not os.path.isabs(folder):
        raise ReleaseStepFailed(f"{step} failed (its install names {folder}, which is no folder)")
    return folder


def deliver_release(peer, version, archive):
    """Puts the release file in the folder the other Mac installs from, and tells that Mac to update.

    An update there may look at any moment, so the file takes its name only once it is whole. Its
    size is checked first, because a connection that drops looks to `cat` like the end of the file.
    A `latest` file, where the folder has one, moves the same way and last.
    """
    remote = (
        f"d={shlex.quote(peer_release_folder(peer))}; v={shlex.quote(version)}; "
        't="$d/.$v.tar.gz.uploading"; trap \'rm -f "$t"\' EXIT; mkdir -p "$d" && cat > "$t" && '
        f'test "$(wc -c < "$t")" -eq {os.path.getsize(archive)} && mv "$t" "$d/$v.tar.gz" && '
        'if [ -f "$d/latest" ]; then printf \'%s\\n\' "$v" > "$d/.latest.uploading" && mv "$d/.latest.uploading" "$d/latest"; fi'
    )
    with open(archive, "rb") as handle:
        run_step(f"sending release {version} to the other Mac at {peer}", peer_command(peer, remote), stdin=handle)
    # By its whole path, because a command run over ssh has only the bare PATH.
    run_step(f"telling the other Mac at {peer} to update", peer_command(peer, '"$HOME/.local/share/factory/bin/factory" update'))


def cut_and_deliver_release(repo, version, titles):
    """Cuts a release from origin's main, and brings the other Mac to it where GM_PEER names one.

    Where the version's tag already stands the release is cut, so only the delivery is done, from
    the tagged commit: the file never differs from the release it names, and running this again
    finishes whatever an earlier try left.

    Returns (clause, left_steps). The clause says what was done, and is "" where main holds no
    release script. A failure is one left step, ending with the command that finishes the release.
    """
    try:
        if not origin_was_read(repo):
            raise ReleaseStepFailed(f"cutting release {version} failed (origin could not be read)")
        commit = commit_at(repo, f"refs/tags/{version}")
        if not commit and not holds_release_script(repo, "refs/remotes/origin/main"):
            return "", []
        with tempfile.TemporaryDirectory(prefix="factory-release-") as folder:
            commit = commit or cut_release(repo, version, titles, folder)
            peer = settings.get_value("GM_PEER").strip()
            if not peer:
                return f"cut release {version}", []
            archive = os.path.join(folder, f"{version}.tar.gz")
            if git_at(repo, "archive", "--format=tar.gz", f"--output={archive}", commit)[0] != 0:
                raise ReleaseStepFailed(f"making the file of release {version} failed")
            deliver_release(peer, version, archive)
        return f"cut release {version}, sent it to the other Mac at {peer} and told it to update", []
    except ReleaseStepFailed as failure:
        reason = str(failure)
    except (OSError, SystemExit) as failure:
        reason = f"finishing release {version} failed ({failure})"
    return "", [f"{reason}, left to do: run factory release {version} in {repo}"]


def release(argv):
    """`factory release <version>`: cuts a release from main and brings the other Mac to it.

    The command a promotion's last line names where its release failed. Its text names the titles
    kept for this repo, and none where none are kept: the Epics develop carries are not on main.
    """
    if len(argv) != 1 or not valid_release_version(argv[0]):
        sys.exit(f"factory: release needs one version, like 0.16.0\n{USAGE}")
    version = argv[0]
    status, top = git_at(os.getcwd(), "rev-parse", "--show-toplevel")
    if status != 0:
        sys.exit("factory: release runs in a project, and this folder is not in a git repo, so nothing was cut")
    repo = main_checkout(top)
    clause, left_steps = cut_and_deliver_release(repo, version, keep_pending_titles(repo, []))
    if left_steps:
        sys.exit(f"factory: {'; '.join(left_steps)}")
    if not clause:
        sys.exit(f"factory: main holds no release script in {repo} and {version} is not tagged there, so nothing was cut")
    print(f"factory: in {repo}, {clause}.")
