"""The link to the other Mac's GM.

`factory gm-send "<line>" [files or folders...]` sends one line, and any files or folders
named after it, to the other Mac's GM (fac-as77.48.1; files in fac-as77.48.2): the two-
computer link of fac-as77.48, beside the single-Mac Factory above, which needs no peer and
works unchanged without one. The peer is the Profile's GM_PEER line, the other Mac's ssh
host or user@host; missing or empty, the command refuses, sends nothing and calls no ssh.
It checks every named local path here first, then runs the peer's receiving helper,
bin/gm-receive, over ssh without prompts, naming this Mac and the line, each quoted so
nothing in the line is read as a command. With files, it first asks the helper to confirm
the peer is ready, writing nothing, then streams the files to it; the helper lands each
one in its own ~/Downloads (created if missing, a taken name suffixed -2, -3), refuses a
destination inside a git working tree, and leaves the line as one Notice for its GM
through its own tell-pm listing each exact destination path. This command prints those
paths, its confirmation and exit 0 once the peer confirms, and waits for nothing further.
Any failure -- a missing local path, ssh unreachable, the helper absent, the peer GM not
running or not reading Notices, a destination in a git tree, a failed copy -- prints one
clear error, sends nothing and exits nonzero, removing any copies already made. Nothing
is ever typed into a pane, on either Mac. A reply from the other GM is another
`factory gm-send` from there.
"""
import os
import shlex
import socket
import subprocess
import sys
import tarfile
import tempfile

from factory_core import settings
from factory_core.place import verb_usage


def sending_mac():
    """This Mac's name as the other Mac's GM will read it in its Notice: the hostname.

    The `hostname` command answers it, as it does on any Mac's terminal; a Mac with no
    hostname command falls back to the name this process was given.
    """
    try:
        result = subprocess.run(["hostname"], capture_output=True, text=True)
        name = result.stdout.strip().split(".")[0]
    except OSError:
        name = ""
    return name or socket.gethostname().split(".")[0] or "the other Mac"


def gm_send(argv):
    """Sends one line, and any named files or folders, to the peer Mac's GM.

    `factory gm-send "<line>" [files or folders...]` (fac-as77.48.1; files in
    fac-as77.48.2). The first argument is the line; every argument after it names a
    file or folder on this Mac to send with it. Each named path is checked here,
    before anything crosses the network: it must exist and have a name to land under
    in the peer's Downloads. The peer is GM_PEER in this Mac's Profile. The line
    crosses ssh as quoted arguments to the peer's own bin/gm-receive, so words in the
    line reach the peer as the words they are and cannot run as commands on either
    Mac; the helper's path keeps its $HOME double-quoted so the peer's shell names its
    own installed Factory, whatever this Mac's home is. The ssh calls allow ten
    seconds to connect, so a peer that silently drops packets fails in seconds with
    the one clear error below instead of hanging.

    With files to send, this side first asks the helper --check, which confirms the
    peer GM is running and reads Notices and that ~/Downloads there does not sit
    inside a git working tree, writing nothing; only then does it write the whole
    tar of the items, each under its own basename, to a local temporary file and
    stream that finished file to the helper's stdin on a second ssh call, so every
    local read is done before anything crosses to the peer.
    The helper places each item in the peer's ~/Downloads (a name already taken gets
    a -2, -3 suffix), leaves one Notice naming the sending Mac, the line and each
    exact destination path, and prints those paths back; this command prints them
    and exits 0 once the peer confirms. Success for a line alone is the peer
    confirming over ssh that its Notice is written. A failure at any step, this side
    or the peer's, is one `factory: gm-send:` line on stderr and an exit of 1, and
    nothing copied or left anywhere: the helper removes any copies it made. When the
    peer's shell answers 127 — its own "no such file or directory" for the helper
    itself — the error says plainly that the other Mac has no gm-receive, not the
    shell's message.
    """
    line = " ".join((argv[0] if argv else "").splitlines()).strip()
    if not line:
        sys.exit(f"factory: gm-send needs the line to send\n{verb_usage('gm-send')}")
    items = []
    for named in argv[1:]:
        shown = " ".join(named.splitlines())
        if not os.path.exists(named):
            sys.exit(f"factory: gm-send: no such file or folder: {shown}; nothing was sent")
        base = os.path.basename(os.path.normpath(named))
        if "\n" in base or "\r" in base:
            # A line break in the name could not be listed exactly in the one-line
            # Notice or printed back exactly, so it is refused here, before ssh.
            sys.exit(
                f"factory: gm-send: cannot send {shown}: its name has a line break, so its "
                "destination path could not be listed exactly; nothing was sent"
            )
        if base in ("", ".", ".."):
            sys.exit(
                f"factory: gm-send: cannot send {shown}: it has no name to land under "
                "in the other Mac's Downloads; nothing was sent"
            )
        items.append((named, base))
    peer = settings.get_value("GM_PEER").strip()
    if not peer:
        sys.exit(
            "factory: gm-send: no peer Mac is named: set GM_PEER in "
            "~/.config/factory/profile to the other Mac's ssh host (or user@host), "
            "then try again; nothing was sent"
        )
    helper = '"$HOME/.local/share/factory/bin/gm-receive"'
    sender = sending_mac()
    ssh_args = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", peer]

    def remote_command(check=False, item_basenames=()):
        # The one way the remote helper command is built: its path, --check when the
        # peer is only being asked whether it is ready, then this Mac's name, the
        # line and any item names, each quoted so words reach the peer as words.
        words = [helper]
        if check:
            words.append("--check")
        words.append(shlex.quote(sender))
        words.append(shlex.quote(line))
        words.extend(shlex.quote(base) for base in item_basenames)
        return " ".join(words)

    def run_ssh(arguments, **options):
        try:
            return subprocess.run(arguments, **options)
        except OSError as error:
            sys.exit(f"factory: gm-send: could not run ssh to {peer}: {error}; nothing was sent")

    def fail(returncode, answered_text, what):
        if returncode == 127:
            sys.exit(
                f"factory: gm-send: the other Mac at {peer} has no gm-receive helper "
                "installed, so nothing was sent"
            )
        answered = [text.strip() for text in answered_text.splitlines() if text.strip()]
        detail = answered[-1] if answered else f"ssh to {peer} failed"
        # The peer's own error ends in a period and already ends with its assurance
        # that nothing landed — "nothing was sent" or "no Notice was left" from its
        # readiness refusals, "nothing was left" from its tar refusals — so strip
        # that period and do not say it again in other words: one clean line.
        if detail.endswith("."):
            detail = detail[:-1]
        ending = (
            ""
            if detail.endswith(("nothing was sent", "no Notice was left", "nothing was left"))
            else "; nothing was sent"
        )
        sys.exit(f"factory: gm-send: the GM at {peer} did not take {what}: {detail}{ending}")

    if not items:
        remote = remote_command()
        result = run_ssh(ssh_args + [remote], capture_output=True, text=True)
        if result.returncode != 0:
            fail(result.returncode, result.stderr or result.stdout, "the line")
        print(f"factory: gm-send: sent to the GM at {peer}: {line}")
        return

    check_remote = remote_command(check=True)
    result = run_ssh(ssh_args + [check_remote], capture_output=True, text=True)
    if result.returncode != 0:
        fail(result.returncode, result.stderr or result.stdout, "the line and files (the peer is not ready)")

    remote = remote_command(item_basenames=[base for _, base in items])
    # The whole tar is written to a local temporary file before the second ssh
    # call, so every local read is done before anything crosses to the peer: a
    # file that cannot be read partway through a folder then fails here, with
    # nothing sent at all, instead of leaving the peer helper to guess whether
    # a truncated tar was whole. Streaming the finished file as ssh's stdin
    # also means this side never writes into a pipe the peer may have closed by
    # refusing, so a refusal on the second call is reported in the peer's own
    # words below, not as a broken pipe here.
    with tempfile.TemporaryFile() as archive_file:
        try:
            with tarfile.open(fileobj=archive_file, mode="w", dereference=True) as archive:
                for named, base in items:
                    archive.add(named, arcname=base)
        except (OSError, tarfile.TarError) as error:
            detail = " ".join(str(error).splitlines()) or "the files could not be read"
            sys.exit(
                f"factory: gm-send: could not send the files to the GM at {peer}: {detail}; "
                "nothing was left on the other Mac"
            )
        archive_file.flush()
        archive_file.seek(0)
        with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
            result = run_ssh(ssh_args + [remote], stdin=archive_file, stdout=out, stderr=err)
            returncode = result.returncode
            out.seek(0)
            destinations = [
                text for text in out.read().decode("utf-8", "replace").splitlines() if text
            ]
            err.seek(0)
            err_text = err.read().decode("utf-8", "replace")
    if returncode != 0:
        fail(returncode, err_text, "the line and files")
    if len(destinations) != len(items):
        sys.exit(
            f"factory: gm-send: the GM at {peer} took the files but named no destination "
            "for each of them; look in its ~/Downloads"
        )
    print(f"factory: gm-send: sent to the GM at {peer}: {line}")
    for destination in destinations:
        print(destination)
