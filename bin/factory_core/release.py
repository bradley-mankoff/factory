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
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

from factory_core.place import BIN, FACTORY_ROOT, SETUP_MODELS_COMMAND, UPDATE_USAGE, USAGE
from factory_core import managers, settings, upkeep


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
