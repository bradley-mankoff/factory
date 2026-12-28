#!/usr/bin/env python3
"""A stand-in for Archon that answers from $STAND_INS/runs.json, for tests: `workflow runs` with its
filters, `workflow get`, `workflow attention`, and `workflow approve` and `reject`.

A paused Run with a `question` waits at a Human gate, in its `working_path` project's queue, until it
is approved or rejected. Every call is written to $STAND_INS/archon.log. It fails every call while
$STAND_INS/archon-broken stands; where that file names a project, only that project's queue fails.
$STAND_INS/archon-slow holds the seconds an answer about a queue takes to arrive once it is read.
While $STAND_INS/archon-starts-runs stands, `workflow run` starts a Run in runs.json and says so;
while $STAND_INS/archon-refuses-run stands, a start it names (or every start, naming none) is
refused with an error. Without either file a start gets no answer, as it always has here.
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


def gate(run):
    return {"kind": "attention", "form": "approval", "message": run["question"], "pausedAt": run.get("started_at"), "run": {"id": run["id"]}}


with open(os.path.join(folder, "archon.log"), "a", encoding="utf8") as log:
    log.write(json.dumps(args) + "\n")
broken = text_of("archon-broken")
if broken is not None and (not broken or (args[1] == "attention" and os.path.basename(os.getcwd()) in broken.split())):
    sys.exit("archon: the database is locked")
if args[1] in ("approve", "reject"):
    lock = open(os.path.join(folder, "runs.lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
runs = json.loads(text_of("runs.json") or "[]")
if args[:2] == ["workflow", "attention"]:
    # After the read, so that two commands started together both see the gate waiting.
    time.sleep(float(text_of("archon-slow") or 0))
if args[:2] == ["workflow", "runs"]:
    if "--status" in args:
        runs = [run for run in runs if run["status"] == args[args.index("--status") + 1]]
    print(json.dumps({"runs": runs[: int(args[args.index("--limit") + 1])]}))
elif args[:2] == ["workflow", "get"]:
    print(json.dumps(next((run for run in runs if run["id"].startswith(args[2])), {"ok": False, "error": "no such run"})))
elif args[:2] == ["workflow", "attention"]:
    waiting = [run for run in runs if run["status"] == "paused" and run.get("question")]
    if len(args) > 2 and not args[2].startswith("-"):
        print(json.dumps({"ok": True, "item": next((gate(run) for run in waiting if run["id"] == args[2]), None)}))
    else:
        here = os.path.realpath(os.getcwd())
        print(json.dumps({"ok": True, "items": [gate(run) for run in waiting if os.path.realpath(run["working_path"]) == here]}))
elif args[:2] == ["workflow", "run"]:
    refuses = text_of("archon-refuses-run")
    if refuses is not None and (not refuses.strip() or " ".join(args).startswith(refuses.strip())):
        sys.exit("archon: the start was refused")
    if text_of("archon-starts-runs") is None:
        sys.exit(f"stand-in archon: no answer for {' '.join(args)}")
    number = 1
    while f"started-run-{number}" in {run.get("id") for run in runs}:
        number += 1
    run_id = f"started-run-{number}"
    follows = next((argument.split("=", 1)[1] for argument in args if argument.startswith("follows=") or argument.startswith("--input=follows=")), "")
    runs.append({
        "id": run_id,
        "metadata": {"inputs": {"follows": follows}},
        "status": "running",
        "workflow_name": args[2] if len(args) > 2 else "",
        "user_message": args[-1] if args and not args[-1].startswith("-") else "",
        "working_path": os.getcwd(),
        "codebase_name": os.path.basename(os.getcwd()),
        "started_at": "2026-12-28T00:00:00Z",
    })
    with open(f"{store}.new", "w", encoding="utf8") as handle:
        json.dump(runs, handle)
    os.replace(f"{store}.new", store)
    print(f"started {run_id}")
elif args[:2] in (["workflow", "approve"], ["workflow", "reject"]):
    for run in runs:
        if run["id"] == args[2]:
            run.pop("question", None)
            run["status"] = "running"
    with open(f"{store}.new", "w", encoding="utf8") as handle:
        json.dump(runs, handle)
    os.replace(f"{store}.new", store)
    print("ok")
else:
    sys.exit(f"stand-in archon: no answer for {' '.join(args)}")
