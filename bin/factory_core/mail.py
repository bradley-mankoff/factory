"""A finished file, mailed to the person and to nobody else.

`factory mail "<note>" <file>...` mails one or more files, with the note as the
body, through gog under the sign-in gog already has. The verb takes no address:
the one recipient is MAIL_ADDRESS in this Mac's Profile, read through
factory_core/settings.py like every other setting, so a misheard or false request
can reach nobody else. Every check that can be made here is made before gog is
asked to send, and each refusal before the send says which check failed, what to
do about it and that nothing was sent: each file must
be there and be a file, the files together must fit in 25 MB of mail, an address
must be set, gog must be installed, and `gog auth list` must name a signed-in
account. A file name holding a comma needs one check more, because gog versions
disagree about `--attach`: the gog on this Mac splits the value at commas, a
later one reads commas literally, and escaping for the first would mangle the
name on the second. When a name holds a comma, this verb asks the installed gog
by dry run how it reads one, escapes the commas only if it splits them, and
refuses with a rename where no escaping reads back as the name (a backslash
standing directly before a comma, on a splitting gog) or where gog cannot be
asked. The send itself is one gog call run without a shell, its recipient,
subject and body as `--flag=value` words and each file as one `--attach=`
word, so a note or a file name beginning with a flag, or holding quotes,
backticks, a dollar sign or a line break, reaches gog as the words they are and
runs nothing. Only gog's own answer can still stop a send that passed every
check, and what that answer proves decides the wording: exit 4 (auth) alone
keeps the assurance that nothing was sent, because an auth failure means gog
made no authenticated send. Every other failure after the send was handed to
gog — no answer at all, exit 8 (retryable), exit 1, which is how gog v0.35.0
answers a connection dropped after the request went out, or any other exit —
cannot tell whether the mail went, so its refusal passes gog's own words on
where gog answered, says the mail may have gone, and tells the person to check
the Sent folder of the account gog sends from before sending again, lest the
file go twice.
A file that went stands in the news (factory_core/news.py) under its name and the
time the news carries, and the address stands nowhere in it.

The note itself goes through the plain-words caller (factory_core/plain.py) after
every check above: on `on` the body is his version with the original note under it,
and on record and off it is the note byte for byte as written; a failing rewriter
sends the original marked "Not reworded", so the mail still goes.
"""
import json
import os
import shutil
import sys

from factory_core import news, plain, settings
from factory_core.place import verb_usage
from factory_core.reads import run_bounded


# The most mail can carry: Gmail takes no message over 25 MB, attachments included.
MAIL_LIMIT_BYTES = 25 * 1024 * 1024

# The one subject every mailed file carries, the dry-run probe included.
MAIL_SUBJECT = "A file you asked for"


def _one_line(text):
    """One name or answer as one line: its line breaks are spaces, so a refusal or a report stays one line."""
    return " ".join(text.splitlines())


def _refuse(message):
    """Ends the verb with one `factory: mail:` line on stderr."""
    sys.exit(f"factory: mail: {message}")


def _refuse_may_have_gone(said):
    """Refuses a send whose fate is unknown, saying where to look before trying again."""
    _refuse(f"{said}; this mail may have gone, so check the Sent folder of the account gog sends from before sending again")


def _no_sign_in():
    """The refusal for a gog with no usable sign-in, saying how to make one."""
    _refuse(
        "gog has no account signed in on this Mac; sign in with `gog login <your Google mail address>`, "
        "then try again; nothing was sent"
    )


def _gog_attachments(gog, address, value):
    """What the installed gog reads one --attach value as, asked by dry run, or None when it cannot be asked or understood.

    The dry run sends nothing and answers with the request gog would make, so
    its attachments list is gog's own reading of the value: `["a,b"]` where
    commas are literal, `["a", "b"]` where they split. An answer in any other
    shape is None, and the caller refuses rather than guess.
    """
    command = [
        gog, "gmail", "send", "--json", "--dry-run", f"--to={address}",
        f"--subject={MAIL_SUBJECT}", "--body=checking a file name", f"--attach={value}", "--no-input",
    ]
    try:
        probed = run_bounded(command, default_timeout=30)
    except OSError:
        return None
    if probed is None or probed.returncode != 0:
        return None
    try:
        attachments = json.loads(probed.stdout)["request"]["attachments"]
    except (KeyError, TypeError, ValueError):
        return None
    return attachments if isinstance(attachments, list) and all(isinstance(one, str) for one in attachments) else None


def _escaped_for_splitting_gog(named):
    """A path with its commas escaped for a gog that splits --attach at commas, or None where no escaping reads back as the path.

    A splitting gog reads a comma as a split unless an odd run of backslashes
    stands before it, and drops one of those backslashes; so each comma here
    gains one backslash behind whatever run it already has. Where that run was
    odd to begin with, no added backslash reads back as the path, and None says
    the name itself must change.
    """
    escaped = []
    index = 0
    while index < len(named):
        if named[index] == "\\":
            end = index
            while end < len(named) and named[end] == "\\":
                end += 1
            if end < len(named) and named[end] == ",":
                if (end - index) % 2:
                    return None
                escaped.append("\\" * (end - index + 1) + ",")
                index = end + 1
            else:
                escaped.append(named[index:end])
                index = end
        elif named[index] == ",":
            escaped.append("\\,")
            index += 1
        else:
            escaped.append(named[index])
            index += 1
    return "".join(escaped)


def mail(argv):
    """`factory mail "<note>" <file>...`: mail the files to MAIL_ADDRESS, and to nobody else."""
    note = argv[0] if argv else ""
    files = argv[1:]
    if not note.strip() or not files:
        sys.exit(f"factory: mail needs a note and at least one file\n{verb_usage('mail')}")

    names = []
    total = 0
    for named in files:
        shown = _one_line(named)
        if not os.path.exists(named):
            _refuse(f"no such file: {shown}; nothing was sent")
        if not os.path.isfile(named):
            _refuse(f"not a file: {shown}; mail a file, not a folder; nothing was sent")
        try:
            total += os.path.getsize(named)
        except OSError as error:
            _refuse(f"could not read {shown} ({error}); nothing was sent")
        names.append(os.path.basename(named) or shown)
    if total > MAIL_LIMIT_BYTES:
        _refuse(
            f"the files are too large for mail ({', '.join(_one_line(name) for name in names)} come to more than "
            "25 MB, the most mail can carry); send smaller files, or fewer at a time; nothing was sent"
        )

    address = settings.get_value("MAIL_ADDRESS").strip()
    if not address:
        _refuse(
            "no mail address is set on this Mac, so no file can be mailed; set one with "
            "`factory settings MAIL_ADDRESS <address>`, then try again; nothing was sent"
        )

    gog = shutil.which("gog")
    if not gog:
        _refuse(
            "gog is not installed on this Mac; install the gog command (the Google command-line tool), "
            "sign in to it, then try again; nothing was sent"
        )

    try:
        listed = run_bounded([gog, "auth", "list", "--no-input"], default_timeout=30)
    except OSError as error:
        _refuse(f"gog could not be run here ({error}); check gog is installed, then try again; nothing was sent")
    if listed is None:
        _refuse("gog did not answer who is signed in; try again in a moment; nothing was sent")
    if listed.returncode != 0 or not any(line.strip() for line in listed.stdout.splitlines()):
        _no_sign_in()

    # A name holding a comma goes to gog only in the form this gog reads back
    # as that name, which the dry runs in _gog_attachments establish: literal
    # names on a gog that reads commas literally, escaped names on one that
    # splits them (proved by a second dry run), and a refusal where neither
    # holds or gog cannot be asked at all.
    attach = list(files)
    if any("," in named for named in files):
        read_as = _gog_attachments(gog, address, "a,b")
        if read_as == ["a", "b"] and _gog_attachments(gog, address, "a\\,b") == ["a,b"]:
            encoded = []
            for named in files:
                escaped = _escaped_for_splitting_gog(named)
                if escaped is None:
                    _refuse(
                        f"cannot mail {_one_line(named)}: its name holds a backslash directly before a comma, "
                        "which this gog cannot read back as that name; rename the file without that, then try again; nothing was sent"
                    )
                encoded.append(escaped)
            attach = encoded
        elif read_as != ["a,b"]:
            _refuse(
                "could not check how gog reads a file name with a comma in it; rename the file without a comma, "
                "then try again; nothing was sent"
            )

    # The note is reworded here, after every check above and before the send, through
    # plain.py like every other text: on `on` his version goes out with the original
    # note under it, or the original marked "Not reworded" where the rewrite failed, so
    # no failure of the rewriter holds the mail back; on record and off the body is the
    # note byte for byte as written (record keeps its version in the background).
    plain.reword_text(note, "mail", repo=os.getcwd())
    shown = plain.shown_for_text(note)
    shown_note = note
    if shown.get("not_reworded"):
        shown_note = f"Not reworded\n\n{note}"
    elif shown.get("text", note) != note:
        shown_note = f"{shown['text']}\n\n{note}"

    # One call, built here: the recipient is the setting's address and nothing a
    # caller said, the body is the note as shown above, and each file travels as
    # one --attach=value word, so no argument can become a flag gog reads instead.
    command = [
        gog,
        "gmail",
        "send",
        f"--to={address}",
        f"--subject={MAIL_SUBJECT}",
        f"--body={shown_note}",
        *[f"--attach={named}" for named in attach],
        "--no-input",
    ]
    try:
        # A write, not a read: track=False, so no stop signal ends it mid-send.
        sent = run_bounded(command, default_timeout=120, track=False)
    except OSError as error:
        _refuse(f"gog could not be run here ({error}); check gog is installed, then try again; nothing was sent")
    if sent is None:
        _refuse_may_have_gone("gog did not answer within two minutes")
    if sent.returncode == 4:
        # Auth (exit 4): the sign-in went away between the asking and the sending,
        # so gog made no authenticated send and _no_sign_in keeps its assurance.
        _no_sign_in()
    if sent.returncode != 0:
        # Every other exit is may-have-gone (see the docstring): from the exit
        # alone, exit 1's dropped connection cannot be told from a local refusal.
        answered = [line.strip() for line in (sent.stderr or sent.stdout).splitlines() if line.strip()]
        detail = answered[-1] if answered else f"gog failed with exit {sent.returncode}"
        if detail.endswith("."):
            detail = detail[:-1]
        _refuse_may_have_gone(f"gog's send failed: {detail}")

    news.happened(news.MAILED, "factory", f"A file was mailed to the person: {', '.join(names)}")
    print(f"factory: mail: sent {', '.join(_one_line(name) for name in names)} to the address set on this Mac")
