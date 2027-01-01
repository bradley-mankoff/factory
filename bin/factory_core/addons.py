"""One list says what each pi loads: the Managers', the Runs' and the person's own.

Each add-on stands once here with its name, where it comes from and the pis that load it.
The Factory's own needed packages are the shipped part below, which an update replaces;
what this Mac adds is the one ADDONS setting in factory_core/settings.py, one add-on on
each line as its source and then its pis (`managers`, `runs`, `person`). A line naming a
shipped add-on adds its pis to the shipped ones and loads nothing twice. A line names a
shipped add-on when its package name is the same, whatever the source or version: the
name's last part, from a git source's repo, an npm source's package name, a local folder's
package name (from its package.json when it has one, else its folder name), with the
scopes matching where both names have one. Two ADDONS lines become one only when their
source is the same, version included, so two versions, two scopes and two extension
files of one file name stay separate lines, each with its own pis. scripts/install.sh
asks this module what to install into the Managers' and the Runs' folders and holds no
list of packages itself.

The person's own pi is only read, never written. `_person_loads` lists what it loads, from
its settings and its extensions folder alike, and `_same_addon` alone says whether an
add-on here is one of those things. The carry-over asks it which add-ons to mark `person`,
the shipped ones included, so the first listing does not call the Factory's own add-ons a
difference; `shown_addons` asks it where his pi and the list differ, for `factory settings`.

The two bridges are conditional on this Mac having their programs: the Claude bridge loads
only where Claude is chosen and a Claude Code is found, the Gemini bridge only where
Google's agy is. Both are pinned exactly here, so pi update --extensions cannot move them.

The first install that finds one of the four old lines (PM_PACKAGES, RUN_PACKAGES,
PM_EXTENSIONS and RUN_EXTENSIONS) carries them into ADDONS and leaves them as comments, so
after that nothing reads them. The same step carries the names install acts on from
FACTORY_ADDONS and VETTED_EXTENSIONS into PARTS, the setting for what install does beside
packages, with the switches of the usage and memory apps this Mac has. It says which other
names it left out, and stops an install whose PARTS holds a name install does not know. A
path a Mac does not have loaded nothing before, so it is left out and the carry-over says
so; a source in ADDONS that is neither a package source nor a path on this Mac, or a pi
that is not one of the three, stops an install before it changes either Factory pi folder,
naming the line. The word `none` as the whole ADDONS
value is an empty list wherever the setting is read, as factory_core/settings.py reads
it. A source is read the way pi's own parser reads it (`parseSource` and `parseGitUrl`
in pi's package-manager and git modules): `npm:` with any version or range, a `git:`
source or a pasted `https://` or `ssh://` address in a form pi can clone, with any ref.
The few forms pi's parser accepts but cannot clone — `git:owner/repo` with no host,
which pi would clone from `https://owner/repo`, and a scp-like address inside an
`ssh://` address among them — are left out on purpose and read as paths, so install
stops at the line instead of failing inside pi. Anything else is a path and must start
with `/`, `~/`, `$HOME/` or `file://` (which pi reads as a local path too) and be on this
Mac: a relative path is refused because install and pi would read it from different
folders, and a bare name or `github:owner/repo` is a path that is not there. One reading
of a source serves the check, the carry-over and the name.

This module reads and changes the Profile only through factory_core/settings.py.

The command line is install.sh's interface: `carry`, `packages`, `extensions`, `source`
and `write-packages`, each answering from the shipped list and the Profile's ADDONS, and
`apps`, which prints each app's switch and login job as <switch>=<label>. The add-ons step
of scripts/setup uses `parts`, which prints the names in PARTS it offers, `default-parts`,
which prints the names ticked for a Mac that has not chosen, `vetted`,
which prints the vetted packages, or with --named only those ADDONS names now, and `choose`,
which puts one in or takes it out.
"""

import argparse
import json
import os
import re
import sys
from collections import namedtuple
from urllib.parse import unquote, urlparse, urlunparse

from factory_core import settings as settings_module
from factory_core.page import bars

PIS = ("managers", "runs", "person")

# The Claude bridge: the Factory's fork of pi-claude-bridge, upstream 0.13.4 with what Runs
# and Managers need of it. It finds the Claude Agent SDK from its own folder, because Archon
# runs Run nodes inside its compiled program, where the stock lookup by bare name fails and
# every Claude call falls to the next model. It lists Opus 5.6 and Sonnet 5.6, which the
# build set's pi does not. It gives a bash call that names no timeout 1800 seconds, not
# Claude Code's 120 (fac-as77.100.2), and it keeps Claude's prompt cache when a section of
# the prompt changes mid-conversation, so the conversation is not paid for again. Drop the
# fork once upstream has these (elidickinson/pi-claude-bridge#308; recheck Bead fac-mre8.9).
CLAUDE_BRIDGE = "git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3"
# The Gemini bridge a Manager Chain's antigravity/ entries need (fac-as77.98):
# @estebanforge/pi-antigravity-bridge, which reaches the person's Google AI plan through
# Google's own agy program. It ships for the Managers alone, because inside a Run
# Archon's own tools would run every agy command twice (fac-as77.99.1); a line adding
# `runs` to it installs it there like any other shipped add-on, where agy is. 1.23.12 is
# the release pi-chains supports (its quota wording is checked against that release),
# and the first carrying both
# start-up warning fixes: 1.23.9 silences the duplicate auth-metadata warning, and 1.23.12
# checks for the sign-in marker a keychain login leaves on disk.
GEMINI_BRIDGE = "npm:@estebanforge/pi-antigravity-bridge@1.23.12"
# The web search the Factory's agents research with (fac-691): pi-web-access, pinned exactly
# so pi update --extensions cannot move it, outside both version sets because its release
# moves on its own.
PI_WEB_ACCESS = "npm:pi-web-access@0.48.0"

_BRADLEY = "git:github.com/bradley-mankoff"
# The shipped part of the list, in the order each pi folder loads them: the two conditional
# bridges first, then the Needed group in its own repos (fac-qpv.8.1) and the web search.
# Each entry is (source, pis, condition), the condition naming the program this Mac
# must have for the entry to load, or None for one it always loads. The Flows checks send an
# agent back before it stops short (fac-qpv.3.1), the bash timeout keeps a command that never
# returns from holding a session, or a Run past Archon's idle timeout (fac-rh9), and the
# tool-result cap keeps a large result from filling a session's context.
SHIPPED = [
    (CLAUDE_BRIDGE, ("managers", "runs"), "claude"),
    (GEMINI_BRIDGE, ("managers",), "agy"),
    (f"{_BRADLEY}/pi-chains", ("managers", "runs"), None),
    (f"{_BRADLEY}/pi-flows", ("managers", "runs"), None),
    (f"{_BRADLEY}/pi-bash-timeout", ("managers", "runs"), None),
    (f"{_BRADLEY}/pi-tool-result-cap", ("managers", "runs", "person"), None),
    (f"{_BRADLEY}/pi-beads", ("managers",), None),
    (f"{_BRADLEY}/pi-links", ("managers",), None),
    (PI_WEB_ACCESS, ("managers", "runs"), None),
]

# The packages setup offers beside the Factory's own, each with the pis a tick loads it in.
VETTED = {
    "pi-herdr-ding": (f"{_BRADLEY}/pi-herdr-ding", ("managers", "person")),
    "pi-soft-delete": (f"{_BRADLEY}/pi-soft-delete", ("managers", "runs", "person")),
}

# The two lines PARTS replaced. Both also held names install did nothing for.
_OLD_PART_KEYS = ("FACTORY_ADDONS", "VETTED_EXTENSIONS")

# The four lines the first install carries over into ADDONS, in the order it reads them: a
# word in a packages line is a package source as pi install takes it, a word in an
# extensions line is a path to link into that pi's extensions folder.
_OLD_PACKAGE_LINES = (("PM_PACKAGES", "managers"), ("RUN_PACKAGES", "runs"))
_OLD_EXTENSION_LINES = (("PM_EXTENSIONS", "managers"), ("RUN_EXTENSIONS", "runs"))
_OLD_KEYS = tuple(key for key, _pi in _OLD_PACKAGE_LINES + _OLD_EXTENSION_LINES)


class BadAddons(Exception):
    """One ADDONS line (or one settings value) this module refused, in plain words."""

    def __init__(self, reason, line=None):
        super().__init__(reason)
        self.reason = reason
        self.line = line


# One source read the way pi reads it: an "npm" or "git" package, or a "local" path. `name`
# is the package name (an npm name whole, a git repo's last part) or the path as written.
_Source = namedtuple("_Source", "kind name")


class _Entry:
    """One add-on in the one list: its name's last part and scope (for finding a shipped
    add-on a line names), its source, the pis that load it, and whether it is shipped.
    An extension file's name is its file name."""

    __slots__ = ("name", "scope", "source", "pis", "kind", "condition", "shipped")

    def __init__(self, name, source, pis, kind, scope=None, condition=None, shipped=False):
        self.name = name
        self.scope = scope
        self.source = source
        self.pis = set(pis)
        self.kind = kind
        self.condition = condition
        self.shipped = shipped

    @property
    def full_name(self):
        """The name whole, its scope included where it has one: @example/tools, or tools."""
        return f"{self.scope}/{self.name}" if self.scope else self.name

    def loads_in(self, pi, conditions):
        return pi in self.pis and (self.condition is None or conditions.get(self.condition, False))


def _line(entry):
    """An entry as its ADDONS line: its source, then its pis in managers, runs, person order."""
    return f"{entry.source} {' '.join(pi for pi in PIS if pi in entry.pis)}"


def _one_per_source(entries):
    """One entry for each source, its pis together, in the order the sources first stand.
    Only the very same source, version included, is one add-on."""
    merged = {}
    for entry in entries:
        if entry.source in merged:
            merged[entry.source].pis |= entry.pis
        else:
            merged[entry.source] = entry
    return list(merged.values())


def expand_source(source):
    """A local source with a leading `~/`, `$HOME/` or `file://` read as the folder or
    file path it names. A package source is returned as it was written."""
    home = os.path.expanduser("~")
    if source in ("~", "$HOME", "${HOME}"):
        return home
    for prefix in ("~/", "$HOME/", "${HOME}/"):
        if source.startswith(prefix):
            return os.path.join(home, source[len(prefix):])
    if source.startswith("file://"):
        return unquote(urlparse(source).path)
    return source


def resolve_local(path, base_dir):
    """A local source as the absolute path it names: `~/` and `$HOME/` filled in, and a
    relative path read against `base_dir` (the folder it was recorded from), or left as
    written when there is no base to read it against."""
    expanded = expand_source(path)
    if base_dir is None or os.path.isabs(expanded):
        return expanded
    return os.path.normpath(os.path.join(base_dir, expanded))


def _kind_on_disk(path):
    """What a local path is on this Mac: a folder is a "package", a file an "extension",
    and None is a path that is not there."""
    if os.path.isdir(path):
        return "package"
    if os.path.isfile(path):
        return "extension"
    return None


# pi's isLocalPath: these prefixes are not local paths. A source with one that pi's git
# parser then refuses (github: among them) still ends as a local path in pi, which is
# why a bare name and github:owner/repo are paths that are not on this Mac.
_NON_LOCAL_PREFIXES = ("npm:", "git:", "github:", "http:", "https:", "ssh:", "builtin:")


def _is_local_path(source):
    return not source.strip().startswith(_NON_LOCAL_PREFIXES)


def _npm_name(spec):
    """The package name pi's parseNpmSpec reads (with its scope when it has one), without
    the version or range, such as ^1.0.0, that follows its version @."""
    match = re.match(r"^(@?[^@]+(?:/[^@]+)?)(?:@.+)?$", spec)
    return match.group(1) if match else spec


def _without_ref(url):
    """A git source without its ref (any ref, slashes included): pi's splitRef, reading
    the @ after the repo in an scp-like source, a protocol URL's path, or a shorthand
    source's path; an @ before that is a sign-in, not a ref."""
    scp = re.match(r"^git@([^:]+):(.+)$", url, re.DOTALL)
    if scp:
        repo_path, _, ref = scp.group(2).partition("@")
        return f"git@{scp.group(1)}:{repo_path}" if repo_path and ref else url
    if "://" in url:
        try:
            parsed = urlparse(url)
        except ValueError:
            return url
        repo_path, _, ref = parsed.path.lstrip("/").partition("@")
        if not repo_path or not ref:
            return url
        repo = urlunparse(parsed._replace(path="/" + repo_path, fragment=""))
        return repo[:-1] if repo.endswith("/") else repo
    host, _, rest = url.partition("/")
    repo_path, _, ref = rest.partition("@")
    return f"{host}/{repo_path}" if repo_path and ref else url


def _parse_git_url(source):
    """pi's parseGitUrl in the forms pi can clone, without its hosted shortcuts beyond
    the generic forms those shortcuts name: with a `git:` prefix a host and a repo
    path (or a `git@host:path` address), without one only an explicit protocol URL.
    The forms pi's parser accepts but cannot clone, such as `git:owner/repo` with no
    host, are left out on purpose and fall through as local paths. A repo is a host
    and a path of at least two parts, its `.git` ending, ref and any `#` fragment aside,
    and its name is the path's last part."""
    trimmed = source.strip()
    # git:// is an explicit protocol address, not the git: prefix: pi's hosted
    # shortcuts read it as one, and the generic forms below read it the same way.
    has_prefix = trimmed.startswith("git:") and not trimmed.startswith("git://")
    url = trimmed[4:].strip() if has_prefix else trimmed
    if not has_prefix and not re.match(r"^(?:https?|ssh|git)://", url, re.IGNORECASE):
        return None
    repo = _without_ref(url)
    shortcut = re.match(r"^(github|gitlab|bitbucket):(.+)$", repo)
    if shortcut:
        host = {"github": "github.com", "gitlab": "gitlab.com", "bitbucket": "bitbucket.org"}[shortcut.group(1)]
        path = shortcut.group(2)
    else:
        scp = re.match(r"^git@([^:]+):(.+)$", repo, re.DOTALL)
        if scp:
            host, path = scp.group(1), scp.group(2)
        elif re.match(r"^(?:https?|ssh|git)://", repo, re.IGNORECASE):
            try:
                parsed = urlparse(repo)
            except ValueError:
                return None
            host = parsed.hostname or ""
            path = parsed.path
        else:
            slash = repo.find("/")
            if slash < 0:
                return None
            host, path = repo[:slash], repo[slash + 1:]
            if "." not in host and host != "localhost":
                return None
    normalized = path.partition("#")[0].strip("/")
    if normalized.endswith(".git"):
        normalized = normalized[: -len(".git")]
    if not host or not normalized:
        return None
    segments = normalized.split("/")
    if len(segments) < 2 or segments[-1] == "":
        return None
    if (
        ".." in segments
        or ".." in host.split(".")
        or "\\" in host
        or "\\" in normalized
        or "\0" in host
        or "\0" in normalized
    ):
        return None
    return _Source("git", segments[-1])


def read_source(source):
    """A source read the way pi's parseSource reads it. `npm:` is a package with any
    version or range; a git source in a form pi can clone is a package; anything else
    is a local path, reported as written for expand_source to resolve."""
    text = source.strip()
    if text.startswith("npm:"):
        return _Source("npm", _npm_name(text[len("npm:"):].strip()))
    git = None if _is_local_path(text) else _parse_git_url(text)
    return git or _Source("local", text)


def _name_parts(full_name):
    """A package name as (its last part, its scope or None): @example/tools is
    (tools, @example), tools is (tools, None)."""
    if full_name.startswith("@") and "/" in full_name:
        scope, rest = full_name.split("/", 1)
        return rest.rsplit("/", 1)[-1], scope
    return full_name.rsplit("/", 1)[-1], None


def _identity(reading, base_dir=None):
    """A read source's package name as (its last part, its scope or None): an npm
    name whole, a git repo's last part, a local folder's package.json name or folder
    name, a local file's or missing path's file name. A local path recorded relative
    to a folder (as pi records a package in its own settings) is read against
    `base_dir`, that folder."""
    if reading.kind == "npm":
        return _name_parts(reading.name)
    if reading.kind == "git":
        return reading.name, None
    path = resolve_local(reading.name, base_dir)
    if os.path.isdir(path):
        try:
            with open(os.path.join(path, "package.json"), encoding="utf-8") as handle:
                named = json.load(handle).get("name")
        except (OSError, ValueError, AttributeError):
            named = None
        if isinstance(named, str) and named:
            return _name_parts(named)
    return os.path.basename(path.rstrip("/")), None


def _same_package(one, other):
    """Whether two entries are packages of one name: the same last part, and the same
    scope where both names have one. An extension file has no package name."""
    return one.kind == other.kind == "package" and one.name == other.name and (
        not one.scope or not other.scope or one.scope == other.scope
    )


def _pis_of(tokens, line):
    """The pis a line names, in managers, runs, person order, or a refusal naming it."""
    unknown = [word for word in tokens if word not in PIS]
    if unknown:
        raise BadAddons(f"names pi '{unknown[0]}', which is not one of managers, runs, person", line)
    return tuple(pi for pi in PIS if pi in tokens)


def parse_addons(value, check_exists=True):
    """The ADDONS lines in a value, as entries in line order.

    A line is its source then its pis. With `check_exists`, a local path source must be
    on this Mac; without it, only the shape is checked, so a path the Mac may not have
    yet still saves. Either way a line naming no pi, an unknown pi, an `npm:` with no
    package name, or a relative local path is refused by name: a relative path is
    refused in both readings because install and pi would read it from different
    folders. The word `none` as the whole value is an empty list, as
    factory_core/settings.py reads it. Blank lines and lines starting with a comment
    mark are skipped. A local folder is a package and a local file an extension."""
    if value.strip().lower() == "none":
        return []
    entries = []
    for raw in value.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        tokens = line.split()
        if len(tokens) < 2:
            raise BadAddons("names no pi; a line is a source then its pis (managers, runs, person)", line)
        pis = _pis_of(tokens[1:], line)
        reading = read_source(tokens[0])
        if reading.kind == "npm" and not reading.name:
            raise BadAddons("is neither a package source nor a path on this Mac", line)
        if reading.kind == "local" and not os.path.isabs(expand_source(tokens[0])):
            raise BadAddons(
                "names a relative path, which install and pi would read from different folders; "
                "a path must start with /, ~/ or $HOME/",
                line,
            )
        last, scope = _identity(reading)
        if reading.kind == "local":
            source = expand_source(tokens[0])
            kind = _kind_on_disk(source)
            if kind is None and check_exists:
                raise BadAddons(f"names {source}, which this Mac does not have", line)
            kind = kind or "extension"
        else:
            source, kind = tokens[0], "package"
        entries.append(_Entry(last, source, pis, kind, scope))
    return entries


def syntax_ok(value):
    """Whether every line of an ADDONS value is shaped as a line must be, without asking
    whether its paths are on this Mac: what a reading of the setting allows."""
    try:
        parse_addons(value, check_exists=False)
    except BadAddons:
        return False
    return True


def canonical_value(value):
    """An ADDONS value offered to `factory settings`, as the lines it stands for, joined
    by newlines: each local source read with its home folder filled in, its pis in
    managers, runs, person order, and no line twice. A value of several lines stays
    several lines, the one setting whose value may break."""
    return "\n".join(dict.fromkeys(_line(entry) for entry in parse_addons(value, check_exists=False)))


def merged_entries(parsed):
    """The one list: the shipped entries in their order, then this Mac's own lines.

    A parsed line naming a shipped add-on (its package name the same, scopes matching
    where both have one) adds its pis to that entry and keeps the shipped source. Two
    other lines become one entry only when their source is the same, version included,
    so two versions, two scopes and two extension files of one file name stay apart."""
    shipped = []
    for source, pis, condition in SHIPPED:
        last, scope = _identity(read_source(source))
        shipped.append(_Entry(last, source, pis, "package", scope, condition, shipped=True))
    own = []
    for line in parsed:
        named = next((entry for entry in shipped if _same_package(line, entry)), None)
        if named is not None:
            named.pis |= line.pis
        else:
            own.append(line)
    return shipped + _one_per_source(own)


def package_sources(entries, pi, conditions, only):
    """The package sources one pi loads, in load order. `shipped` is the shipped entries
    that load with no condition to meet, `extra` this Mac's own, `all` the whole list a
    pi loads once the conditions this Mac meets are counted.

    In `all`, the one shipped package that makes links in a reply's text, pi-links, stands
    after this Mac's own packages, the rewriting package among them: pi lets the package
    listed first change the text first, so pi-links runs last and makes its links in the
    reworded text, where the ids and file paths in a plain version can be clicked. Every
    other package keeps the order `merged_entries` gave it. With no package of this Mac's
    own for the pi pi-links keeps its shipped place, so a Mac that adds nothing loads
    exactly as it did.
    """
    chosen = []
    for entry in entries:
        if entry.kind != "package" or pi not in entry.pis:
            continue
        if only == "shipped" and (not entry.shipped or entry.condition is not None):
            continue
        if only == "extra" and entry.shipped:
            continue
        if only == "all" and not entry.loads_in(pi, conditions):
            continue
        chosen.append(entry)
    if only == "all":
        links = [entry for entry in chosen if entry.name == "pi-links"]
        if links and any(not entry.shipped for entry in chosen):
            rest = [entry for entry in chosen if entry not in links]
            after = max(at for at, entry in enumerate(rest) if not entry.shipped) + 1
            chosen = rest[:after] + links + rest[after:]
    return [entry.source for entry in chosen]


def extension_paths(entries, pi):
    """The extension files one pi loads from ADDONS, in ADDONS order."""
    return [entry.source for entry in entries if entry.kind == "extension" and pi in entry.pis]


def shipped_source(name):
    """A shipped add-on's source by its name, or a refusal naming it."""
    for entry in merged_entries([]):
        if entry.name == name:
            return entry.source
    raise BadAddons(f"no shipped add-on named '{name}'")


def _has_extension_entry(folder):
    """Whether pi finds an extension to load in a folder: an index.ts, an index.js, or a
    path that is there among its package.json's pi.extensions."""
    try:
        with open(os.path.join(folder, "package.json"), encoding="utf-8") as handle:
            named = json.load(handle)["pi"]["extensions"]
    except (OSError, ValueError, LookupError, TypeError):
        named = None
    paths = [path for path in named if isinstance(path, str)] if isinstance(named, list) else []
    return any(os.path.exists(os.path.join(folder, path)) for path in ["index.ts", "index.js", *paths])


def _person_extensions(person_dir):
    """The files and folders pi would load from the person's extensions folder, by name
    order, a link as what it points at: pi's collectAutoExtensionEntries, which passes over
    hidden names, node_modules, dead links, files not named .ts or .js and folders with
    no entry. Left out are its ignore files and its reading of an extensions folder that
    is itself one add-on."""
    folder = os.path.join(person_dir, "extensions")
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return []
    paths = []
    for name in names:
        if name.startswith(".") or name == "node_modules":
            continue
        path = os.path.realpath(os.path.join(folder, name))
        is_script = os.path.isfile(path) and name.endswith((".ts", ".js"))
        if is_script or (os.path.isdir(path) and _has_extension_entry(path)):
            paths.append(path)
    return paths


def _person_loads(person_dir):
    """What the person's own pi loads today, each thing once as an entry, and whether his
    settings file could not be read as JSON holding a package list. The things his settings
    name come first (each a plain source or an object with a source, a local path read
    against his folder, as pi records it), then those in his extensions folder. A path
    that is not on this Mac is none, because pi passes over it."""
    named, unreadable = [], False
    try:
        with open(os.path.join(person_dir, "settings.json"), encoding="utf-8") as handle:
            named = json.load(handle).get("packages", [])
    except FileNotFoundError:
        pass
    except (OSError, ValueError, AttributeError):
        unreadable = True
    if not isinstance(named, list):
        named, unreadable = [], True
    sources = [item.get("source") if isinstance(item, dict) else item for item in named]
    things = {}
    for source in [source for source in sources if isinstance(source, str)] + _person_extensions(person_dir):
        reading = read_source(source)
        shown = resolve_local(reading.name, person_dir) if reading.kind == "local" else source.strip()
        kind = _kind_on_disk(shown) if reading.kind == "local" else "package"
        if kind:
            last, scope = _identity(reading, person_dir)
            things.setdefault(os.path.realpath(shown), _Entry(last, shown, (), kind, scope))
    return list(things.values()), unreadable


def _same_addon(one, other):
    """Whether two entries are the same add-on: the same source, the same file or folder (a
    link counts as what it points at), or the same package name."""
    return os.path.realpath(one.source) == os.path.realpath(other.source) or _same_package(one, other)


def _without_version(entry):
    """A shipped entry's source naming its package without a version or ref."""
    reading = read_source(entry.source)
    return f"npm:{reading.name}" if reading.kind == "npm" else _without_ref(entry.source)


def carry_over(profile, person_dir):
    """Carries the old lines into ADDONS and PARTS, once, and validates both either way.

    An ADDONS already in the Profile is read first staying as it is, line for line, and a
    bad line in it, or an unknown name in PARTS, refuses the carry before anything is
    written. A carried source joins the ADDONS line of the same source, version included,
    when there is one, or takes a new line in the order the old lines named it, with
    `person` added where the person's own pi loads it today. Each shipped add-on his pi
    loads today gets a `person` line too, naming the package without a version, whether or
    not an old line named it; what only his pi has is not carried over. A carried path this
    Mac does not have is left out with a note, because it loaded nothing before, and so is
    a name install did nothing for. PARTS also gains the switches of each menu bar app this
    Mac has, so that no app and no page disappears at the update. The notes are returned for
    the caller to print."""
    held = settings_module.profile_values(profile, ["ADDONS", "PARTS"])
    _addons_in(held)
    parts = settings_module.entry("PARTS")
    unknown = settings_module.unknown_words(parts, held.get("PARTS", ""))
    if unknown:
        raise settings_module.Refused(
            f"PARTS names {_listed(unknown)}, which install does not know; it takes {settings_module.allowed_words(parts)}"
        )
    notes = []

    def carried_entry(key, pi, word, from_packages):
        reading = read_source(word)
        if from_packages and reading.kind == "npm" and not reading.name:
            notes.append(f"note: {key} names '{word}', which is neither a package source nor a path on this Mac, so it was not carried into ADDONS")
            return None
        if from_packages and reading.kind != "local":
            source, kind = word, "package"
        else:
            # An old line's relative path was read from install's folder, so it is
            # carried as the absolute path it named there: ADDONS paths must not
            # be relative (see parse_addons).
            source = resolve_local(word, os.getcwd()) if reading.kind == "local" else word
            kind = _kind_on_disk(source)
            if kind is None or (not from_packages and kind != "extension"):
                notes.append(f"note: {key} names {source}, which this Mac does not have, so it was not carried into ADDONS")
                return None
        last, scope = _identity(reading, os.getcwd())
        return _Entry(last, source, {pi}, kind, scope)

    def addons_value(values):
        old_lines = [(line, True) for line in _OLD_PACKAGE_LINES] + [(line, False) for line in _OLD_EXTENSION_LINES]
        carried = _one_per_source(filter(None, (
            carried_entry(key, pi, word, from_packages)
            for (key, pi), from_packages in old_lines
            for word in values.get(key, "").split()
        )))
        loaded, _unreadable = _person_loads(person_dir)
        for entry in carried:
            if any(_same_addon(entry, thing) for thing in loaded):
                entry.pis.add("person")
        shipped = [
            _Entry(entry.name, _without_version(entry), {"person"}, "package", entry.scope)
            for entry in merged_entries([])
            if any(_same_addon(entry, thing) for thing in loaded)
        ]
        return "\n".join(_line(entry) for entry in _one_per_source(_addons_in(values) + carried + shipped))

    def parts_value(values):
        old = [
            word
            for key in _OLD_PART_KEYS
            for word in settings_module.words_in(values.get(key, ""))
        ]
        now = settings_module.words_in(values.get("PARTS", ""))
        left_out = dict.fromkeys(word for word in old if word not in parts["choices"])
        if left_out:
            notes.append(f"note: not carried into PARTS, because install did nothing for them: {_listed(left_out)}")
        switches = [name for page in bars.app_pages() if _has_app(page) for name in _switches_of(page)]
        return " ".join(dict.fromkeys(now + [word for word in old if word in parts["choices"]] + switches))

    settings_module.replace_old_keys(profile, _OLD_KEYS, "ADDONS", addons_value)
    settings_module.replace_old_keys(profile, _OLD_PART_KEYS, "PARTS", parts_value)
    return notes


def _switches_of(page):
    """The two names PARTS takes for one app: the app's own and its page's."""
    return page["app_part"], page["page_part"]


def _has_app(page):
    """Whether this Mac has the app a page is drawn from: its login job, or what its page reads."""
    job = os.path.join(os.path.expanduser("~"), "Library", "LaunchAgents", f"{page['job']}.plist")
    return os.path.isfile(job) or bars.bar_page_available(page)


def offered_parts():
    """The names in PARTS the add-ons step of scripts/setup offers: all but the apps' switches."""
    switches = {name for page in bars.app_pages() for name in _switches_of(page)}
    return [name for name in settings_module.entry("PARTS")["choices"] if name not in switches]


def default_parts():
    """The names ticked for a Mac that has not chosen: every offered part but archon-web.

    Archon's web page starts unticked, so a Mac that leaves it off runs no such server. A
    person ticks it for what it gives them, a Run's page opening from its Bead, and the
    login job then opens that page on the Mac alone."""
    return [name for name in offered_parts() if name != "archon-web"]


def _listed(words):
    """Words as a sentence lists them: a, b and c."""
    *first, last = words
    return f"{', '.join(first)} and {last}" if first else last


def _vetted_entry(name):
    """The vetted package `name` as the entry a tick adds."""
    source, pis = VETTED[name]
    return _Entry(name, source, pis, "package")


def _naming(entries, name):
    """The entries that are the vetted package `name`, whatever their source or version."""
    return [entry for entry in entries if _same_addon(entry, _vetted_entry(name))]


def _saved_entries():
    """This Mac's ADDONS entries as saved: a path it lacks for now is install's to refuse."""
    values = settings_module.profile_values(settings_module.profile_path(), ["ADDONS"])
    return parse_addons(values.get("ADDONS", ""), check_exists=False)


def vetted_named():
    """The vetted packages this Mac's ADDONS names now."""
    entries = _saved_entries()
    return [name for name in VETTED if _naming(entries, name)]


def choose_vetted(turned_on, turned_off):
    """Puts each vetted package turned on into this Mac's ADDONS and takes each turned off
    out. A package a line already names, from a checkout or at a version, keeps that source
    and gains only the pis no line of it has, so no pi loads it twice."""
    entries = _saved_entries()
    for name in turned_on:
        wanted, lines = _vetted_entry(name), _naming(entries, name)
        if lines:
            lines[0].pis |= wanted.pis.difference(*(entry.pis for entry in lines))
        else:
            entries.append(wanted)
    for name in turned_off:
        gone = _naming(entries, name)
        entries = [entry for entry in entries if entry not in gone]
    settings_module.set_value("ADDONS", "\n".join(map(_line, entries)))


def shown_addons(value, person_dir):
    """The add-ons as `factory settings` shows them, and where the person's own pi differs.

    `value` is the ADDONS value in use, read the way saving a value reads it, without
    asking whether its paths are on this Mac yet. The result holds `addons`, the one list
    (the shipped entries in their order, then this Mac's own) with each add-on's name,
    source, whether it is shipped and its marks for the Managers, the Runs and the
    person's own pi (the pis the list names for it, whether or not this Mac has a bridge's
    program, which only `package_sources` asks) and `differences`: an add-on
    the list marks for the person's pi that his pi does not load (`missing`, in list
    order), then something his pi loads that no add-on marked for it is (`extra`). A Mac
    with no pi folder at `person_dir` has no differences, and neither has one where his
    settings file cannot be read as JSON, which `person_settings_unreadable` says."""
    entries = merged_entries(parse_addons(value, check_exists=False))
    addons = [
        {
            "name": entry.full_name,
            "source": entry.source,
            "shipped": entry.shipped,
            "managers": "managers" in entry.pis,
            "runs": "runs" in entry.pis,
            "person": "person" in entry.pis,
        }
        for entry in entries
    ]
    loaded, unreadable = _person_loads(person_dir)
    differences = []
    if os.path.isdir(person_dir) and not unreadable:
        marked = [entry for entry in entries if "person" in entry.pis]
        differences = [
            {"kind": kind, "name": entry.full_name, "source": entry.source}
            for kind, these, those in (("missing", marked, loaded), ("extra", loaded, marked))
            for entry in these
            if not any(_same_addon(entry, other) for other in those)
        ]
    return {"addons": addons, "differences": differences, "person_settings_unreadable": unreadable}


def write_packages(settings_path, sources):
    """One pi folder's settings package list, written from the one list. A file already
    holding exactly that list is left byte for byte, so a second install changes
    nothing."""
    try:
        with open(settings_path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    if data.get("packages") == sources:
        return
    data["packages"] = sources
    with open(settings_path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(data, indent=2))
        handle.write("\n")


def _addons_in(values):
    """The ADDONS entries in a Profile's values, validated as an install reads them:
    a bad line refuses here, before any folder is changed."""
    return parse_addons(values.get("ADDONS", ""), check_exists=True)


def _profile_entries(profile):
    """This Mac's ADDONS entries, from its Profile."""
    return _addons_in(settings_module.profile_values(profile, ["ADDONS"]))


def saved_parts(profile):
    """PARTS as the Profile writes it, for the guided setup step that edits the list.

    That step keeps names it does not offer and its own saved `none` apart from the empty
    line nobody has chosen from, so it reads the lines as written through the settings
    module, which sources the Profile and words any refusal, rather than the resolved
    value install acts on."""
    return settings_module.profile_values(profile, ["PARTS"]).get("PARTS", "")


def main(argv):
    parser = argparse.ArgumentParser(prog="factory_core.addons")
    commands = parser.add_subparsers(dest="command", required=True)

    carry = commands.add_parser("carry")
    carry.add_argument("--profile", required=True)
    carry.add_argument("--person-dir", required=True)

    packages = commands.add_parser("packages")
    packages.add_argument("--profile", required=True)
    packages.add_argument("--pi", choices=("managers", "runs"), required=True)
    packages.add_argument("--only", choices=("shipped", "extra", "all"), required=True)
    packages.add_argument("--claude", action="store_true")
    packages.add_argument("--agy", action="store_true")

    extensions = commands.add_parser("extensions")
    extensions.add_argument("--profile", required=True)
    extensions.add_argument("--pi", choices=("managers", "runs"), required=True)

    source = commands.add_parser("source")
    source.add_argument("name")

    write = commands.add_parser("write-packages")
    write.add_argument("settings")
    write.add_argument("--profile", required=True)
    write.add_argument("--pi", choices=("managers", "runs"), required=True)
    write.add_argument("--claude", action="store_true")
    write.add_argument("--agy", action="store_true")

    commands.add_parser("parts")
    commands.add_parser("default-parts")
    commands.add_parser("apps")

    saved = commands.add_parser("saved-parts")
    saved.add_argument("--profile", required=True)

    vetted = commands.add_parser("vetted")
    vetted.add_argument("--named", action="store_true")

    choose = commands.add_parser("choose")
    choose.add_argument("--on", action="append", default=[], choices=VETTED)
    choose.add_argument("--off", action="append", default=[], choices=VETTED)

    args = parser.parse_args(argv)
    conditions = {"claude": getattr(args, "claude", False), "agy": getattr(args, "agy", False)}
    try:
        if args.command == "carry":
            for note in carry_over(args.profile, args.person_dir):
                print(note, file=sys.stderr)
        elif args.command == "packages":
            entries = merged_entries(_profile_entries(args.profile))
            for source_text in package_sources(entries, args.pi, conditions, args.only):
                print(source_text)
        elif args.command == "extensions":
            entries = merged_entries(_profile_entries(args.profile))
            for path in extension_paths(entries, args.pi):
                print(path)
        elif args.command == "source":
            print(shipped_source(args.name))
        elif args.command == "write-packages":
            entries = merged_entries(_profile_entries(args.profile))
            write_packages(args.settings, package_sources(entries, args.pi, conditions, "all"))
        elif args.command == "parts":
            print(*offered_parts())
        elif args.command == "default-parts":
            print(*default_parts())
        elif args.command == "apps":
            print(*(f"{page['app_part']}={page['job']}" for page in bars.app_pages()))
        elif args.command == "saved-parts":
            print(saved_parts(args.profile), end="")
        elif args.command == "vetted":
            print(*(vetted_named() if args.named else VETTED))
        elif args.command == "choose":
            choose_vetted(args.on, args.off)
    except BadAddons as error:
        if error.line is not None:
            print(f"error: ADDONS line '{error.line}' {error.reason}", flush=True)
        else:
            print(f"error: {error.reason}", flush=True)
        return 1
    except settings_module.Refused as error:
        print(f"error: {error}", flush=True)
        return 1
    except OSError as error:
        print(f"error: {error.strerror or error}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
