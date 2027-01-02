#!/usr/bin/env python3
"""A stand-in for Archon that answers from $STAND_INS/runs.json, for tests: `workflow runs` with its
filters, `workflow status` naming the `owner` of each running or paused Run (reachable, unless the
test gave the Run another), `workflow get`, `workflow attention`, `workflow approve` and
`reject`, `workflow pause`, which records the first request and leaves the Run running until a test ends its step, and a detached `workflow run` and `resume`, whose Run is listed as running once the call
returns, as Archon's is, stamped with when it began and last moved, with its project and `follows` input.

A paused Run with a `question` waits at a Human gate, in its `working_path` project's queue, until it
is approved or rejected. A Run's nodes are left out unless --verbose is given, as the real Archon
leaves them out. Every call is written to $STAND_INS/archon.log. It fails every call while
$STAND_INS/archon-broken stands; where that file names a project, only that project's queue fails. It
fails a call whose arguments hold the text of $STAND_INS/archon-broken-args, and, once a start has
begun to hang (below), a call whose arguments hold the text of $STAND_INS/archon-broken-after-start.
It hangs a call whose arguments hold the text of $STAND_INS/archon-hang-args, writing its process number
to $STAND_INS/archon-hang.pid first, as a hanging start does. A hang no caller ended leaves
$STAND_INS/archon-hang.finished when it runs to its end.
`complete --force <branch>` removes the worktree of a Run it holds in this repo, as Archon's
does; for a branch it holds no environment for it prints `Not found: <branch> (no active
isolation environment)` and `Complete: 0 completed, 0 failed, 1 not found`, and exits 0,
as Archon's does. $STAND_INS/archon-slow holds the seconds a start takes, or an answer
about a queue takes to arrive once it is read. While $STAND_INS/archon-slow-marker stands,
an answer about a queue that is left to wait out its seconds leaves
$STAND_INS/archon-slow-finished behind as it answers, so a test can tell a queue answer
waited out from one cut off, however loaded the Mac is.
$STAND_INS/archon-runs-slow holds the seconds the first `workflow runs` answer takes, which spends it.
While $STAND_INS/starts-after-a-question stands, the first answer about Runs is followed by the start of
every pending one. While $STAND_INS/resumes-after-a-question stands, the answer about paused Runs
is followed by every paused one going on to running. It refuses every
start whose arguments hold the text of $STAND_INS/archon-refuses. While $STAND_INS/archon-hang-start
holds `accepted`, a start records its Run, prints its acceptance and then hangs; holding `silent`,
it records its Run, prints nothing and hangs; holding anything else, it hangs before recording
anything; either way it writes its process number to $STAND_INS/archon-hang.pid first. While
$STAND_INS/archon-hold-start stands, a start waits until the file is removed, however long that
takes, which is a test's to decide. Each start's environment and folder are written to
$STAND_INS/started-<run id>.json. `archon complete [--force] <branch>` removes the worktree
standing on that branch and leaves the Run listed, as the real command does.
"""
import fcntl
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

folder, args = os.environ["STAND_INS"], sys.argv[1:]
store = os.path.join(folder, "runs.json")


def text_of(name):
    try:
        with open(os.path.join(folder, name), encoding="utf8") as handle:
            return handle.read()
    except OSError:
        return None


def shown(run):
    if "--verbose" in args or not isinstance(run, dict):
        return run
    return {key: value for key, value in run.items() if key != "nodes"}


def save(runs):
    with open(f"{store}.new", "w", encoding="utf8") as handle:
        json.dump(runs, handle)
    os.replace(f"{store}.new", store)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def hang():
    """Holds this start for a long while, past any limit a caller names; the caller ends it."""
    with open(os.path.join(folder, "archon-hang.pid"), "w", encoding="utf8") as handle:
        handle.write(str(os.getpid()))
    time.sleep(30)
    open(os.path.join(folder, "archon-hang.finished"), "w", encoding="utf8").close()


def workflow_and_message(rest):
    """The Workflow and message Archon reads: flags and their values dropped wherever they stand,
    the first remaining word is the Workflow and all the rest joined by spaces are the message."""
    value_flags = {"--project", "--branch", "-b", "--from", "--from-branch", "--base-branch", "--base", "--workflow-source", "--input", "--input-file", "--model", "--config", "--config-from-run", "--adopt", "--supersedes", "--stubs", "--item", "--conversation-id", "--cwd"}
    words, place = [], 0
    while place < len(rest):
        word = rest[place]
        if word == "--":
            words.extend(rest[place + 1:])
            break
        if word.startswith("-") and word != "-":
            place += 2 if "=" not in word and word in value_flags and place + 1 < len(rest) else 1
            continue
        words.append(word)
        place += 1
    return (words[0] if words else ""), " ".join(words[1:])


def gate(run):
    return {"kind": "attention", "form": "approval", "message": run["question"], "pausedAt": run.get("started_at"), "run": {"id": run["id"]}}


with open(os.path.join(folder, "archon.log"), "a", encoding="utf8") as log:
    log.write(json.dumps(args) + "\n")
broken = text_of("archon-broken")
if broken is not None and (not broken or (args[1] == "attention" and os.path.basename(os.getcwd()) in broken.split())):
    sys.exit("archon: the database is locked")
broken_args = text_of("archon-broken-args")
if broken_args and broken_args.strip() in " ".join(args):
    sys.exit("archon: the database is locked")
broken_after = text_of("archon-broken-after-start")
if broken_after and os.path.exists(os.path.join(folder, "archon-hang.pid")) and broken_after.strip() in " ".join(args):
    sys.exit("archon: the database is locked")
hang_args = text_of("archon-hang-args")
if hang_args and hang_args.strip() in " ".join(args):
    hang()
if args[:2] == ["workflow", "runs"]:
    slow = text_of("archon-runs-slow")
    if slow:
        os.unlink(os.path.join(folder, "archon-runs-slow"))
        time.sleep(float(slow))
if args[:2] in (["workflow", "run"], ["workflow", "resume"]):
    while text_of("archon-hold-start") is not None:
        time.sleep(0.02)
    time.sleep(float(text_of("archon-slow") or 0))
if args[1] in ("approve", "reject", "run", "resume", "pause"):
    lock = open(os.path.join(folder, "runs.lock"), "w", encoding="utf8")
    fcntl.flock(lock, fcntl.LOCK_EX)
runs = json.loads(text_of("runs.json") or "[]")
if args[:2] == ["workflow", "attention"]:
    # After the read, so that two commands started together both see the gate waiting.
    time.sleep(float(text_of("archon-slow") or 0))
    if text_of("archon-slow-marker") is not None:
        with open(os.path.join(folder, "archon-slow-finished"), "w", encoding="utf8") as handle:
            handle.write("")
if args[:2] == ["workflow", "runs"]:
    listed = [run for run in runs if "--status" not in args or run["status"] == args[args.index("--status") + 1]]
    print(json.dumps({"runs": [shown(run) for run in listed[: int(args[args.index("--limit") + 1])]]}))
    if text_of("starts-after-a-question") is not None:
        save([{**run, "status": "running"} if run["status"] == "pending" else run for run in runs])
    if text_of("resumes-after-a-question") is not None and "--status" in args and args[args.index("--status") + 1] == "paused":
        save([{**run, "status": "running"} if run["status"] == "paused" else run for run in runs])
elif args[:2] == ["workflow", "status"]:
    going = [run for run in runs if run["status"] in ("running", "paused")]
    print(json.dumps({"runs": [shown({**run, "owner": run.get("owner") or "reachable"}) for run in going]}))
elif args[:2] == ["workflow", "get"]:
    found = next((run for run in runs if run["id"].startswith(args[2])), None)
    print(json.dumps(shown(found or {"ok": False, "runId": args[2], "error": "not_found"})))
    sys.exit(0 if found else 1)
elif args[:2] == ["workflow", "attention"]:
    waiting = [run for run in runs if run["status"] == "paused" and run.get("question")]
    if len(args) > 2 and not args[2].startswith("-"):
        print(json.dumps({"ok": True, "item": next((gate(run) for run in waiting if run["id"] == args[2]), None)}))
    else:
        here = os.path.realpath(os.getcwd())
        print(json.dumps({"ok": True, "items": [gate(run) for run in waiting if os.path.realpath(run["working_path"]) == here]}))
elif args[:2] == ["workflow", "pause"] and len(args) > 2:
    found = next((run for run in runs if run["id"] == args[2]), {})
    if found.get("status") != "running":
        sys.exit(f"Error: Cannot pause run {args[2]}: only a running run can be paused.")
    by = {"declared": args[args.index("--as") + 1]} if "--as" in args else {}
    metadata = found.setdefault("metadata", {})
    if "operator_pause" in metadata:
        print(f"A pause of run {args[2]} was already requested at {metadata['operator_pause']['requested']['at']}.")
    else:
        metadata["operator_pause"] = {"requested": {"at": now_iso(), "via": "cli", "by": by}}
        save(runs)
        print(f"Pause requested for run {args[2]}.")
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
    hanging = (text_of("archon-hang-start") or "").strip()
    if hanging and hanging not in ("accepted", "silent"):
        hang()
    if args[1] == "resume":
        run = next((each for each in runs if each["id"] == args[2]), None) or {"id": args[2]}
        if run.get("status") == "running" and run.get("owner") != "unreachable":
            sys.exit(f"Run {args[2]} is still running: its owner answers on this host. Resuming it would start a second executor, so run {args[2]} was not changed. Resume it once that process is gone")
        if hanging != "silent":
            print(f"Started 'resume' for run {args[2]} in the background.", flush=True)
    else:
        stamp = now_iso()
        workflow, message = workflow_and_message(args[2:])
        if not workflow:
            # `--supersedes` alone starts the old Run again from its record.
            old = next(each for each in runs if each["id"] == args[args.index("--supersedes") + 1])
            workflow, message = old["workflow_name"], old["user_message"]
        run = {"id": f"{len(runs):08d}-1111-1111-1111-111111111111", "workflow_name": workflow, "user_message": message, "started_at": stamp, "last_activity_at": stamp}
        run["codebase_name"] = os.path.basename(os.getcwd())
        run["metadata"] = {"inputs": {"follows": next((word.partition("follows=")[2] for word in args if word.startswith("follows=")), "")}}
        if hanging != "silent":
            print(f"[workflow] Transcript: /runs/{run['id']}.jsonl", flush=True)
    run.get("metadata", {}).pop("operator_pause", None)
    save([each for each in runs if each["id"] != run["id"]] + [{**run, "status": "running", "owner": "reachable", "last_activity_at": now_iso()}])
    with open(os.path.join(folder, f"started-{run['id']}.json"), "w", encoding="utf8") as handle:
        json.dump({"env": dict(os.environ), "folder": os.getcwd()}, handle)
    if hanging:
        hang()
elif args[0] == "complete":
    # As Archon's does: a branch a Run of this stand-in holds in this repo has its worktree
    # removed; a branch it holds no environment for is Not found, exits 0 and removes
    # nothing -- the worktree git still lists on that branch stays.
    branch = next((word for word in args[1:] if not word.startswith("-")), "")
    listed = subprocess.run(["git", "worktree", "list", "--porcelain"], capture_output=True, text=True)
    held = None
    for block in listed.stdout.split("\n\n"):
        lines = block.splitlines()
        if f"branch refs/heads/{branch}" in lines:
            held = next((line[len("worktree "):] for line in lines if line.startswith("worktree ")), None)
    held_by_run = bool(held) and any(
        isinstance(run, dict) and os.path.realpath(run.get("working_path") or "") == os.path.realpath(held) for run in runs
    )
    if not held_by_run:
        print(f"Not found: {branch} (no active isolation environment)")
        print("Complete: 0 completed, 0 failed, 1 not found")
    else:
        removed = subprocess.run(["git", "worktree", "remove", "--force", held], capture_output=True, text=True)
        if removed.returncode != 0:
            sys.exit((removed.stderr or "could not remove the worktree").strip())
        print("Complete: 1 completed, 0 failed, 0 not found")
else:
    sys.exit(f"stand-in archon: no answer for {' '.join(args)}")
