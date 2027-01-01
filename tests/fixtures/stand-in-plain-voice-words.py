#!/usr/bin/env -S python3 -E -S
"""A stand-in for plain-voice-words, answering as the real program does, for tests.

It keeps the record the real program keeps in plain-words-record.json under STAND_INS (no
such file is an empty record), records each call's arguments as one JSON line in
plain-words-calls.jsonl there, and answers as the settled record does (fac-as77.230.10):
with no argument it prints {"words": [...]}, most often reworded first; --know <word> and
--explain <word> set the mark (case ignored, a word not yet recorded added with counts 0)
and print that one item. A record file that cannot be read is exit 1 with the reason on
standard error, and wrong arguments are exit 2 with the reason there. Two files under
STAND_INS change its ending, as the bad endings it stands in for: plain-words-hang sleeps
thirty seconds, and plain-words-bytes prints bytes that are not UTF-8 and ends well.
"""
import json
import os
import sys
import time


def refuse(reason, status):
    """Ends with the reason on standard error, as the real program does."""
    print(reason, file=sys.stderr)
    sys.exit(status)


stand_ins = os.environ.get("STAND_INS", "")
record_path = os.path.join(stand_ins, "plain-words-record.json") if stand_ins else ""
if stand_ins:
    with open(os.path.join(stand_ins, "plain-words-calls.jsonl"), "a", encoding="utf8") as calls:
        calls.write(json.dumps({"args": sys.argv[1:]}) + "\n")

if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-words-hang")):
    time.sleep(30)
if stand_ins and os.path.exists(os.path.join(stand_ins, "plain-words-bytes")):
    sys.stdout.buffer.write(b"\xff\n")
    sys.stdout.buffer.flush()
    sys.exit(0)

args = sys.argv[1:]
if args and not (len(args) == 2 and args[0] in ("--know", "--explain") and args[1]):
    refuse("plain-voice-words takes no argument, --know <word> or --explain <word>", 2)

words = []
if stand_ins and os.path.exists(record_path):
    try:
        with open(record_path, encoding="utf8") as handle:
            record = json.loads(handle.read())
    except (OSError, ValueError) as error:
        refuse(f"plain-voice-words: the words record could not be read ({error})", 1)
    if not isinstance(record, dict) or not isinstance(record.get("words"), list):
        refuse("plain-voice-words: the words record could not be read (it holds no list of words)", 1)
    words = record["words"]

most_first = sorted(words, key=lambda one: one.get("reworded", 0), reverse=True)
if not args:
    print(json.dumps({"words": most_first}))
    sys.exit(0)

mark = "known" if args[0] == "--know" else "explain"
item = next((one for one in words if str(one.get("word", "")).casefold() == args[1].casefold()), None)
if item is None:
    item = {"word": args[1], "reworded": 0, "kept": 0, "mark": mark, "last": None, "examples": []}
    words.append(item)
else:
    item["mark"] = mark
if stand_ins:
    with open(record_path, "w", encoding="utf8") as handle:
        handle.write(json.dumps({"words": words}, indent=2) + "\n")
print(json.dumps(item))
