"""The person's files, read through the door: listing, reading and searching the home folder.

Three facts-gathering functions — `list_files`, `read_file` and `search_files` — know nothing of
the web server, as lookups.py's do; server.py's tools carry their answers through leaving.leave,
the one place facts leave this Mac. A file's text is blanked whole before it is cut or searched:
reading takes the whole text, blanks it once with leaving.blank (the one blanking leaving.leave
applies to every string), and cuts the blanked text into parts of 8,000 characters, so no cut can
strip a secret of the context its detector needs and no tool here has to know where a secret
stands. Positions (`offset`, `next_offset`, a search hit's `character_offset`) count in the
blanked text. The blanked text of the last few files read is kept in memory, by path, size and
time of change, so the next part of a file comes at once instead of blanking it again. Nothing
here writes a file: folders are listed, files are only opened for reading, and a search only
reads.

Paths are home-relative (`notes/todo.txt`, or empty for the home folder itself); a path under the
home folder written in full is read the same way. Left out is one list, standing at the top of
this program below: the system's Library folder and the places that hold only secrets (ssh, gpg
and cloud credentials, environment files, provider logins and browser profiles). A path into one
of those places, a path that climbs out of the home folder, and a link that leads to either are
refused and named in `unreadable` (leaving.unreadable's one shape), beside no entries, no content
and no hits from them. A link to a place inside the scope is followed; a link met while searching
is not followed at all. Everything else in the home folder is open. When macOS has not allowed
access to a folder such as Documents, the part that could not be read says so and how the person
allows it.

A long answer comes in parts, as the door's other tools answer in parts: a listing and a search
25 entries or hits at a time (`next_offset` where the next part starts; a search that looked
everywhere also says `total`, how many hits there are in all), and a file read 8,000 characters
at a time — a part may end inside a word, and the parts joined in order give the file's text with
its secrets blanked. A file that is not text (a zero byte near its start) or is over 20 MB is
named with its size instead of being sent; a text file whose characters are not UTF-8 is read all
the same, with those characters replaced. A search finds files by name as well as by the lines
holding every word of the query: name hits come first, then line hits, files changed last before
older ones in each. It stops when a part of 25 hits is full, or after 20 seconds (a test may
shorten that through FACTORY_DOOR_SEARCH_TIMEOUT_SECONDS, as control.py's waits are shortened),
and then says it did not look everywhere and that naming a folder narrows it. It passes over
hidden folders and node_modules unless the path asked for lies in one, and says so in its answer.
The text of a text file over 20 MB is not searched, and the answer says how many such files stood
in the place searched — or, where the time limit cut the walk short, how many it had already
met — and names up to three of them, those changed last; a file over 20 MB that
shows itself as not text by a zero byte near its start is not counted, so the many films and models
a home folder holds are not named. A part that could not be read is named in `unreadable` and
left out, never shown as empty.
"""
import os
import re
import stat as stat_mode
import threading
import time
from collections import OrderedDict

from factory_core.door import leaving
from factory_core.door.leaving import read_moment, unreadable
from factory_core.door.lookups import PAGE_CHARS, PAGE_SIZE, paged
from factory_core.reads import _deadline_seconds_from_env

# The places in the home folder the file tools never open, list, read or search, each by its path
# from the home folder: the system's Library folder first — browser profiles and provider logins
# kept under Library/Application Support stand inside it — then ssh, gpg, the cloud credentials,
# provider logins kept in their own folders or files, and browser profiles kept outside Library.
EXCLUDED_PLACES = [
    "Library",
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".config/gcloud",
    ".kube",
    ".config/gh",
    ".config/code-server",
    ".docker/config.json",
    ".mozilla",
    ".config/google-chrome",
    ".config/chromium",
    ".config/BraveSoftware",
    ".agent-browser-profiles",
    ".config/gmail",
    ".config/gspread",
]

# The places above grouped by their first part, so checking a path only tests the places that
# could stand at its top (most paths in a home-walk stand under none of them).
_PLACES_BY_FIRST = {}
for _place in EXCLUDED_PLACES:
    _PLACES_BY_FIRST.setdefault(_place.casefold().split("/")[0], []).append(_place)
_EXCLUDED_PLACE_SET = {place.casefold() for place in EXCLUDED_PLACES}

# Files that hold only secrets wherever they stand, by name at any depth: environment files
# (.envrc here; `<name>.env` and `.env.<anything>` are matched in _listed_name), the provider login
# stores auth.json and credential-key, adbkey, and the older per-tool login files.
EXCLUDED_NAMES = {
    ".envrc",
    "auth.json",
    "credential-key",
    "adbkey",
    ".npmrc",
    ".pypirc",
    ".netrc",
}
ENVIRONMENT_PREFIX = ".env"

# The whole words that make a file's name a secret's name, singular and plural: a file whose name
# holds one of them whole is left out (see _excluded), unless its ending is that of program code,
# a web page or a Markdown document, such as token.ts or tokens.md.
SECRET_WORDS = {
    "token",
    "tokens",
    "secret",
    "secrets",
    "credential",
    "credentials",
    "password",
    "passwords",
    "passwd",
    "passwds",
}
CODE_ENDINGS = {
    ".py", ".pyi", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte",
    ".rs", ".go", ".java", ".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".cs",
    ".rb", ".php", ".swift", ".kt", ".kts", ".scala", ".sh", ".bash", ".zsh",
    ".pl", ".pm", ".lua", ".r", ".jl", ".ex", ".exs", ".erl", ".clj", ".hs",
    ".ml", ".fs", ".dart", ".groovy", ".ps1",
    ".sql", ".map",
    ".html", ".htm", ".xhtml", ".css", ".scss", ".sass", ".less",
    ".md", ".markdown", ".mdx",
}

# A file over this size is named with its size instead of being sent (and its text is not
# searched): blanking a whole text is the work, and no part of a larger file is worth its cost.
MAX_TEXT_SIZE = 20 * 1024 * 1024

# How many bytes at a file's start say whether it is text: a zero byte among them means it is not.
TEXT_SNIFF_BYTES = 8192

# How long one search looks before it stops and says it did not look everywhere.
SEARCH_TIMEOUT_SECONDS = 20

# How many files' blanked texts the last-few cache keeps, so the next part of a file being read
# (or searched again) comes without blanking it whole a second time.
BLANKED_KEEP = 4
_blanked_cache = OrderedDict()
_blanked_cache_lock = threading.Lock()


def _home():
    """The home folder, its links resolved: the folder every path is read inside."""
    return os.path.realpath(os.path.expanduser("~"))


def _shown(relative):
    """A home-relative path as an answer shows it: `.` for the home folder itself."""
    return "." if relative in ("", ".") else relative.replace(os.sep, "/")


def _name_words(name):
    """The whole words in a file or folder name, case drawn off.

    A word ends at a dot, a dash, an underscore or any other non-letter, at a capital letter
    (`myToken` holds `token`, `tokenizer` does not), or at the name's own ends.
    """
    words = set()
    for chunk in re.split(r"[^A-Za-z0-9]+", name):
        for piece in re.findall(r"[A-Z]+(?=[A-Z][a-z]|$|[0-9])|[A-Z]?[a-z]+|[0-9]+", chunk):
            words.add(piece.casefold())
    return words


def _ending(name):
    """A file name's ending (its last dot and what follows, case drawn off), or '' where it has none."""
    at = name.rfind(".")
    return name[at:].casefold() if at > 0 else ""


def _listed_name(folded_part):
    """Whether one name part is a listed name at any depth: an environment file or an exact secret store."""
    return (
        folded_part in EXCLUDED_NAMES
        or folded_part == ENVIRONMENT_PREFIX
        or folded_part.startswith(ENVIRONMENT_PREFIX + ".")
        or folded_part.endswith(ENVIRONMENT_PREFIX)
    )


def _file_name_excluded(folded_name, name):
    """Whether one file name (case drawn off beside it as written) is left out by its own name alone."""
    if _listed_name(folded_name) or folded_name.endswith(".key"):
        return True
    # Only a name holding a secret word as a substring can hold one whole: the common
    # case (no such substring) skips the word splitting a walk would otherwise pay for
    # on every file it meets.
    return (
        any(word in folded_name for word in ("token", "secret", "credential", "password", "passwd"))
        and bool(_name_words(name) & SECRET_WORDS)
        and _ending(name) not in CODE_ENDINGS
    )


def _excluded(relative, is_directory=False):
    """Whether a home-relative path stands in a place the file tools never open (see the list above).

    `is_directory` says whether the path's last part is a folder: a folder is left out only where
    its whole name, a leading dot aside, is one of SECRET_WORDS, while a file is left out where
    its name holds one of those words whole, unless its ending is program code, a web page or a
    Markdown document. Folders the path passes through are judged as folders either way.
    """
    if relative in ("", "."):
        return False
    # Case drawn off: a Mac's home folder is usually case-insensitive, so LIBRARY and Library are
    # the one place there, and the list above must refuse both spellings.
    parts = relative.split(os.sep)
    folded_parts = [part.casefold() for part in parts]
    folded = os.sep.join(folded_parts)
    if any(folded == place.casefold() or folded.startswith(place.casefold() + os.sep) for place in _PLACES_BY_FIRST.get(folded_parts[0], ())):
        return True
    for index, (part, folded_part) in enumerate(zip(parts, folded_parts)):
        last = index == len(parts) - 1
        if last and not is_directory:
            if _file_name_excluded(folded_part, part):
                return True
            continue
        if _listed_name(folded_part):
            return True
        folder_name = folded_part[1:] if folded_part.startswith(".") else folded_part
        if folder_name in SECRET_WORDS:
            return True
    return False


def _inside(candidate, home):
    """Whether a resolved path is the home folder or stands inside it."""
    return candidate == home or candidate.startswith(home + os.sep)


def _relative_to(where, home):
    """A path under the home folder as home-relative, by slicing where it stands under it."""
    prefix = home + os.sep
    return where[len(prefix):] if where.startswith(prefix) else os.path.relpath(where, home)


def _permission(display, error):
    """The unreadable detail for a path macOS would not let the door read, with how the person allows it."""
    return (
        f"macOS has not allowed access to {display} ({error.strerror or error}). "
        "Allow it in System Settings > Privacy & Security: turn on Files and Folders for the program "
        "that runs the assistant door, or add that program under Full Disk Access there, then ask again"
    )


def _resolve(given):
    """One requested path resolved inside the home folder, or the refusal naming why it was refused.

    Returns (candidate, shown, problem): candidate is the resolved path to open, shown is the
    home-relative path answers carry, and problem is None where the path stands. A path that
    climbs out of the home folder is refused by its spelling, a path in an excluded place by the
    list at the top of this program, and a link — in the path itself or in a folder it passes
    through — by where it lands: outside the home folder, or in an excluded place.
    """
    home = _home()
    asked = "" if given is None else str(given)
    if asked.strip() in ("", ".", "~"):
        return home, ".", None
    if "\0" in asked:
        return None, asked, "refused: a path cannot hold that character, so it is not a path the file tools can open"
    expanded = os.path.expanduser(asked)
    candidate = os.path.normpath(expanded) if os.path.isabs(expanded) else os.path.normpath(os.path.join(home, expanded))
    if not _inside(candidate, home):
        return None, asked, f"refused: {asked} is outside the home folder, so the file tools never open it"
    relative = os.path.relpath(candidate, home)
    shown = _shown(relative)
    if _excluded(relative, os.path.isdir(candidate)):
        return None, shown, f"refused: {shown} is in a place the file tools never open"
    resolved = os.path.realpath(candidate)
    if not _inside(resolved, home):
        return None, shown, f"refused: {shown} is a link that leads outside the home folder"
    if _excluded(os.path.relpath(resolved, home), os.path.isdir(resolved)):
        return None, shown, f"refused: {shown} is a link that leads to a place the file tools never open"
    return resolved, shown, None


def _refusal(shown, problem, started):
    """One refused or unreadable file answer: its path, the named part, and the time the reading started.

    Nothing else stands in it: no empty list, no zero and no `found` false, because what was not
    read is not known to be empty or absent.
    """
    return {"path": shown, "unreadable": [unreadable("files", problem)], "read_at": started}


def _stat_problem(candidate, shown, missing):
    """Why a candidate cannot be stat'ed, or None where it stands.

    `os.path.exists` answers false for a path macOS would not let the door stat as readily as for
    one that is not there, so a missing path and a not-allowed one are told apart here, by the
    error the stat itself raises.
    """
    try:
        os.stat(candidate)
    except FileNotFoundError:
        return missing
    except PermissionError as error:
        return _permission(shown, error)
    except OSError as error:
        return f"{shown} could not be read: {error.strerror or error}"
    return None


def list_files(path="", offset=0):
    """One folder of the home folder listed, a part at a time: its entries by name.

    `path` is a folder's home-relative path (empty names the home folder). Each entry names its
    name, home-relative path and kind — file (with its size in bytes), directory, link or other —
    sorted by name, entries in excluded places left out. A folder that is refused, missing, a
    file or not allowed by macOS is named in `unreadable` and no entries stand in its place.
    """
    started = read_moment()
    candidate, shown, problem = _resolve(path)
    if problem is not None:
        return _refusal(shown, problem, started)
    problem = _stat_problem(candidate, shown, f"{shown}: there is no such folder in the home folder")
    if problem is not None:
        return _refusal(shown, problem, started)
    if not os.path.isdir(candidate):
        return _refusal(shown, f"{shown} is a file, not a folder, so it cannot be listed", started)
    try:
        names = sorted(entry.name for entry in os.scandir(candidate))
    except PermissionError as error:
        return _refusal(shown, _permission(shown, error), started)
    except OSError as error:
        return _refusal(shown, f"{shown} could not be listed: {error.strerror or error}", started)
    entries, parts, home = [], [], _home()
    for name in names:
        relative = name if shown == "." else f"{shown}/{name}"
        where = os.path.join(candidate, name)
        if _excluded(relative.replace("/", os.sep), os.path.isdir(where)):
            continue
        # Exclusion is judged where the entry really is, not by the path it was listed through:
        # listing through a link to a folder shows that folder's entries, and an excluded place
        # reached that way (or a link out of the home folder) is left out by its real path.
        real = os.path.realpath(where)
        if not _inside(real, home) or _excluded(os.path.relpath(real, home), os.path.isdir(real)):
            continue
        try:
            if os.path.islink(where):
                entry = {"name": name, "path": relative, "kind": "link"}
            elif os.path.isdir(where):
                entry = {"name": name, "path": relative, "kind": "directory"}
            elif os.path.isfile(where):
                entry = {"name": name, "path": relative, "kind": "file", "size": os.lstat(where).st_size}
            else:
                entry = {"name": name, "path": relative, "kind": "other"}
        except PermissionError as error:
            parts.append(unreadable("files", _permission(relative, error)))
            continue
        except OSError as error:
            parts.append(unreadable("files", f"{relative} could not be read: {error.strerror or error}"))
            continue
        entries.append(entry)
    page, following = paged(entries, offset)
    facts = {"path": shown, "entries": page, "total": len(entries)}
    if following is not None:
        facts["next_offset"] = following
    if parts:
        facts["unreadable"] = parts
    facts["read_at"] = started
    return facts


def _blanked_text(candidate):
    """One file's blanked text and whether a private key block in it never closes, or (None, False) where it is not text.

    The whole file is read, decoded with its non-UTF-8 characters replaced, and blanked once with
    leaving.blank; a zero byte near its start means it is not text. The result is kept in the
    last-few cache by path, size and time of change, so a later part (or a search) of the same
    file comes from memory while the file stands as it stood.
    """
    info = os.stat(candidate)
    key = (candidate, info.st_size, info.st_mtime_ns)
    with _blanked_cache_lock:
        kept = _blanked_cache.get(key)
        if kept is not None:
            _blanked_cache.move_to_end(key)
            return kept
    with open(candidate, "rb") as handle:
        data = handle.read()
    if b"\0" in data[:TEXT_SNIFF_BYTES]:
        return None, False
    text = data.decode("utf-8", errors="replace")
    blanked = leaving.blank(text)
    _spans, inside = leaving.key_block_spans(text)
    kept = (blanked, inside)
    with _blanked_cache_lock:
        _blanked_cache[key] = kept
        _blanked_cache.move_to_end(key)
        while len(_blanked_cache) > BLANKED_KEEP:
            _blanked_cache.popitem(last=False)
    return kept


def read_file(path, offset=0):
    """One file of the home folder read, one part at a time.

    `path` is the file's home-relative path; `offset` is the character position in the file's
    blanked text the part starts at (0 unless named). The part carries `content` — joining the
    parts in order gives the file's text with its secrets blanked, and a part may end inside a
    word — its `size` in bytes and, where more stands, `next_offset`, the character position the
    next part starts at. A file that is not text, or is over 20 MB, is named with its size
    instead of sent. A refused, missing, folder or not-allowed path is named in `unreadable` and
    no content stands in its place.
    """
    started = read_moment()
    candidate, shown, problem = _resolve(path)
    if problem is not None:
        return _refusal(shown, problem, started)
    problem = _stat_problem(candidate, shown, f"{shown}: there is no such file in the home folder")
    if problem is not None:
        return _refusal(shown, problem, started)
    if os.path.isdir(candidate):
        return _refusal(shown, f"{shown} is a folder, not a file, so it cannot be read whole; list it first", started)
    if not os.path.isfile(candidate):
        return _refusal(shown, f"{shown} is not a regular file, so it cannot be read", started)
    try:
        size = os.path.getsize(candidate)
    except PermissionError as error:
        return _refusal(shown, _permission(shown, error), started)
    except OSError as error:
        return _refusal(shown, f"{shown} could not be read: {error.strerror or error}", started)
    binary = {"path": shown, "found": True, "kind": "file", "binary": True, "size": size, "read_at": started}
    if size > MAX_TEXT_SIZE:
        return binary
    try:
        blanked, _unclosed = _blanked_text(candidate)
    except PermissionError as error:
        return _refusal(shown, _permission(shown, error), started)
    except OSError as error:
        return _refusal(shown, f"{shown} could not be read: {error.strerror or error}", started)
    if blanked is None:
        return binary
    wanted = max(0, offset)
    content = blanked[wanted:wanted + PAGE_CHARS]
    facts = {
        "path": shown,
        "found": True,
        "kind": "file",
        "size": size,
        "content": content,
        "offset": wanted,
    }
    following = wanted + len(content)
    if following < len(blanked):
        facts["next_offset"] = following
    facts["read_at"] = started
    return facts


def _starts_as_text(handle):
    """Whether an open file's first TEXT_SNIFF_BYTES hold no zero byte."""
    return b"\0" not in handle.read(TEXT_SNIFF_BYTES)


def _raw_holds(where, shown, words):
    """Whether a file's raw text holds every word: (holds, unreadable part or None).

    The raw text is looked for only to pass over files quickly: a file that holds every word
    somewhere is blanked whole by the caller, and its hits come from the blanked text. A file
    that is not text (a zero byte near its start) holds no word this way.
    """
    seen, wanted = set(), set(words)
    try:
        with open(where, "rb") as handle:
            if not _starts_as_text(handle):
                return False, None
            handle.seek(0)
            for raw in handle:
                folded = raw.decode("utf-8", errors="replace").casefold()
                for word in wanted - seen:
                    if word in folded:
                        seen.add(word)
                if seen == wanted:
                    return True, None
    except PermissionError as error:
        return False, unreadable("files", _permission(shown, error))
    except OSError as error:
        return False, unreadable("files", f"{shown} could not be read: {error.strerror or error}")
    return False, None


def _file_starts_as_text(where, shown):
    """Whether a file starts as text: (starts as text, unreadable part or None).

    The same near-its-start zero byte `_raw_holds` reads a file that is not text by, so a file
    over 20 MB is counted as text not searched only where it starts as text.
    """
    try:
        with open(where, "rb") as handle:
            return _starts_as_text(handle), None
    except PermissionError as error:
        return False, unreadable("files", _permission(shown, error))
    except OSError as error:
        return False, unreadable("files", f"{shown} could not be read: {error.strerror or error}")


def _text_hits(blanked, words, raw_words, shown):
    """The lines of a blanked text holding every word, as hits.

    Each hit names its file's home-relative path, its line number in the blanked text, its line
    and the character position in the blanked text its line starts at. A line longer than a part
    is cut to a window of a part's size round the first match, marked `truncated`, with its
    `character_offset` at the window's start.
    """
    hits, start, number = [], 0, 0
    pattern = re.compile("|".join(re.escape(word) for word in raw_words), re.IGNORECASE) if raw_words else None
    for segment in blanked.split("\n"):
        number += 1
        line = segment[:-1] if segment.endswith("\r") else segment
        if words and all(word in line.casefold() for word in words):
            hit = {"path": shown, "kind": "line", "line_number": number, "line": line, "character_offset": start}
            if len(line) > PAGE_CHARS:
                window_start, window_end = 0, PAGE_CHARS
                match = pattern.search(line) if pattern is not None else None
                if match is not None:
                    window_start = max(0, match.start() - 1000)
                    window_end = min(len(line), max(window_start + PAGE_CHARS, match.end()))
                else:
                    window_end = min(len(line), PAGE_CHARS)
                hit["line"] = line[window_start:window_end]
                hit["character_offset"] = start + window_start
                hit["truncated"] = True
            hits.append(hit)
        start += len(segment) + 1
    return hits


def search_files(query, path="", offset=0):
    """The files of the home folder found by name and the lines holding every word of `query`, a part at a time.

    `path` names the folder (empty: the whole home folder) or the single file searched, each
    home-relative. A file whose name holds every word as part of it stands first as a name hit
    (`kind` name, with its `name`); then the lines holding every word stand as line hits — a
    file matching both ways stands once in each. Their positions count in the blanked text, as
    `read_file`'s do. Files changed last come before older
    ones, names before lines. A part carries 25 hits; asking again with `offset` set to
    `next_offset` continues where it stopped, and a search that looked everywhere names `total`.
    The search stops when the part is full or after 20 seconds, and then says it did not look
    everywhere and that naming a folder narrows it; a full part of name hits offers a next part
    even then, so names matched before the walk was cut short are not dropped. Hidden folders
    and node_modules are passed over unless the path asked for lies in one, and the answer says
    so. Excluded places and links met on the way are never opened — no line and no name from
    them stands in a hit — and a file that is not text holds no line hit, and the text of a
    text file over 20 MB is not searched: the answer says how many such files stood in the
    place searched — or, where the time limit cut the walk short, how many it had already
    met — and names up to three of them, those changed last, leaving out a file over 20 MB
    that is not text. A root that is refused or cannot be read is named in `unreadable`, with
    `hits` and `total` left out; a folder or file inside that could not be read is named there
    beside the hits that could.
    """
    started = read_moment()
    candidate, shown, problem = _resolve(path)
    words = [word.casefold() for word in str(query).split()]
    raw_words = str(query).split()
    facts = {"query": query, "path": shown}
    if problem is not None:
        return {"query": query, **_refusal(shown, problem, started)}
    home = _home()
    parts = []
    problem = _stat_problem(candidate, shown, f"{shown}: there is no such file or folder in the home folder")
    if problem is not None:
        return {"query": query, **_refusal(shown, problem, started)}
    if not words:
        # No words can match nothing: the home folder is not walked to say so.
        facts.update({"hits": [], "total": 0, "read_at": started})
        return facts

    limit = _deadline_seconds_from_env("FACTORY_DOOR_SEARCH_TIMEOUT_SECONDS", SEARCH_TIMEOUT_SECONDS)
    deadline = time.monotonic() + limit
    # Hidden folders and node_modules are passed over unless the path asked for lies in one.
    lies_in_passed_over = shown != "." and any(
        part.startswith(".") or part == "node_modules" for part in shown.split("/")
    )
    pass_over = not lies_in_passed_over
    incomplete, passed_over, walk_incomplete = False, False, False
    # Each candidate: (time of change, size, where it stands, path as shown, its name holds every word).
    candidates = []
    # Text files over 20 MB met on the walk, as (time of change, path as shown): each is peeked
    # at its start as it is met, so a walk the time limit cuts short still counts and names the
    # ones it met, where counting after the walk would meet the spent deadline first.
    oversize = []

    def shown_of(where):
        relative = os.path.relpath(where, candidate)
        return shown if relative == "." else (relative.replace(os.sep, "/") if shown == "." else f"{shown}/{relative.replace(os.sep, '/')}")

    def name_holds(folded_name):
        return all(word in folded_name for word in words)

    def consider(where, shown_path, folded_name):
        # One lstat per file says its kind, size and time of change together: a link met while
        # searching is not followed at all, nor is anything that is not a regular file.
        try:
            info = os.lstat(where)
        except PermissionError as error:
            parts.append(unreadable("files", _permission(shown_path, error)))
            return
        except OSError:
            return
        if not stat_mode.S_ISREG(info.st_mode):
            return
        candidates.append((info.st_mtime_ns, info.st_size, where, shown_path, name_holds(folded_name)))
        if info.st_size > MAX_TEXT_SIZE:
            starts_as_text, part = _file_starts_as_text(where, shown_path)
            if part is not None:
                parts.append(part)
            elif starts_as_text:
                oversize.append((info.st_mtime_ns, shown_path))

    if os.path.isfile(candidate):
        consider(candidate, shown, os.path.basename(candidate).casefold())
    elif os.path.isdir(candidate):
        try:
            os.scandir(candidate).close()
        except PermissionError as error:
            return {"query": query, **_refusal(shown, _permission(shown, error), started)}
        except OSError as error:
            return {"query": query, **_refusal(shown, f"{shown} could not be read: {error.strerror or error}", started)}
        passed_over = pass_over

        def on_error(error):
            where = error.filename or candidate
            try:
                shown_where = _shown(os.path.relpath(where, home))
            except ValueError:
                shown_where = str(where)
            if isinstance(error, PermissionError):
                parts.append(unreadable("files", _permission(shown_where, error)))
            else:
                parts.append(unreadable("files", f"{shown_where} could not be read: {error.strerror or error}"))

        stopped = False
        for dirpath, dirnames, filenames in os.walk(candidate, onerror=on_error, followlinks=False):
            if time.monotonic() > deadline:
                incomplete, walk_incomplete, stopped = True, True, True
                break
            # The folder walked from is resolved to where it really stands and linked folders
            # are not entered, so a folder or file met here stands where its walked path says:
            # exclusion by that path (against the home folder) is exclusion by where it really is.
            kept = []
            for dirname in dirnames:
                where = os.path.join(dirpath, dirname)
                if os.path.islink(where) or _excluded(_relative_to(where, home), True):
                    continue
                if pass_over and (dirname.startswith(".") or dirname == "node_modules"):
                    continue
                kept.append(dirname)
            dirnames[:] = kept
            dir_shown = shown_of(dirpath)
            dir_relative = _relative_to(dirpath, home)
            dir_folded = dir_relative.casefold()
            for filename in filenames:
                if time.monotonic() > deadline:
                    incomplete, walk_incomplete, stopped = True, True, True
                    break
                where = os.path.join(dirpath, filename)
                folded_name = filename.casefold()
                # The folder itself was vetted when it was kept (or by _resolve at the root), so
                # only the file's own name and a place that is a file in this folder can still
                # leave it out; checking the whole path again would repeat the folder's verdict
                # for every file in it.
                full_folded = folded_name if dir_relative == "." else f"{dir_folded}{os.sep}{folded_name}"
                if full_folded in _EXCLUDED_PLACE_SET or _file_name_excluded(folded_name, filename):
                    continue
                consider(where, filename if dir_shown == "." else f"{dir_shown}/{filename}", folded_name)
            if stopped:
                break
    else:
        return {"query": query, **_refusal(shown, f"{shown} is not a file or a folder, so it cannot be searched", started)}

    candidates.sort(key=lambda standing: (-standing[0], standing[3]))
    # Oversize files are stood changed-last first here, as candidates are, so the first three
    # named are those changed last among those met. Where the walk was cut short the count is
    # of those already met only, and says so, rather than standing as the place's whole count.
    oversize.sort(key=lambda standing: (-standing[0], standing[1]))
    if oversize:
        named = ", ".join(standing[1] for standing in oversize[:3])
        if len(oversize) > 3:
            named += f" and {len(oversize) - 3} more"
        met = " already met before the time limit" if walk_incomplete else ""
        if len(oversize) == 1:
            detail = f"1 file over 20 MB{met} was not searched for its text: {named}"
        else:
            detail = f"{len(oversize)} files over 20 MB{met} were not searched for their text: {named}"
        parts.append(unreadable("files", detail))
    name_hits = [
        {"path": standing[3], "kind": "name", "name": os.path.basename(standing[2])}
        for standing in candidates
        if standing[4]
    ]

    start_at = max(0, offset)
    page, total, next_offset = [], None, None
    if len(name_hits) > start_at:
        page = name_hits[start_at:start_at + PAGE_SIZE]
        if len(page) == PAGE_SIZE:
            # Text hits may stand after the names, and names matched before a walk cut short
            # may stand after this page, so a full part offers the next part either way.
            next_offset = start_at + len(page)
            return _search_answer(facts, page, total, next_offset, parts, passed_over, incomplete, limit, started)
        text_skip = 0
    else:
        text_skip = start_at - len(name_hits)

    text_total = 0
    stopped_early = False
    for index, standing in enumerate(candidates):
        if time.monotonic() > deadline:
            incomplete = True
            break
        if standing[1] > MAX_TEXT_SIZE:
            continue
        holds, part = _raw_holds(standing[2], standing[3], words)
        if part is not None:
            parts.append(part)
            continue
        if not holds:
            continue
        try:
            blanked, unclosed = _blanked_text(standing[2])
        except PermissionError as error:
            parts.append(unreadable("files", _permission(standing[3], error)))
            continue
        except OSError as error:
            parts.append(unreadable("files", f"{standing[3]} could not be read: {error.strerror or error}"))
            continue
        if blanked is None:
            continue
        if unclosed:
            parts.append(unreadable(
                "files",
                f"{standing[3]}: a private key block in it never closes, so the text inside it stands blanked, not as written",
            ))
        found = _text_hits(blanked, words, raw_words, standing[3])
        consumed = 0
        for hit in found:
            text_total += 1
            consumed += 1
            if text_skip > 0:
                text_skip -= 1
                continue
            page.append(hit)
            if len(page) >= PAGE_SIZE:
                break
        if len(page) >= PAGE_SIZE:
            stopped_early = consumed < len(found) or index < len(candidates) - 1
            break

    if incomplete:
        total = None
    elif stopped_early:
        next_offset = start_at + len(page)
    else:
        total = len(name_hits) + text_total
    return _search_answer(facts, page, total, next_offset, parts, passed_over, incomplete, limit, started)


def _search_answer(facts, page, total, next_offset, parts, passed_over, incomplete, limit, started):
    """One search part with its naming of what was passed over or not looked at, in the one shape."""
    named = list(parts)
    if passed_over:
        named.append(unreadable(
            "files",
            "hidden folders and node_modules were passed over, so files in them were not searched; name a folder in one to search it",
        ))
    if incomplete:
        named.append(unreadable(
            "files",
            f"search did not look everywhere: it reached its {limit:g}-second time limit, so files it had not looked at may hold a hit; naming a folder narrows it",
        ))
    facts.update({"hits": page})
    if total is not None:
        facts["total"] = total
    if next_offset is not None:
        facts["next_offset"] = next_offset
    if named:
        facts["unreadable"] = named
    facts["read_at"] = started
    return facts
