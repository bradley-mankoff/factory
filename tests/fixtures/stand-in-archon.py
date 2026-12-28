#!/usr/bin/env python3
"""A stand-in for Archon that answers from $STAND_INS/runs.json, for tests: `workflow runs` with its
filters, `workflow get`, `workflow attention`, `workflow approve` and `reject`, and a detached
`workflow run` and `resume`, whose Run is listed as running once the call returns, as Archon's is.

A paused Run with a `question` waits at a Human gate, in its `working_path` project's queue, until it
is approved or rejected. Every call is written to $STAND_INS/archon.log. It fails every call while
$STAND_INS/archon-broken stands; where that file names a project, only that project's queue fails.
$STAND_INS/archon-slow holds the seconds an answer about a queue, or a start, takes. It refuses every
start whose arguments hold the text of $STAND_INS/archon-refuses. Each start's environment and folder
are written to $STAND_INS/started-<run id>.json.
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
if args[:2] in (["workflow", "attention"], ["workflow", "run"], ["workflow", "resume"]):
    time.sleep(float(text_of("archon-slow") or 0))
if args[1] in ("approve", "reject", "run", "resume"):
    lock = open(os.path.join(folder, "runs.lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
runs = json.loads(text_of("runs.json") or "[]")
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
elif args[:2] in (["workflow", "approve"], ["workflow", "reject"]):
    for run in runs:
        if run["id"] == args[2]:
            run.pop("question", None)
            run["status"] = "running"
    save(runs)
    print("ok")
elif "--help" in args or "-h" in args:
    print("usage: archon")
elif args[:2] in (["workflow", "run"], ["workflow", "resume"]):
    refused = text_of("archon-refuses")
    if refused and refused in " ".join(args):
        sys.exit(f"Error: stand-in archon refuses {refused}")
    flags = args[: args.index("--")] if "--" in args else args
    if "--detach" not in flags:
        sys.exit("stand-in archon: a start that is not detached would last as long as its Run")
    if args[1] == "resume":
        run = next((each for each in runs if each["id"] == args[2]), None) or {"id": args[2]}
        print(f"Started 'resume' for run {args[2]} in the background.")
    else:
        run = {"id": f"{len(runs):08d}-1111-1111-1111-111111111111", "workflow_name": args[2], "user_message": next((word for word in args[3:] if " · " in word), "")}
        print(f"[workflow] Transcript: /runs/{run['id']}.jsonl")
    save([each for each in runs if each["id"] != run["id"]] + [{**run, "status": "running"}])
    with open(os.path.join(folder, f"started-{run['id']}.json"), "w", encoding="utf8") as handle:
        json.dump({"env": dict(os.environ), "folder": os.getcwd()}, handle)
else:
    sys.exit(f"stand-in archon: no answer for {' '.join(args)}")
