/**
 * The one herdr stand-in the stale-Manager restart tests share
 * (tests/restart-stale-managers.test.ts and tests/factory-update.test.ts,
 * fac-as77.127.4): a Python program a test puts first on PATH as `herdr`, answering
 * pane reads, listings and runs from fixture files named by environment variables
 * (HERDR_LOG, HERDR_PANES_FILE, HERDR_READS_DIR, HERDR_FOREGROUND_FILE,
 * HERDR_LIST_FAIL_FILE and HERDR_FAIL_RUN_FILE), logging every call to HERDR_LOG.
 * A `/quit` takes pi out of a pane's foreground and a Manager start command puts
 * it back, so a test reads back the quit and start calls a command made, never
 * its internals. The body carries no shebang line: a caller writes it under the
 * interpreter line it wants, as tests/fixtures/install-mac.ts's `stub` helper
 * does. This replaces the two copies of the same stand-in the restart and
 * factory update tests each kept, which could drift apart.
 */
export const herdrStandIn = `import json, os, sys
with open(os.environ["HERDR_LOG"], "a") as log:
    log.write(" ".join(sys.argv[1:]) + "\\n")
args = sys.argv[1:]
def fixture_map(name):
    path = os.environ.get(name, "")
    if path and os.path.exists(path):
        return json.load(open(path))
    return {}
if args[:2] == ["pane", "list"]:
    fail = os.environ.get("HERDR_LIST_FAIL_FILE", "")
    if fail and os.path.exists(fail):
        print("herdr: pane list could not be read", file=sys.stderr)
        sys.exit(1)
    panes = json.load(open(os.environ["HERDR_PANES_FILE"]))
    print(json.dumps({"result": {"panes": panes}}))
elif args[:2] == ["pane", "read"]:
    path = os.path.join(os.environ["HERDR_READS_DIR"], args[2].replace(":", "_") + ".txt")
    sys.stdout.write(open(path).read() if os.path.exists(path) else ("\\u2500" * 40 + "\\n\\n" + "\\u2500" * 40 + "\\n"))
elif args[:2] == ["pane", "process-info"]:
    foreground = fixture_map("HERDR_FOREGROUND_FILE")
    pane = args[args.index("--pane") + 1] if "--pane" in args else ""
    entry = foreground.get(pane, {"argv0": "pi", "pid": 4242})
    if entry == "unreadable":
        print("herdr: process-info could not be read", file=sys.stderr)
        sys.exit(1)
    if isinstance(entry, str):
        entry = {"argv0": entry, "pid": 4242}
    entries = entry if isinstance(entry, list) else [entry]
    print(json.dumps({"result": {"process_info": {"foreground_processes": entries}}}))
elif args[:2] == ["pane", "run"]:
    pane_id = args[2] if len(args) > 2 else ""
    command = args[3] if len(args) > 3 else ""
    fail_file = os.environ.get("HERDR_FAIL_RUN_FILE", "")
    failing = []
    if fail_file and os.path.exists(fail_file):
        failing = [line.strip() for line in open(fail_file) if line.strip()]
    if command != "/quit" and pane_id in failing:
        print("herdr: pane run refused", file=sys.stderr)
        sys.exit(1)
    foreground = fixture_map("HERDR_FOREGROUND_FILE")
    path = os.environ.get("HERDR_FOREGROUND_FILE", "")
    if command == "/quit":
        foreground[pane_id] = {"argv0": "zsh", "pid": 4242}
    elif "project-manager" in command:
        foreground[pane_id] = {"argv0": "pi", "pid": 4242}
    if path:
        json.dump(foreground, open(path, "w"))
    print('{"result":{}}')
else:
    print('{"result":{}}')
`;
