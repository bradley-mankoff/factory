"""Which version of the Factory this Mac runs, which one is the newest, and refreshing extensions.

An update reads the version and the source install left and gets the newest release from that source.
It goes in as upkeep (factory_core/upkeep.py), which runs the release's own installer. A Mac installed
from a clone has no newer release.

`factory update --extensions` refreshes the pi extensions Managers and Runs load, and the models
both know, at once however many Runs are going (factory_core/run_packages.py). Pinned versions move
only through a Factory change.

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
from typing import NamedTuple

from factory_core.place import FACTORY_ROOT, LASTING_FOLDER, SETUP_MODELS_COMMAND, USAGE
from factory_core import managers, run_packages, settings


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
            timeout=60,
        )
    except subprocess.TimeoutExpired:
        sys.exit(f"factory: could not read the newest release of {slug} within 60 seconds, so nothing was installed")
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
    try:
        fetched = subprocess.run(["curl", "-fsSL", "-o", archive, url], timeout=600)
    except subprocess.TimeoutExpired:
        shutil.rmtree(download_folder, ignore_errors=True)
        sys.exit(f"factory: could not fetch {tag} from {slug} within 600 seconds, so nothing was installed")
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


class Release(NamedTuple):
    """A release newer than the one this Mac runs. `place` is its tree or archive in a local source,
    and its repo on GitHub."""

    version: str
    source: str
    before: str
    place: str
    is_local: bool


def newest():
    """The release an update would install and "", or None and the line that says why there is none."""
    current, source = read_version_record()
    if source == "clone" or current.startswith("clone at commit"):
        return None, (
            f"factory: this Mac installs from a clone ({current}), so factory update changes nothing. "
            "Install from a release to update the way a customer does."
        )
    channel, tagged = split_release_source(source)
    is_local = os.path.isdir(channel)
    if is_local:
        version, place = local_newest(channel)
        new_source = source
    else:
        place = github_slug(channel)
        version = github_newest(place)
        new_source = f"{channel}/releases/tag/{version}" if tagged else source
    if normalize_version(version) == normalize_version(current):
        return None, f"factory: already at the newest release {current}, so factory update changes nothing."
    return Release(version, new_source, current, place, is_local), ""


def fetched(release):
    """The release's tree, and the folder it was unpacked in for the caller to remove, or "" where the
    tree is the source's own and only read from."""
    if release.is_local and os.path.isdir(release.place):
        tree, unpacked_folder = release.place, ""
    elif release.is_local:
        tree, unpacked_folder = unpack_archive(release.place)
    else:
        tree, unpacked_folder = fetch_github_tree(release.place, release.version)
    if not os.path.isfile(os.path.join(tree, "scripts", "install.sh")):
        sys.exit(f"factory: the newest release at {tree} holds no install, so nothing was installed")
    return tree, unpacked_folder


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


def missing_model_roles():
    """The line that names each Factory role with no model in this Mac's Chains file, the last an
    update says, or "" with every role set.

    bin/missing-model-roles is the one check of which roles are missing, read against the
    Chains file the Profile names. It is run by its lasting path, which leads to the new
    release once an update has installed it, because only that one knows a role the new
    release added. A missing role, and a check that cannot run or cannot answer, never fail
    the update: the line says so instead (fac-as77.139.5).
    """
    chains = chains_file()
    helper = os.path.join(LASTING_FOLDER, "bin", "missing-model-roles")
    try:
        done = subprocess.run([helper, chains], capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        done = None
    if done is not None:
        missing = done.stdout.split()
        if done.returncode == 0 and not missing:
            return ""
        if done.returncode == 1 and missing:
            return (
                f"factory: these Factory roles have no model in {chains}: {', '.join(missing)}. "
                f"Run {SETUP_MODELS_COMMAND} in a terminal, press Enter at a role to keep the models it already has."
            )
    return "factory: the missing model roles could not be checked, so this update does not say whether every role has a model."


def update_extensions():
    """Refreshes the extensions Managers and Runs load, and the models both know.

    The Managers' folder is refreshed in place, because a running session keeps what it loaded.
    A Run loads its packages anew at each step, so those are refreshed in a copy that then takes
    their place (factory_core/run_packages.py). Rewriting the model lists interrupts no session.
    """
    managers_folder = os.path.join(FACTORY_ROOT, "pm-agent")
    runs_folder = run_packages.RUNS_FOLDER
    if not os.path.isdir(managers_folder):
        sys.exit(f"update: no Managers' folder at {managers_folder}; run scripts/install.sh")
    pi = factory_pi()
    print(f"Managers' extensions ({managers_folder}):", flush=True)
    refresh_extensions_folder(pi, managers_folder)
    managers.stamp()
    if not os.path.isdir(runs_folder):
        print(f"Runs' extensions: skipped, because there is no Runs' folder at {runs_folder}; run scripts/install.sh.", flush=True)
    else:
        print(f"Runs' extensions ({runs_folder}):", flush=True)
        run_packages.refresh(lambda folder: refresh_extensions_folder(pi, folder))
    refresh_models = os.path.join(FACTORY_ROOT, "bin", "refresh-models")
    if not (os.path.isfile(refresh_models) and os.access(refresh_models, os.X_OK)):
        sys.exit(f"update: no model catalog refresh at {refresh_models}; run scripts/install.sh")
    print(f"Model catalogs ({managers_folder}, {runs_folder}):", flush=True)
    done = subprocess.run([refresh_models])
    if done.returncode != 0:
        sys.exit(done.returncode if done.returncode > 0 else 1)
    missing = missing_model_roles()
    if missing:
        print(missing, flush=True)
