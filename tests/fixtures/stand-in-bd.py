#!/usr/bin/env -S python3 -E -S
"""A stand-in for bd that keeps a project's Beads in <repo>/.beads/stand-in.json, for tests.

It answers the calls the Factory and its tests make, in bd's own shapes, and refuses any other call or
option. tests/stand-in-bd.test.ts makes each of those calls on the real bd too and compares the answers,
so a call or an option added here is added there. Four things are not as in bd: a list comes in the
order the Beads were made, `show` without --json prints bd's heading, DESCRIPTION and COMMENTS unwrapped
and padded with blanks as bd pads them, `init` writes its files with one line each and hangs no git hooks,
and a Bead a test wrote into the store may name in `waits_for` the Beads that must close before it is ready.

It changes a Dolt manifest on every write, as bd does. Called in one repo for another with -C, its lists
come back empty, as bd's do where the caller's repo has the contributor role and the project routes
contributors to a store of their own. A linked worktree's Beads are its main checkout's. A folder with
the file `.beads/broken` answers as a Beads database that cannot be read. `.beads/slow.json` names calls
that take that many seconds first, by verb or by verb and Bead: {"list": 5, "comments alpha-2": 5}.
`slow.json` may also hold `mark: true`, writing each call's verb to `.beads/slow-begun` before it sleeps
and to `.beads/slow-finished` after, and `hold: {"export": 8}`, holding a named verb's call until that
many calls of the verb have begun in `$STAND_INS`, writing how many had begun when they were let go to
`bd-hold-<verb>.reached` there; either hook leaves the answer itself unchanged.
When `BD_CALLS_LOG` names a file, every call is appended there as one line of its arguments, before any
refusal, so a test can count how often a caller asked. A project's lessons (`memories`, `remember`)
stand in `.beads/stand-in-memories.json` beside the Beads, as {key: text}.

When BD_STATE names a file, the Beads live there instead of in the repo: a JSON object holding
the Beads as a list under "beads", with hooks a test names in the same object: "unreadable"
(Bead ids whose `show` fails, as a broken Beads read does), "unlistable" (parent ids whose children
`list --parent` refuses to list) and "waitingExtras" (raw entries a
`list --label waiting-on-human` answers beside the Beads, malformed ones included). The
contributor routing above does not apply then: the file is the store, wherever the caller stands.
Six environment hooks stand in for a bd that refuses one write: BD_FAIL_LABEL (the label whose
add or removal fails), BD_FAIL_LABEL_PREFIX (every label starting so fails to add or remove),
BD_FAIL_CLOSE (the Bead whose close fails), BD_FAIL_COMMENTS (the Bead whose comment add fails),
BD_FAIL_CLAIM (the Bead whose claim fails, as bd refuses a live claim held by another actor) and
BD_FAIL_METRICS_OFF (`metrics off` fails). `metrics`, `metrics on` and `metrics off`
keep their saved setting in the bd config file under the config home, as bd does, with no Beads
database asked for; `metrics example` is a call nothing here makes, so it is refused.
"""
import fcntl
import json
import os
import sys
import time

# The options each call takes: those with a value, and those without.
OPTIONS = {
    "init": ("--role", "--quiet --non-interactive"),
    "create": ("--title --type --labels --parent --description -d --due --priority -p", "--silent --no-inherit-labels"),
    "list": ("--status --type -t --label --parent --limit -n", "--all --json --flat --brief --no-parent"),
    "ready": ("--exclude-type --limit", "--json"),
    "export": ("", ""),
    "show": ("", "--json --include-comments"),
    "comments": ("", "--json"),
    "memories": ("", "--json"),
    "remember": ("--key", ""),
    "comments add": ("", ""),
    "label list": ("", "--json"),
    "label add": ("", ""),
    "label remove": ("", ""),
    "update": ("--status -s --priority -p --parent --add-label --remove-label --set-metadata --unset-metadata", "--claim"),
    "close": ("--reason", ""),
    "metrics": ("", ""),
}
# What `init` commits, beside the .gitignore that keeps the store itself out of git.
INIT_FILES = """.agents/skills/beads/SKILL.md .agents/skills/beads/agents/openai.yaml .beads/README.md .beads/config.yaml
.beads/hooks/post-checkout .beads/hooks/post-merge .beads/hooks/pre-commit .beads/hooks/pre-push .beads/hooks/prepare-commit-msg
.beads/metadata.json .claude/settings.json .codex/config.toml .codex/hooks.json .cursor/hooks.json .cursor/rules/beads.mdc
AGENTS.md CLAUDE.md""".split()

args, repo = sys.argv[1:], os.getcwd()
while args and args[0] == "-C":
    repo = args[1]
    args = args[2:]
if os.environ.get("BD_CALLS_LOG"):
    with open(os.environ["BD_CALLS_LOG"], "a", encoding="utf8") as handle:
        handle.write(" ".join(args).replace("\n", " ") + "\n")
verb = " ".join(args[:2]) if " ".join(args[:2]) in OPTIONS else args[0] if args else ""
if verb not in OPTIONS:
    sys.exit(f"stand-in bd: no answer for {' '.join(args)}")

# The call read once: its words, and each option's values in the order given.
words, given, rest = [], {}, args[len(verb.split()):]
while rest:
    word = rest.pop(0)
    name, equals, value = word.partition("=")
    if not word.startswith("-"):
        words.append(word)
    elif name in OPTIONS[verb][0].split() and (equals or rest):
        given.setdefault(name, []).append(value if equals else rest.pop(0))
    elif word in OPTIONS[verb][1].split():
        given[word] = [True]
    else:
        sys.exit(f"stand-in bd: no answer for {word} in {' '.join(args)}")
# Without these bd answers in prose, which only `show` and `memories` are asked for.
for needed in ("--silent", "--json"):
    if needed in OPTIONS[verb][1].split() and needed not in given and verb not in ("show", "memories"):
        sys.exit(f"stand-in bd: no answer for {' '.join(args)} without {needed}")


def option(*names, default=None):
    """An option's last value, under any of its names."""
    return next((given[name][-1] for name in names if name in given), default)


def replace(path, text):
    """Writes a whole new file in place of the old one, so no reader sees half of it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(f"{path}.{os.getpid()}", "w", encoding="utf8") as handle:
        handle.write(text)
    os.replace(f"{path}.{os.getpid()}", path)


def main_checkout(folder):
    """The checkout whose Beads a folder's repo reads, or "/" outside every repo."""
    while folder != "/" and not os.path.exists(os.path.join(folder, ".git")):
        folder = os.path.dirname(folder)
    if os.path.isfile(os.path.join(folder, ".git")):
        with open(os.path.join(folder, ".git"), encoding="utf8") as handle:
            folder = handle.read().split("gitdir:")[1].strip().split("/.git/")[0]
    return folder


if verb == "init":
    import subprocess  # here, because loading it slows every other call

    if option("--role", default="maintainer") != "maintainer":
        sys.exit(f"stand-in bd: no answer for {' '.join(args)}")
    for name in INIT_FILES:
        replace(os.path.join(repo, name), "Written by the stand-in bd.\n")
    replace(os.path.join(repo, ".beads", ".gitignore"), "stand-in.json*\nlock\ndolt/\n")
    with open(os.path.join(repo, ".gitignore"), "a", encoding="utf8") as handle:
        handle.write("# Beads / Dolt files (added by bd init)\n")
    replace(os.path.join(repo, ".beads", "stand-in.json"), "[]")
    committed = [*INIT_FILES, ".beads/.gitignore", ".gitignore"]
    for command in (["config", "beads.role", "maintainer"], ["add", "--", *committed],
                    ["commit", "-q", "-m", "bd init: initialize beads issue tracking", "--", *committed]):
        subprocess.run(["git", "-C", repo, *command], check=True)
    sys.exit()


def metrics_config_path():
    """The bd config file carrying the saved metrics setting, as bd resolves it."""
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.environ["HOME"], ".config")
    return os.path.join(base, "bd", "config.yaml")


def metrics_saved_off():
    """Whether the saved metrics setting is off; no setting counts as on, as in bd."""
    path = metrics_config_path()
    if not os.path.exists(path):
        return False
    in_metrics = False
    with open(path, encoding="utf8") as handle:
        for line in handle:
            if not line.startswith((" ", "\t")):
                in_metrics = line.strip() == "metrics:"
            elif in_metrics and line.strip().startswith("disabled:"):
                return line.split(":", 1)[1].strip() == "true"
    return False


def save_metrics_saved(off):
    """Writes the saved metrics setting, leaving every other line of the config standing."""
    path = metrics_config_path()
    lines = open(path, encoding="utf8").read().splitlines() if os.path.exists(path) else []
    kept, skipping = [], False
    for line in lines:
        if not line.startswith((" ", "\t")):
            skipping = line.strip() == "metrics:"
        if not skipping:
            kept.append(line)
    kept += ["metrics:", f"    disabled: {'true' if off else 'false'}",
             '    endpoint: "https://gastownhall-eventsapi.com/mp/collect"']
    replace(path, "\n".join(kept) + "\n")


if verb == "metrics":
    if words == []:
        # As in bd, a DO_NOT_TRACK the shell sets overrides a saved on for that answer alone;
        # bd's one-time note about the override is not reproduced, as nothing here reads it.
        override = os.environ.get("DO_NOT_TRACK", "").lower() not in ("", "0", "false")
        off = metrics_saved_off() or override
        shown = "OFF" if off else "ON"
        hint = "  Turn on:            bd metrics on" if off else "  Turn off:           bd metrics off"
        print(f"Anonymous usage metrics: {shown}\n\n"
              "What we collect: the name of each bd command you run, plus the bd version\n"
              "and OS platform, keyed by a machine-derived, HMAC-protected ID. We never\n"
              "collect your issues, paths, remotes, identity, or any text you type. Seeing\n"
              "real usage patterns is how we decide what to improve next — thank you for\n"
              "helping make bd better.\n\n"
              "Where it goes: https://gastownhall-eventsapi.com/mp/collect\n\n"
              "  See real examples:  bd metrics example\n"
              f"{hint}")
    elif words == ["off"]:
        if os.environ.get("BD_FAIL_METRICS_OFF"):
            sys.stderr.write("bd: could not switch metrics off\n")
            sys.exit(1)
        save_metrics_saved(True)
        print("Anonymous usage metrics are now OFF. No usage data will be collected or sent.\n"
              "Turn them back on anytime with `bd metrics on`. Thanks for giving them a try!")
    elif words == ["on"]:
        save_metrics_saved(False)
        print("✓ Anonymous usage metrics are now ON. Thank you — this genuinely helps us make bd better!\n"
              "   See what's sent with `bd metrics example`, or turn it off again with `bd metrics off`.")
    else:
        sys.exit(f"stand-in bd: no answer for {' '.join(args)}")
    sys.exit()

asked = repo
while repo != "/" and not os.path.isdir(os.path.join(repo, ".beads")):
    repo = os.path.dirname(repo)
if not os.path.exists(os.path.join(repo, ".beads", "stand-in.json")) and main_checkout(asked) != "/":
    repo = main_checkout(asked)
called_in = main_checkout(os.getcwd())
if "BD_STATE" not in os.environ and verb in ("list", "ready") and called_in != "/" and os.path.realpath(called_in) != os.path.realpath(repo):
    sys.stderr.write("note: contributor routing routes bd list/ready to the contributor planning store, not this project\n")
    print("[]")
    sys.exit()
store = os.environ.get("BD_STATE") or os.path.join(repo, ".beads", "stand-in.json")
if os.path.exists(os.path.join(repo, ".beads", "slow.json")):
    with open(os.path.join(repo, ".beads", "slow.json"), encoding="utf8") as handle:
        slow = json.load(handle)
    if slow.get("mark"):
        with open(os.path.join(repo, ".beads", "slow-begun"), "a", encoding="utf8") as handle:
            handle.write(verb + "\n")
    shared = os.environ.get("STAND_INS")
    until_begun = (slow.get("hold") or {}).get(verb)
    if until_begun and shared:
        begun = os.path.join(shared, f"bd-hold-{verb.replace(' ', '-')}.begun")
        with open(begun, "a", encoding="utf8") as handle:
            handle.write(f"{os.getpid()}\n")
        while os.path.isdir(shared):
            try:
                with open(begun, encoding="utf8") as handle:
                    begun_count = sum(1 for _line in handle)
            except OSError:
                break
            if begun_count >= int(until_begun):
                replace(os.path.join(shared, f"bd-hold-{verb.replace(' ', '-')}.reached"), f"{begun_count}\n")
                break
            time.sleep(0.02)
    time.sleep(max(slow.get(args[0], 0), slow.get(" ".join(args[:2]), 0)))
    if slow.get("mark"):
        with open(os.path.join(repo, ".beads", "slow-finished"), "a", encoding="utf8") as handle:
            handle.write(verb + "\n")
if os.path.exists(os.path.join(repo, ".beads", "broken")):
    sys.exit("Error: the Beads database could not be read")
if not os.path.exists(store):
    sys.exit("Error: no beads database found\nHint: run 'bd where' to inspect the resolved workspace, or 'bd init' to create a new database\n"
             "      or set BEADS_DIR to point to your .beads directory")
if verb in ("create", "update", "close", "label add", "label remove", "comments add", "remember"):
    lock = open(os.path.join(os.path.dirname(store), "lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
with open(store, encoding="utf8") as handle:
    state = json.load(handle)
if isinstance(state, dict):
    beads = state.get("beads", [])
    unreadable = state.get("unreadable", [])
    unlistable = state.get("unlistable", [])
    waiting_extras = state.get("waitingExtras", [])
else:
    beads = state
    unreadable = []
    unlistable = []
    waiting_extras = []


def save():
    text = json.dumps(state)
    replace(store, text)
    if "BD_STATE" not in os.environ:
        import hashlib  # here, because loading it slows every read

        replace(os.path.join(repo, ".beads", "dolt", ".dolt", "noms", "manifest"), hashlib.sha1(text.encode()).hexdigest())


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def bead_called(bead_id):
    """The Bead with this id, or None."""
    return next((bead for bead in beads if bead["id"] == bead_id), None)


def the_bead(bead_id, refusal):
    """The Bead a call names, or bd's refusal for that call, which names the id where it says {id}."""
    found = bead_called(bead_id)
    if found is None:
        sys.exit(refusal.replace("{id}", bead_id))
    return found


def the_bead_for_json(bead_id):
    """The Bead a call with --json names, whose refusal is an object on standard output."""
    found = bead_called(bead_id)
    if found is None:
        print(json.dumps({"error": f'resolving {bead_id}: no issue found matching "{bead_id}"', "schema_version": 1}))
        sys.exit(1)
    return found


def still_open(bead):
    """What keeps a Bead from being closed: its open pieces, in bd's words."""
    children = sum(1 for each in beads if each.get("parent") == bead["id"] and each.get("status", "open") != "closed")
    return f"cannot close {bead['id']}: {children} open child issue(s); close children first or use --force to override" if children else ""


def set_status(bead, status):
    bead["status"] = status
    if status == "in_progress":
        bead.setdefault("started_at", now())
    if status == "closed":
        bead["closed_at"] = now()
    else:
        bead.pop("closed_at", None)
        bead.pop("close_reason", None)


def defer_moment(bead):
    """The moment a Bead's deferral names, or None where it names none a reader can date."""
    import datetime

    try:
        moment = datetime.datetime.fromisoformat(str(bead.get("defer_until")).replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=datetime.timezone.utc)


def deferred_until(bead, moment):
    """Whether a Bead stands deferred past `moment`: its deferral names a later moment."""
    defer = defer_moment(bead)
    return defer is not None and defer > moment


def held_back(bead):
    """Whether a Bead, or one it is a piece of, waits for a Bead that is not closed.

    A deferral to a future moment on the Bead or an ancestor holds it the same way, as bd
    ready holds a child whose Epic stands deferred."""
    import datetime

    moment = datetime.datetime.now(datetime.timezone.utc)
    while bead:
        if deferred_until(bead, moment):
            return True
        if any(other["id"] in bead.get("waits_for", []) and other.get("status") != "closed" for other in beads):
            return True
        bead = bead_called(bead.get("parent"))
    return False


def ready_now(bead):
    """Whether bd ready counts a Bead claimable now, deferrals included.

    Open, or deferred to a moment already past (bd wakes it again, whatever its stored
    status still says), and held by nothing: see held_back."""
    import datetime

    moment = datetime.datetime.now(datetime.timezone.utc)
    status = bead.get("status", "open")
    claimable = status == "open" or (status == "deferred" and defer_moment(bead) is not None and not deferred_until(bead, moment))
    return claimable and not held_back(bead)


def record(bead):
    """A Bead's own fields as every answer gives them: an empty one is left out, and labels are sorted."""
    made = bead.get("created_at", "2026-12-25T00:00:00Z")
    full = {"status": "open", "priority": 2, "issue_type": "task", "owner": "t@example.com", "created_by": "t", "created_at": made, "updated_at": made, **bead}
    if full.get("labels"):
        full["labels"] = sorted(full["labels"])
    return {name: value for name, value in full.items() if name not in ("parent", "comments", "waits_for") and value not in (None, "", [], {})}


def row(bead):
    """A Bead as `show`, `list`, `ready` and `export` each print it."""
    full, bead_id, parent = record(bead), bead.get("id"), bead.get("parent")
    needs = [(needed, "blocks") for needed in bead.get("waits_for", [])] + ([(parent, "parent-child")] if parent else [])
    needing = [other for other in beads if bead_id in other.get("waits_for", [])]
    if verb == "show":
        dependencies = [{**record(other), "dependency_type": kind} for needed, kind in needs for other in beads if other["id"] == needed]
        needing += [other for other in beads if other.get("parent") == bead_id]
    else:
        stamp = {"created_at": full["created_at"], "created_by": full["created_by"], "metadata": "{}"}
        dependencies = [{"issue_id": bead_id, "depends_on_id": needed, "type": kind, **stamp} for needed, kind in needs]
        needs = bead.get("waits_for", [])
    comments = bead.get("comments", [])
    full.update(dependency_count=len(needs), dependent_count=len(needing), comment_count=len(comments))
    if dependencies:
        full["dependencies"] = dependencies
    if parent and verb != "export":
        full["parent"] = parent
    if verb == "show":
        full["revision"] = "1"
        if "--include-comments" in given:
            if comments:
                full["comments"] = commented(bead)
        elif comments:
            full["comments_omitted"] = True
    if verb == "export":
        full["_type"] = "issue"
        if comments:
            full["comments"] = commented(bead)
    if "--brief" in given:
        full.pop("description", None)
    return full


def heading(bead):
    """The first line of what `show` prints for a person."""
    full = record(bead)
    status, kind = full["status"], full["issue_type"]
    mark = {"open": "○", "in_progress": "◐", "blocked": "●", "closed": "✓", "deferred": "❄"}[status]
    return f"{mark} {bead['id']}{'' if kind == 'task' else f' [{kind.upper()}]'} · {full.get('title', '')}   [P{full['priority']} · {status.upper()}]"


def commented(bead):
    return [{"id": str(number), "issue_id": bead["id"], "author": "t", **comment} for number, comment in enumerate(bead.get("comments", []))]


def prose(bead):
    """A Bead as `show` prints it for a person: heading, DESCRIPTION and COMMENTS, padded as bd pads them."""
    lines = [heading(bead)]
    description = bead.get("description") or ""
    if description:
        lines += ["", "DESCRIPTION", ""]
        lines += [("  " + line).ljust(78) for line in description.splitlines()]
    comments = bead.get("comments", [])
    if comments:
        lines += ["", "COMMENTS"]
        for comment in comments:
            lines.append(f"  {comment.get('created_at', '')} t")
            lines.append("    ")
            lines += [("      " + line).ljust(82) for line in comment.get("text", "").splitlines()]
            lines.append("")
    return "\n".join(lines)


def memories_path():
    """Where this project's lessons stand in the stand-in: beside the Beads store."""
    return os.path.join(os.path.dirname(store), "stand-in-memories.json")


def load_memories():
    """The lessons a project holds, {key: text}; none where none were planted."""
    if not os.path.exists(memories_path()):
        return {}
    with open(memories_path(), encoding="utf8") as handle:
        return json.load(handle)


if verb == "remember":
    content = " ".join(words)
    if not content:
        sys.exit("Error: memory content required")
    stored = load_memories()
    key = option("--key")
    if not key:
        slug = "-".join("".join(each for each in word.lower() if each.isalnum()) for word in content.split()[:4])
        key, suffix = slug or "memory", 2
        while key in stored:
            key = f"{slug}-{suffix}"
            suffix += 1
    stored[key] = content
    replace(memories_path(), json.dumps(stored))
    print(f"Remembered [{key}]: {content}")
elif verb == "memories":
    stored = load_memories()
    term = " ".join(words) or None
    found = {name: text for name, text in sorted(stored.items()) if term is None or term.casefold() in name.casefold() or term.casefold() in text.casefold()}
    if "--json" in given:
        print(json.dumps({"schema_version": 1, **found}, sort_keys=True))
    else:
        print(f'Memories matching "{term}":' if term else f"Memories ({len(found)}):")
        for name, text in found.items():
            print(f"\n  {name}\n    {text}")
        if found:
            print()
elif verb == "export":
    for bead in beads:
        print(json.dumps(row(bead)))
elif verb in ("list", "ready"):
    if verb == "list" and option("--parent") in unlistable:
        sys.stderr.write(f"bd: could not list the children of {option('--parent')}\n")
        sys.exit(1)
    skipped = option("--exclude-type", default="").split(",")
    found = [bead for bead in beads if bead.get("issue_type", "task") not in skipped]
    if verb == "ready":
        found = [bead for bead in found if ready_now(bead)]
    status, kind, label = option("--status"), option("--type", "-t"), option("--label")
    if status:
        found = [bead for bead in found if bead.get("status", "open") in status.split(",")]
    elif verb == "list" and "--all" not in given:
        found = [bead for bead in found if bead.get("status", "open") != "closed"]
    if kind:
        found = [bead for bead in found if bead.get("issue_type", "task") == kind]
    if label:
        found = [bead for bead in found if label in bead.get("labels", [])]
    if option("--parent"):
        found = [bead for bead in found if bead.get("parent") == option("--parent")]
    if "--no-parent" in given:
        found = [bead for bead in found if not bead.get("parent")]
    limit = int(option("--limit", "-n", default="0"))
    rows = [row(bead) for bead in (found[:limit] if limit else found)]
    if label == "waiting-on-human":
        rows = rows + waiting_extras
    print(json.dumps(rows))
elif verb == "create":
    parent, due = option("--parent"), option("--due")
    above = the_bead(parent, "Error: parent issue {id} not found") if parent else {}
    labels = [label for label in option("--labels", default="").split(",") if label]
    if "--no-inherit-labels" not in given:
        labels += [label for label in above.get("labels", []) if label not in labels]
    if not option("--title"):
        sys.exit("Error: title required (or use --file to create from markdown)")
    made = {
        "id": f"{parent}.{sum(1 for bead in beads if bead.get('parent') == parent) + 1}" if parent else f"{os.path.basename(repo)}-{len(beads)}",
        "title": option("--title"), "issue_type": option("--type", default="task"), "status": "open",
        "priority": int(option("--priority", "-p", default="2")), "labels": labels, "description": option("--description", "-d", default=""),
        "created_at": f"2026-12-25T00:{len(beads) // 60:02}:{len(beads) % 60:02}Z", **({"parent": parent} if parent else {}),
        # A day named alone starts at this Mac's own midnight.
        **({"due_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.mktime(time.strptime(due, "%Y-%m-%d"))))} if due else {}),
    }
    beads.append(made)
    save()
    print(made["id"])
elif verb == "show":
    # bd also takes an id without the project's name before it.
    prefix = os.path.basename(repo) + "-"
    words = [prefix + word if not bead_called(word) and bead_called(prefix + word) else word for word in words]
    for bead_id in words:
        if bead_id in unreadable:
            sys.stderr.write(f"bd: error: could not read {bead_id}\n")
            sys.exit(1)
    found = [bead for bead in beads if bead["id"] in words]
    for bead_id in words:
        if not bead_called(bead_id):
            sys.stderr.write(f"Issue {bead_id} not found\nHint: this ID may have never existed, or may reference a deleted/purged record"
                             f" with no trace left in the live database — try 'bd history {bead_id}'\n")
    if not found:
        # The error object on stdout and exit 1, so a reader can tell absent from unreadable (fac-as77.34.2).
        if "--json" in given:
            print(json.dumps({"error": "no issues found matching the provided IDs", "schema_version": 1, "hint": "some IDs may reference"
                              " deleted/purged records with no trace left in the live database — try 'bd history <id>' to check"}))
        sys.exit(1)
    print(json.dumps([row(bead) for bead in found]) if "--json" in given else "\n".join(prose(bead) for bead in found))
elif verb == "comments add":
    bead = the_bead(words[0], 'Error: resolving {id}: no issue found matching "{id}"')
    if os.environ.get("BD_FAIL_COMMENTS") == words[0]:
        sys.stderr.write(f"bd: could not add a comment to {words[0]}\n")
        sys.exit(1)
    bead.setdefault("comments", []).append({"text": words[1], "created_at": "2026-12-25T00:00:00Z"})
    save()
    print(f"Comment added to {bead['id']}")
elif verb == "comments":
    print(json.dumps(commented(the_bead_for_json(words[0]))))
elif verb == "update":
    refusal = "Error: 1 of 1 issues failed to update\n  {id}: "
    bead = the_bead(words[0], 'Error resolving {id}: no issue found matching "{id}"\n' + refusal + 'resolving issue: no issue found matching "{id}"')
    parent, status = option("--parent"), option("--status", "-s")
    wrong = still_open(bead) if status == "closed" else ""
    if parent and not bead_called(parent):
        wrong = f"issue {parent} not found"
    if wrong:
        sys.exit(f"Error updating {bead['id']}: {wrong}\n{refusal.replace('{id}', bead['id'])}updating issue: {wrong}")
    if parent is not None:
        bead["parent"] = parent
    labels = [*bead.get("labels", []), *(each for each in given.get("--add-label", []) if each not in bead.get("labels", []))]
    bead["labels"] = [each for each in labels if each not in given.get("--remove-label", [])]
    if status:
        set_status(bead, status)
    if "--claim" in given:
        if os.environ.get("BD_FAIL_CLAIM") == words[0]:
            sys.stderr.write(f"Error: {words[0]} is claimed by another actor\n")
            sys.exit(1)
        set_status(bead, "in_progress")
        bead["assignee"] = "t"
        bead["heartbeat_at"] = now()
        bead["lease_expires_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 300))
    if option("--priority", "-p"):
        bead["priority"] = int(option("--priority", "-p"))
    for written in given.get("--set-metadata", []):
        key, _equals, value = written.partition("=")
        bead.setdefault("metadata", {})[key] = value
    for key in given.get("--unset-metadata", []):
        if isinstance(bead.get("metadata"), dict):
            bead["metadata"].pop(key, None)
    bead["updated_at"] = now()
    save()
    print(f"✓ Updated issue: {bead['id']} — {bead.get('title', '')}")
elif verb == "label list":
    print(json.dumps(sorted(the_bead_for_json(words[0]).get("labels", []))))
elif verb in ("label add", "label remove"):
    bead, label, adds = the_bead(words[0], 'Error: resolving issue ID "{id}": no issue found matching "{id}"'), words[1], verb == "label add"
    if os.environ.get("BD_FAIL_LABEL") == label:
        sys.stderr.write(f"bd: could not {args[1]} the label {label}\n")
        sys.exit(1)
    label_prefix = os.environ.get("BD_FAIL_LABEL_PREFIX")
    if label_prefix and label.startswith(label_prefix):
        sys.stderr.write("bd stand-in: labels unavailable\n")
        sys.exit(1)
    bead["labels"] = [each for each in bead.get("labels", []) if each != label] + ([label] if adds else [])
    save()
    print(f"✓ {'Added' if adds else 'Removed'} label '{label}' {'to' if adds else 'from'} {bead['id']}")
elif verb == "close":
    if os.environ.get("BD_FAIL_CLOSE") == words[0]:
        sys.stderr.write(f"bd: could not close {words[0]}\n")
        sys.exit(1)
    bead = the_bead(words[0], 'Error: resolving ID {id}: no issue found matching "{id}"')
    if still_open(bead):
        sys.exit(still_open(bead))
    set_status(bead, "closed")
    bead["close_reason"] = option("--reason") or "Closed"
    save()
    print(f"✓ Closed {bead['id']} — {bead.get('title', '')}: {bead['close_reason']}")
