"""Looking things up through the door: one project, Epic or Bead in full, a search over every
project's Beads and lessons, what happened since the assistant last asked, and what the models cost.

Each function gathers facts through the Factory's own readers and adds no second reader of any of
them: a project's Beads through state.read_exports (the grouped, signature-kept export read
state.py shares), one Bead in the shape bd show gives it — comments included — through
reads.bd_json, lessons through `bd memories`, news through news.py's since_last_checked under the
assistant's own reader (state.READER), costs through record.costs_data, the one reading behind
`factory costs`. The project list is read fresh on every call (state.project_groups), so a project
added since the server started is found with nothing to keep up. Leaving the Mac (dropping owner
fields, blanking secrets, stamping) is leaving.leave's, as in state.py; the `read_at` each answer
carries here starts at the oldest reading its facts came from — for a search, every project's;
for a lookup, only the one project's export and the bd show made for the call.

A part that could not be read is named in `unreadable` (leaving.unreadable's one shape) and left
out, never shown as empty or as holding nothing: a project whose Beads cannot be read is named
beside the readable projects' answers, and its lessons are still asked for and named where they
could not be read too. A long answer comes in parts: search hits, cost rows and lookup children
25 at a time, lookup comments 25 at a time and within 8,000 characters of text, each part naming
`total` (where the answer counts its whole) and, where a next part stands, the offset that asks
for it (`next_offset`, for children `next_children_offset`). News is handed over a part at a
time with no offset to follow: each asking gives the next part of what is still unseen and moves
the assistant's bookmark past exactly what it handed over (news.mark_seen), so every event comes
once however asking stops and starts, and `remaining` says how many still stand.
"""
import math
from concurrent.futures import ThreadPoolExecutor

from factory_core import asks as asks_mod
from factory_core import news as news_mod
from factory_core import record as record_mod
from factory_core.door.leaving import read_moment, unreadable
from factory_core.door.state import READER, kept_event, project_groups, read_exports
from factory_core.projects import PARALLEL_LIMIT, project_name, roots_among
from factory_core.reads import bd_json

# How many hits, rows, children or (with PAGE_CHARS) blocks of text one part of an answer carries.
PAGE_SIZE = 25

# How much text a part carries: a file part and a searched line are cut at it, while a lookup's
# first comment in a part always stands whole however long it runs (see _page_comments).
PAGE_CHARS = 8000


def paged(items, offset):
    """(items from `offset`, at most PAGE_SIZE of them, and the offset of the next part or None)."""
    start = max(0, offset)
    following = start + PAGE_SIZE
    return items[start:following], following if following < len(items) else None


def _page_comments(comments, offset):
    """One part of a Bead's comments: at most PAGE_SIZE of them and PAGE_CHARS of text, and the next offset or None.

    A Bead's comments can be long enough that 25 of them are a part no client should have to take
    whole; the first comment of a part always stands in it, however long it runs.
    """
    start = max(0, offset)
    page, chars = [], 0
    for comment in comments[start:]:
        size = len(comment.get("text", "")) if isinstance(comment, dict) else len(str(comment))
        if page and (len(page) >= PAGE_SIZE or chars + size > PAGE_CHARS):
            break
        page.append(comment)
        chars += size
    following = start + len(page)
    return page, following if following < len(comments) else None


def _all_exports(limits):
    """Every project's exported Beads through state.project_groups and state.read_exports.

    Returns (reads, parts, oldest): reads maps each project reader to (its Beads or None, the
    moment their reading started), parts names the project list itself unreadable, a listed folder
    that is gone, and each project whose Beads could not be read, and oldest is the start of the
    oldest reading among them.
    """
    _groups, readers, parts, _problem = project_groups(limits)
    exports = read_exports(readers, limits)
    reads = {reader: (rows, taken_at) for reader, (rows, taken_at, _cut_off) in exports.items()}
    for reader, (rows, _taken_at) in reads.items():
        if rows is None:
            parts.append(unreadable("beads", f"{project_name(reader)}: its Beads could not be read"))
    oldest = read_moment()
    for rows, taken_at in reads.values():
        if rows is not None and taken_at < oldest:
            oldest = taken_at
    return reads, parts, oldest


def _parent_of(bead):
    """The Bead above this one, from its exported dependencies; None where it has none that stand."""
    for dependency in bead.get("dependencies") or []:
        if isinstance(dependency, dict) and dependency.get("type") == "parent-child":
            return dependency.get("depends_on_id")
    return None


def _brief(bead, by_id):
    """One Bead as a lookup names it beside another: its identity fields, and each dependency so.

    A dependency bd show expands carries that Bead's whole description — an Epic's Spec, tens of
    thousands of characters — where its identity is what a reader of this answer needs of it; the
    Bead itself can be looked up for the rest.
    """
    entry = {field: bead[field] for field in ("id", "title", "status", "issue_type", "priority") if field in bead}
    for dependency in bead.get("dependencies") or []:
        if not isinstance(dependency, dict):
            continue
        dep_id = dependency.get("id") or dependency.get("depends_on_id")
        known = by_id.get(dep_id) or {}
        brief = {"id": dep_id, "dependency_type": dependency.get("dependency_type") or dependency.get("type")}
        for field in ("title", "status", "issue_type", "priority"):
            if dependency.get(field) is not None:
                brief[field] = dependency[field]
            elif known.get(field) is not None:
                brief[field] = known[field]
        entry.setdefault("dependencies", []).append(brief)
    return entry


def _texts(bead):
    """Every text a Bead holds its words in: id, title, description, design, acceptance criteria,
    notes, close reason and labels, and each comment's text."""
    texts = [bead.get(field) for field in ("id", "title", "description", "design", "acceptance_criteria", "notes", "close_reason")]
    labels = bead.get("labels") or []
    if labels:
        texts.append(" ".join(str(label) for label in labels))
    texts += [comment.get("text") for comment in bead.get("comments") or [] if isinstance(comment, dict)]
    return [text.casefold() for text in texts if isinstance(text, str)]


def _holds(bead, words):
    """Whether every word stands somewhere in the Bead (see _texts), case drawn off."""
    texts = _texts(bead)
    return all(any(word in text for text in texts) for word in words)


def lookup(target, offset=0, children_offset=0):
    """One project by name, or one Epic or Bead by id, in full with its comments.

    The Bead stands as `bd show --json --include-comments` gives it, with each dependency named
    briefly beside it, its comments in a part (`comment_count` says how many there are in all,
    `next_offset` where the next part starts), and the Beads under it — its children — named
    briefly in a part of their own (`next_children_offset` where theirs continues). A project is
    named by its folder's name and looked up through its root Bead. Where bd show cannot read a
    Bead the export already read stands in its place and the part is named in `unreadable`; where
    no project holds the id or the name, `found` is false, and where none that could be read holds
    it but some could not be read, `found` is left out beside their names. The stamp is the start
    of the oldest reading this answer's facts came from: the found project's export, and the bd
    show made for the call where it answered.
    """
    limits = asks_mod.mac_wide_limits()
    reads, parts, oldest = _all_exports(limits)
    found_reader, found_row = None, None
    for reader, (rows, _taken_at) in reads.items():
        if rows:
            match = next((bead for bead in rows if bead.get("id") == target), None)
            if match is not None:
                found_reader, found_row = reader, match
                break
    if found_row is None:
        for reader, (rows, _taken_at) in reads.items():
            if rows and project_name(reader) == target:
                roots = roots_among(rows)
                if roots:
                    found_reader, found_row = reader, roots[0]
                break
    facts = {"id": target}
    if found_row is not None:
        rows = reads[found_reader][0] or []
        by_id = {bead.get("id"): bead for bead in rows}
        show_started = read_moment()
        shown = bd_json(
            "-C", found_reader, "show", found_row["id"], "--json", "--include-comments",
            limits=limits.for_parallel_project(),
        )
        bead = shown[0] if isinstance(shown, list) and len(shown) == 1 and isinstance(shown[0], dict) else None
        if bead is None:
            parts.append(unreadable("lookup", f"{project_name(found_reader)}: bd show could not read {found_row['id']}"))
            bead = dict(found_row)
            oldest = reads[found_reader][1]
        else:
            oldest = min(reads[found_reader][1], show_started)
        comments = bead.pop("comments", None)
        if not isinstance(comments, list):
            comments = []
        brief = dict(bead)
        if isinstance(bead.get("dependencies"), list):
            brief["dependencies"] = _brief(bead, by_id).get("dependencies", [])
        children = [_brief(child, by_id) for child in rows if _parent_of(child) == found_row["id"]]
        page, following = _page_comments(comments, offset)
        child_page, child_following = paged(children, children_offset)
        facts = {
            "id": found_row["id"],
            "found": True,
            "project": project_name(found_reader),
            "bead": brief,
            "comments": page,
            "comment_count": len(comments),
            "children": child_page,
            "children_total": len(children),
        }
        if following is not None:
            facts["next_offset"] = following
        if child_following is not None:
            facts["next_children_offset"] = child_following
        if parts:
            facts["unreadable"] = parts
        facts["read_at"] = oldest
        return facts
    if parts:
        facts["unreadable"] = parts
    else:
        facts["found"] = False
    facts["read_at"] = oldest
    return facts


def search(query, offset=0):
    """The Beads and lessons holding the words, across every project on this Mac, in one part.

    Every word of the query must stand somewhere: in a Bead, in any text _texts names (its id,
    title, description, design, acceptance criteria, notes, close reason, labels or comments); in
    a lesson, in its key or text. Each hit names its project and, for a Bead, its id and title,
    for a lesson its key and text. Projects come in the order the Mac's project list names them,
    Beads as their project holds them, lessons by key. A project's lessons are asked for whether
    or not its Beads could be read, and named in `unreadable` where they could not.
    """
    limits = asks_mod.mac_wide_limits()
    reads, parts, oldest = _all_exports(limits)
    hits = []
    words = [word.casefold() for word in query.split()]
    if words:
        def read_lessons(reader):
            try:
                return reader, bd_json("-C", reader, "memories", "--json", limits=limits.for_parallel_project())
            except Exception:
                return reader, None

        lesson_reads = {}
        if reads:
            with ThreadPoolExecutor(max_workers=min(PARALLEL_LIMIT, len(reads))) as pool:
                lesson_reads = dict(pool.map(read_lessons, reads))
        for reader, (rows, _taken_at) in reads.items():
            project = project_name(reader)
            for bead in rows or []:
                if _holds(bead, words):
                    hits.append({
                        "kind": "bead", "project": project, "id": bead.get("id"), "title": bead.get("title"),
                        "issue_type": bead.get("issue_type"), "status": bead.get("status"),
                    })
            lessons = lesson_reads.get(reader)
            if not isinstance(lessons, dict):
                parts.append(unreadable("lessons", f"{project}: its lessons could not be read"))
            else:
                for key, text in sorted(lessons.items()):
                    if key == "schema_version" or not isinstance(text, str):
                        continue
                    held = f"{key} {text}".casefold()
                    if all(word in held for word in words):
                        hits.append({"kind": "lesson", "project": project, "key": key, "text": text})
    page, following = paged(hits, offset)
    facts = {"query": query, "hits": page, "total": len(hits)}
    if following is not None:
        facts["next_offset"] = following
    if parts:
        facts["unreadable"] = parts
    facts["read_at"] = oldest
    return facts


def news():
    """The next part of what happened since the assistant last asked, oldest first, each event once.

    The bookmark (state.READER, its own beside the person's) moves past exactly the events this
    part hands over, so asking again continues where this asking stopped however the asking stops
    and starts, and an event arriving meanwhile is not marked seen unseen. `remaining` says how
    many unseen events still stand after this part. An unreadable feed is named in `unreadable`
    and no events stand in its place.
    """
    started = read_moment()
    facts = {}
    events, problem = news_mod.since_last_checked(READER, peek=True)
    if problem is not None:
        facts["unreadable"] = [unreadable("news", problem)]
    else:
        kept = [kept_event(event) for event in events]
        page = kept[:PAGE_SIZE]
        facts["events"] = page
        facts["remaining"] = len(kept) - len(page)
        if page:
            try:
                news_mod.mark_seen(READER, page[-1]["at"])
            except (KeyError, OSError) as error:
                facts["unreadable"] = [unreadable("news", f"its bookmark could not be moved: {error}")]
    facts["read_at"] = started
    return facts


def costs(days=7.0, offset=0):
    """What the model calls of the last `days` came to, by login and Epic, as `factory costs` lists them, in one part.

    `total` counts every row for the span; `next_offset` where the next part of rows starts.
    """
    started = read_moment()
    facts = {}
    if isinstance(days, bool) or not isinstance(days, (int, float)) or not math.isfinite(days) or days <= 0:
        facts["unreadable"] = [unreadable("costs", "days must be a positive number of days")]
    else:
        try:
            data = record_mod.costs_data(float(days), ["login", "epic"])
            page, following = paged(data["rows"], offset)
            facts.update({"days": data["days"], "by": data["by"], "rows": page, "total": len(data["rows"])})
            if following is not None:
                facts["next_offset"] = following
        except Exception as error:  # a reader that raises has not answered; name it
            facts["unreadable"] = [unreadable("costs", f"{type(error).__name__}: {error}")]
    facts["read_at"] = started
    return facts
