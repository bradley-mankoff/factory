#!/usr/bin/env -S python3 -E -S
"""A stand-in for plain-voice-reword, answering as the real program does, for tests.

It reads one JSON object on standard input — parts, background and keep — records what it was
given as one JSON line in plain-received.jsonl under STAND_INS (when that names a folder), and
prints one JSON object: parts with the same names, reason and tokens, and the model that read
the message. The line it records adds the pi its PATH resolves and the PI_CODING_AGENT_DIR it
ran under, so a test can judge the environment the caller gave it. Its plain version prefixes
each part with "Plain words: ", keeping every quoted
passage inside it, and counts 17 tokens in and 9 out. Files under STAND_INS change its
ending, as the bad endings it stands in for: plain-hang sleeps thirty seconds, plain-hang-deaf
sleeps thirty seconds ignoring the stop signal and leaves its process number in
plain-hang-deaf.pid beside it, plain-refuse answers exit 3 with the originals, plain-empty
answers exit 4 with the originals, as a model that gave nothing does, and plain-unreadable
prints nothing readable and ends at 1. One more, plain-wait-first-release, makes its first
call wait until a plain-release-first file appears beside it (leaving plain-first-done when
released) and prefix its parts "First version: ", and every later call prefix "Second
version: " at once, so a test can end a first rewrite after a second one. plain-wait-plan makes
a call for a plan (parts holding a `problem`) wait until a plain-release-plan file appears
beside it, or thirty seconds.
"""
import json
import os
import shutil
import signal
import sys
import time

request = json.load(sys.stdin)
stand_ins = os.environ.get("STAND_INS", "")
first_version = False
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-wait-first-release")):
    started = os.path.join(stand_ins, "plain-first-started")
    if not os.path.exists(started):
        with open(started, "w", encoding="utf8") as handle:
            handle.write("started")
        first_version = True
if stand_ins:
    with open(os.path.join(stand_ins, "plain-received.jsonl"), "a", encoding="utf8") as received:
        received.write(json.dumps({**request, "pi": shutil.which("pi"), "agent_dir": os.environ.get("PI_CODING_AGENT_DIR")}) + "\n")

parts = request.get("parts") or {}
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-unreadable")):
    print("nothing readable")
    sys.exit(1)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-wait-first-release")):
    version = "First version" if first_version else "Second version"
    if first_version:
        for _ in range(300):
            if os.path.exists(os.path.join(stand_ins, "plain-release-first")):
                break
            time.sleep(0.1)
        with open(os.path.join(stand_ins, "plain-first-done"), "w", encoding="utf8") as handle:
            handle.write("done")
    print(json.dumps({
        "parts": {name: f"{version}: {text}" if text else text for name, text in parts.items()},
        "reason": "",
        "tokens": {"input": 17, "output": 9},
        "model": "the stand-in's model",
    }))
    sys.exit(0)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-hang-deaf")):
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    with open(os.path.join(stand_ins, "plain-hang-deaf.pid"), "w", encoding="utf8") as pid:
        pid.write(str(os.getpid()))
    time.sleep(30)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-hang")):
    time.sleep(30)
if stand_ins and "problem" in parts and os.path.exists(os.path.join(stand_ins, "plain-wait-plan")):
    for _ in range(300):
        if os.path.exists(os.path.join(stand_ins, "plain-release-plan")):
            break
        time.sleep(0.1)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-hold")):
    for _ in range(300):
        if os.path.exists(os.path.join(stand_ins, "plain-release")):
            break
        time.sleep(0.1)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-refuse")):
    print(json.dumps({"parts": parts, "reason": "the stand-in refused", "tokens": {"input": 17, "output": 0}, "model": "the stand-in's model"}))
    sys.exit(3)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-empty")):
    print(json.dumps({"parts": parts, "reason": "the model gave nothing", "tokens": None, "model": "the stand-in's model"}))
    sys.exit(4)

print(json.dumps({
    "parts": {name: f"Plain words: {text}" if text else text for name, text in parts.items()},
    "reason": "",
    "tokens": {"input": 17, "output": 9},
    "model": "the stand-in's model",
}))
