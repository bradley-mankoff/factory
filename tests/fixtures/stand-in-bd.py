#!/usr/bin/env python3
"""A stand-in for bd that keeps a project's Beads in <repo>/.beads/stand-in.json, for tests.

It answers the calls the Factory makes in bd's own shapes, and changes a Dolt manifest on every
write, as bd does. Called in one repo for another with -C, its lists come back empty, because bd takes
the caller's role from the repo it is called in and may then list another store. A folder with the file
`.beads/broken` answers as a Beads database that cannot be read, or, when the file names a Bead, only that Bead
cannot be read. `.beads/slow.json` names calls that take that many seconds first, by verb or by verb and
Bead: {"list": 5, "comments alpha-2": 5}.
"""
import fcntl
import hashlib
import json
import os
import sys
import time

args, repo = sys.argv[1:], os.getcwd()
while args and args[0] in ("-C", "--readonly"):
    if args.pop(0) == "-C":
        repo = args.pop(0)
while repo != "/" and not os.path.isdir(os.path.join(repo, ".beads")):
    repo = os.path.dirname(repo)
called_in = os.getcwd()
while called_in != "/" and not os.path.exists(os.path.join(called_in, ".git")):
    called_in = os.path.dirname(called_in)
if os.path.isfile(os.path.join(called_in, ".git")):
    with open(os.path.join(called_in, ".git"), encoding="utf8") as handle:
        called_in = handle.read().split("gitdir:")[1].strip().split("/.git/")[0]
if args[0] in ("list", "ready") and called_in != "/" and os.path.realpath(called_in) != os.path.realpath(repo):
    sys.stderr.write("note: contributor routing routes bd list/ready to the contributor planning store, not this project\n")
    print("[]")
    sys.exit()
store = os.path.join(repo, ".beads", "stand-in.json")
if os.path.exists(os.path.join(repo, ".beads", "slow.json")):
    with open(os.path.join(repo, ".beads", "slow.json"), encoding="utf8") as handle:
        slow = json.load(handle)
    time.sleep(max(slow.get(args[0], 0), slow.get(" ".join(args[:2]), 0)))
unreadable = None
if os.path.exists(os.path.join(repo, ".beads", "broken")):
    with open(os.path.join(repo, ".beads", "broken"), encoding="utf8") as handle:
        unreadable = handle.read().strip()
if unreadable == "" or unreadable in args or not os.path.exists(store):
    sys.exit("Error: the Beads database could not be read")
if args[0] in ("create", "update", "close", "label") or args[:2] == ["comments", "add"]:
    lock = open(os.path.join(repo, ".beads", "lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
with open(store, encoding="utf8") as handle:
    beads = json.load(handle)


def option(name, default=None):
    """An option's last value, written `--name value` or `--name=value`."""
    found = default
    for index, word in enumerate(args):
        if word == name and index + 1 < len(args):
            found = args[index + 1]
        elif word.startswith(name + "="):
            found = word[len(name) + 1:]
    return found


def options(name):
    return [args[index + 1] for index, word in enumerate(args[:-1]) if word == name]


def replace(path, text):
    """Writes a whole new file in place of the old one, so no reader sees half of it."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(f"{path}.{os.getpid()}", "w", encoding="utf8") as handle:
        handle.write(text)
    os.replace(f"{path}.{os.getpid()}", path)


def save():
    text = json.dumps(beads)
    replace(store, text)
    replace(os.path.join(repo, ".beads", "dolt", ".dolt", "noms", "manifest"), hashlib.sha1(text.encode()).hexdigest())


def limited(found):
    limit = int(option("--limit", "0"))
    return found[:limit] if limit else found


verb = args[0]
if verb == "export":
    for bead in beads:
        print(json.dumps(bead))
elif verb in ("list", "ready"):
    skipped = (option("--exclude-type") or "").split(",")
    found = [bead for bead in beads if bead.get("issue_type", "task") not in skipped]
    if verb == "ready":
        closed = {bead["id"] for bead in beads if bead.get("status") == "closed"}
        found = [bead for bead in found if bead.get("status", "open") == "open" and set(bead.get("waits_for", [])) <= closed]
    status, kind, label = option("--status"), option("--type"), option("--label")
    if status:
        found = [bead for bead in found if bead.get("status", "open") in status.split(",")]
    elif verb == "list" and "--all" not in args:
        found = [bead for bead in found if bead.get("status", "open") != "closed"]
    if kind:
        found = [bead for bead in found if bead.get("issue_type", "task") == kind]
    if label:
        found = [bead for bead in found if label in bead.get("labels", [])]
    if option("--parent"):
        found = [bead for bead in found if bead.get("parent") == option("--parent")]
    if "--brief" in args:
        found = [{name: value for name, value in bead.items() if name not in ("description", "comments")} for bead in found]
    print(json.dumps(limited(found)))
elif verb == "create":
    parent, kind = option("--parent"), option("--type", "task")
    made = {
        "id": f"{parent}.{sum(1 for bead in beads if bead.get('parent') == parent) + 1}" if parent else f"{os.path.basename(repo)}-{len(beads)}",
        "title": option("--title"), "issue_type": kind, "status": "open", "priority": int(option("-p", "2")),
        "labels": [label for label in (option("--labels") or "").split(",") if label], "description": option("--description", ""),
        "created_at": f"2026-12-25T00:{len(beads) // 60:02}:{len(beads) % 60:02}Z", **({"parent": parent} if parent else {}),
    }
    beads.append(made)
    save()
    print(made["id"])
elif verb == "show":
    found = [bead for bead in beads if bead["id"] in args[1:]]
    if not found:
        if "--json" in args:
            print(json.dumps({"error": "no issues found matching the provided IDs", "schema_version": 1}))
        sys.exit(f"Issue {args[1]} not found")
    if "--json" in args:
        print(json.dumps(found))
    else:
        for bead in found:
            print(f"○ {bead['id']} · {bead.get('title')}\n\nDESCRIPTION\n\n  {bead.get('description')}\n")
elif verb == "comments" and args[1] == "add":
    bead = next(bead for bead in beads if bead["id"] == args[2])
    bead.setdefault("comments", []).append({"text": args[3], "created_at": "2026-12-25T00:00:00Z"})
    save()
elif verb == "comments":
    bead = next(bead for bead in beads if bead["id"] == args[1])
    print(json.dumps(bead.get("comments", [])))
elif verb == "update":
    bead = next(bead for bead in beads if bead["id"] == args[1])
    labels = [each for each in bead.get("labels", []) if each not in options("--remove-label")]
    bead["labels"] = labels + [each for each in options("--add-label") if each not in labels]
    if option("--status") or option("-s"):
        bead["status"] = option("--status") or option("-s")
    if option("-p"):
        bead["priority"] = int(option("-p"))
    save()
elif verb == "label":
    bead = next((bead for bead in beads if bead["id"] == args[2]), None)
    if bead is None:
        sys.exit(f"Error: no Bead {args[2]}")
    if args[1] == "list":
        print(json.dumps(bead.get("labels", [])))
    elif args[1] == "add":
        bead["labels"] = [*bead.get("labels", []), *([] if args[3] in bead.get("labels", []) else [args[3]])]
    elif args[1] == "remove":
        bead["labels"] = [each for each in bead.get("labels", []) if each != args[3]]
    save()
elif verb == "close":
    bead = next(bead for bead in beads if bead["id"] == args[1])
    bead.update(status="closed", close_reason=option("--reason"))
    save()
else:
    sys.exit(f"stand-in bd: no answer for {' '.join(args)}")
