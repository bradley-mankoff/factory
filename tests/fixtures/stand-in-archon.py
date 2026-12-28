#!/usr/bin/env python3
"""A stand-in for Archon that answers from $STAND_INS/runs.json, for tests: `workflow runs` with its
filters, `workflow get`, `workflow attention`, and `workflow approve` and `reject`.

A paused Run with a `question` waits at a Human gate, in its `working_path` project's queue, until it
is approved or rejected. Every call is written to $STAND_INS/archon.log. It fails every call while
$STAND_INS/archon-broken stands; where that file names a project, only that project's queue fails.
$STAND_INS/archon-slow holds the seconds an answer about a queue takes to arrive once it is read.
$STAND_INS/archon-runs-slow holds the seconds the first `workflow runs` answer takes, which spends it.
While $STAND_INS/starts-after-a-question stands, the first answer about Runs is followed by the start of
every pending one. While $STAND_INS/resumes-after-a-question stands, the answer about paused Runs
is followed by every paused one going on to running.
"""
import fcntl
import json
import os
import sys
import time

folder, args = os.environ["STAND_INS"], sys.argv[1:]
store = os.path.join(folder, "runs.json")


def text_of(name):
    try:
        with open(os.path.join(folder, name), encoding="utf8") as handle:
            return handle.read()
    except OSError:
        return None


def save(runs):
    with open(f"{store}.new", "w", encoding="utf8") as handle:
        json.dump(runs, handle)
    os.replace(f"{store}.new", store)


def gate(run):
    return {"kind": "attention", "form": "approval", "message": run["question"], "pausedAt": run.get("started_at"), "run": {"id": run["id"]}}


with open(os.path.join(folder, "archon.log"), "a", encoding="utf8") as log:
    log.write(json.dumps(args) + "\n")
broken = text_of("archon-broken")
if broken is not None and (not broken or (args[1] == "attention" and os.path.basename(os.getcwd()) in broken.split())):
    sys.exit("archon: the database is locked")
if args[:2] == ["workflow", "runs"]:
    slow = text_of("archon-runs-slow")
    if slow:
        os.unlink(os.path.join(folder, "archon-runs-slow"))
        time.sleep(float(slow))
if args[1] in ("approve", "reject"):
    lock = open(os.path.join(folder, "runs.lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
runs = json.loads(text_of("runs.json") or "[]")
if args[:2] == ["workflow", "attention"]:
    # After the read, so that two commands started together both see the gate waiting.
    time.sleep(float(text_of("archon-slow") or 0))
if args[:2] == ["workflow", "runs"]:
    listed = [run for run in runs if "--status" not in args or run["status"] == args[args.index("--status") + 1]]
    print(json.dumps({"runs": listed[: int(args[args.index("--limit") + 1])]}))
    if text_of("starts-after-a-question") is not None:
        save([{**run, "status": "running"} if run["status"] == "pending" else run for run in runs])
    if text_of("resumes-after-a-question") is not None and "--status" in args and args[args.index("--status") + 1] == "paused":
        save([{**run, "status": "running"} if run["status"] == "paused" else run for run in runs])
elif args[:2] == ["workflow", "get"]:
    print(json.dumps(next((run for run in runs if run["id"].startswith(args[2])), {"ok": False, "error": "no such run"})))
elif args[:2] == ["workflow", "attention"]:
    waiting = [run for run in runs if run["status"] == "paused" and run.get("question")]
    if len(args) > 2 and not args[2].startswith("-"):
        print(json.dumps({"ok": True, "item": next((gate(run) for run in waiting if run["id"] == args[2]), None)}))
    else:
        here = os.path.realpath(os.getcwd())
        print(json.dumps({"ok": True, "items": [gate(run) for run in waiting if os.path.realpath(run["working_path"]) == here]}))
elif args[:2] in (["workflow", "approve"], ["workflow", "reject"]):
    for run in runs:
        if run["id"] == args[2]:
            run.pop("question", None)
            run["status"] = "running"
    save(runs)
    print("ok")
else:
    sys.exit(f"stand-in archon: no answer for {' '.join(args)}")
