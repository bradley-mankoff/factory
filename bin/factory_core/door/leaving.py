"""The one place facts leave this Mac through the assistant door.

Every tool's answer passes through `leave` before it is sent: owner, author, assignee and
created_by fields are dropped at any depth, text shaped like a password or key is blanked, and
the answer is stamped with the time its facts were read. No tool blanks or stamps by itself, so
a later tool inherits all three by going through here.

Blanking runs the ready-made detector detect-secrets (1.5.0) and, beside it, the shapes it does
not know but a Mac running the Factory is likely to hold. Each of those but one is matched by the
fixed beginning its issuer gives it (the beginnings stand in one plain list, KEY_BEGINNINGS
below), followed by 16 or more letters, digits, hyphens and underscores holding at least one
digit or capital letter, blanked to the end of that run. The one apart is hf_: a real Hugging
Face key is hf_ followed by at least 30 letters and digits with no underscore, and only that is
blanked, so an ordinary program name such as hf_quantizer_config_v2 stands unchanged. Where
one of the others and a name that starts like it pull apart, that one is blanked: a key that
passes does harm and a name blanked by mistake does not. What has no such beginning keeps a
pattern of its own: an older OpenCode key (sk- with 64 letters and digits), a password in an
address with no user name (redis://:password@host), and private key blocks, two kinds of which
the detector's header list misses (an encrypted block, and a
PuTTY-User-Key-File-3 key, which has no END line). A password written as an ordinary word
(`password = hunter2`) is still not found: no keyword or entropy detector runs here, because those
blank ordinary words and identifiers all over honest answers. The person is told so where the door
is opened. What is blanked stands as `[REDACTED]`, never silently absent.
"""
import datetime
import re
import threading

from detect_secrets.core.scan import scan_line
from detect_secrets.plugins.private_key import PrivateKeyDetector
from detect_secrets.settings import transient_settings

# Every shaped-key detector detect-secrets ships, each matching a key by the pattern its issuer gives
# it — password-in-a-URL included. Left out on purpose: the keyword and entropy detectors (they blank
# ordinary words and identifiers, for the reason at the top) and the public-IP detector (an address is
# not a secret). The shapes it does not know stand beside this list, in EXTRA_SHAPES below.
DETECTORS = [
    "AWSKeyDetector",
    "ArtifactoryDetector",
    "AzureStorageKeyDetector",
    "BasicAuthDetector",
    "CloudantDetector",
    "DiscordBotTokenDetector",
    "GitHubTokenDetector",
    "GitLabTokenDetector",
    "IbmCloudIamDetector",
    "IbmCosHmacDetector",
    "JwtTokenDetector",
    "MailchimpDetector",
    "NpmDetector",
    "OpenAIDetector",
    "PrivateKeyDetector",
    "PypiTokenDetector",
    "SendGridDetector",
    "SlackDetector",
    "SoftlayerDetector",
    "SquareOAuthDetector",
    "StripeDetector",
    "TelegramBotTokenDetector",
    "TwilioKeyDetector",
]

# KEY_BEGINNINGS: the beginnings in the rule at the top of this file. What is new here is only
# that no boundary is asked for on their left, so a key right after an escaped line end in saved
# conversation text (a backslash and an n, as JSON holds a line end) is still matched, and that a
# ya29. token's later parts also take a full stop. Of the patterns of their own in EXTRA_SHAPES
# below, the address password alone names its parts, so blanking it leaves the address round the
# password standing, and hf_ stands there too, for the reason at the top.
KEY_BEGINNINGS = [
    "github_pat_",
    "sk-ant-",
    "AIza",
    "ya29.",
    "tskey-",
    "oc_sk_",
    "sk-or-",
    "sk-proj-",
    "sk-svcacct-",
    "GOCSPX-",
    "sk-admin-",
    "xai-",
    "apikey_",
]

EXTRA_SHAPES = [
    re.compile(
        rf"{re.escape(beginning)}(?=[A-Za-z0-9_.-]*[A-Z0-9])[A-Za-z0-9_.-]{{16,}}"
        if beginning == "ya29."
        else rf"{re.escape(beginning)}(?=[A-Za-z0-9_-]*[A-Z0-9])[A-Za-z0-9_-]{{16,}}"
    )
    for beginning in KEY_BEGINNINGS
] + [
    re.compile(r"hf_[A-Za-z0-9]{30,}"),
    re.compile(r"sk-[A-Za-z0-9]{64}\b"),
    re.compile(r"(?P<head>[A-Za-z][A-Za-z0-9+.-]{0,20}://:)(?P<password>(?![0-9]+(?:[/\",]|$))[^@\s]+)(?P<tail>@)"),
]

# The fields that name who owns a piece of work, and created_by, which holds the person's name. They
# never leave: the assistant needs the work, not the person's addresses or name on it.
DROPPED = {"owner", "author", "assignee", "created_by"}

# What one blanked secret stands as.
BLANKED = "[REDACTED]"

# The characters a key is made of, so a match the detector reports by a piece of itself (a GitHub
# token reports its `ghp` prefix) is blanked whole, out to the edges of the token it stands in.
TOKEN_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-./+=")

# detect-secrets keeps its settings in one module-global, entered per blanking below; two tool
# calls at once would swap each other's settings mid-scan and could scan with no detectors at all,
# which answers nothing found. One lock around the blanking makes the swap and the scan one step.
_BLANKING = threading.Lock()


def unreadable(source, detail):
    """One part that could not be read, in the one shape every tool answers with.

    A part that could not be read is named here instead of standing in the answer as empty, so an
    old or broken reading never looks like nothing there.
    """
    return {"source": source, "detail": str(detail)}


# Every header that opens a private key block: the patterns PrivateKeyDetector matches a key by
# (BEGIN DSA PRIVATE KEY, BEGIN PGP PRIVATE KEY BLOCK, the SSH2 header, PuTTY-User-Key-File-2 and
# the rest), beside the two kinds its list misses — an encrypted block (BEGIN ENCRYPTED PRIVATE
# KEY, whose END line is read off its header like the others) and PuTTY-User-Key-File-3 (and -1,
# the same file with no END line). Each header stands beside the END marker of its kind, read off
# the header by its BEGIN word. A header with no END marker of its kind (PuTTY's file has none)
# blanks to the end of the text it stands in. Each kind opens on its own whole header: a block
# must not open only where some narrower pattern of ours happens to end in PRIVATE KEY-----,
# which is how the PGP, SSH2 and PuTTY bodies once left while their headers were blanked.
_KEY_HEADERS = [
    *PrivateKeyDetector.denylist,
    re.compile(r"BEGIN ENCRYPTED PRIVATE KEY"),
    re.compile(r"PuTTY-User-Key-File-[13]"),
]
_KEY_END_OF = {
    pattern: ("END " + pattern.pattern[len("BEGIN "):]) if pattern.pattern.startswith("BEGIN ") else None
    for pattern in _KEY_HEADERS
}


def _blank_line(line):
    """One line with every occurrence of every secret the detector finds in it blanked.

    Every occurrence, because the detector gives no position: a password that is also the user name
    (postgres://postgres:postgres@…) stands in the line twice, and blanking only where find() first
    lands leaves the password standing. Each occurrence is widened rightward over token characters,
    because some detectors report a secret by a piece of itself (a GitHub token by its ghp prefix)
    and the whole token is the secret. All spans are taken from one scan and blanked together, then
    the line is rescanned: blanking one secret at a time, in whatever order the detector hands them
    back, can erase a user name and with it the URL shape the next secret's pattern needs — its
    password would then never be found at all.

    The shapes the detector does not know (EXTRA_SHAPES, the address password among them) are
    blanked after it, on the line it leaves: their patterns match whole tokens where they stand,
    so they need no position and cannot disturb a URL shape the detector still has to
    read.
    """
    for _ in range(len(line) + 10):
        spans = []
        for found in scan_line(line):
            secret = found.secret_value
            if not secret:
                continue
            at = line.find(secret)
            while at >= 0:
                end = at + len(secret)
                while end < len(line) and line[end] in TOKEN_CHARS:
                    end += 1
                spans.append((at, end))
                at = line.find(secret, at + len(secret))
        if not spans:
            break
        spans.sort()
        merged = []
        for start_at, end_at in spans:
            if merged and start_at <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], end_at))
            else:
                merged.append((start_at, end_at))
        for start_at, end_at in reversed(merged):
            line = line[:start_at] + BLANKED + line[end_at:]
    for shape in EXTRA_SHAPES:
        if "password" in shape.groupindex:
            line = shape.sub(lambda match: match.group("head") + BLANKED + match.group("tail"), line)
        else:
            line = shape.sub(BLANKED, line)
    return line


def _framed_start(text, at, floor):
    """Where a key block starts in its text: at its header, taking the dashes (and the spaces round
    them, where a header is written `---- BEGIN ... ----`) that frame the header with it."""
    start = at
    while start > floor and text[start - 1] == " ":
        start -= 1
    dashes = start
    while start > floor and text[start - 1] == "-":
        start -= 1
    if start < dashes:
        return start
    return at


def _framed_end(text, at):
    """Where a key block ends in its text: past its END marker and the dashes (and spaces round them)
    that frame that marker, never past a following word."""
    end = at
    while end < len(text) and text[end] == " ":
        end += 1
    dashes = end
    while end < len(text) and text[end] == "-":
        end += 1
    return end if end > dashes else at


def _opening_at(text, pos):
    """The earliest key block header in a text at or after `pos`, as (match, pattern), or None.

    Where two headers start at the one place, the longer header is the one that stands, as
    `_blank_private_keys` has always read them.
    """
    opening = None
    for pattern in _KEY_HEADERS:
        match = pattern.search(text, pos)
        if match is None:
            continue
        if opening is None or match.start() < opening[0].start() or (match.start() == opening[0].start() and match.end() > opening[0].end()):
            opening = (match, pattern)
    return opening


def key_block_spans(text):
    """Where the private key blocks stand in a text: (spans, still_open).

    Each span is a block's (start, end) in this text, its header and END marker framed as
    `_blank_private_keys` frames them, as one reading of what a block is and where it ends.
    A block still open at the text's end runs to that end, with `still_open` then true: it has
    no END marker of its kind in this text (an encrypted or PuTTY block cut off), and runs to
    the end, as blanking does.
    """
    spans, pos = [], 0
    while pos < len(text):
        opening = _opening_at(text, pos)
        if opening is None:
            break
        match, pattern = opening
        start = _framed_start(text, match.start(), pos)
        ends = _KEY_END_OF[pattern]
        end_at = text.find(ends, match.end()) if ends is not None else -1
        if end_at < 0:
            spans.append((start, len(text)))
            return spans, True
        pos = _framed_end(text, end_at + len(ends))
        spans.append((start, pos))
    return spans, False


def _blank_private_keys(text):
    """One text with every private key block blanked whole, on every header in _KEY_HEADERS.

    Each block runs from its header to that kind's END marker — the
    dashes round either taken with it, so two keys whose END and BEGIN share a line, or two key files
    joined without a final newline, are each blanked whole — or to the end of this text where no END
    marker of its kind stands, which is a PuTTY key file's case and the safe side for a cut-off key.
    The blocks are key_block_spans' spans, here as everywhere.
    """
    spans, _inside = key_block_spans(text)
    if not spans:
        return text
    pieces, pos = [], 0
    for span_start, span_end in spans:
        pieces.append(text[pos:span_start])
        pieces.append(BLANKED)
        pos = span_end
    pieces.append(text[pos:])
    return "".join(pieces)


def blank(text):
    """One text with every secret-shaped text in it blanked whole.

    This is the one blanking `leave` applies to every string it sends, taken here for a caller
    that must blank a whole text before it cuts or searches it (a person's file): blanking first
    and cutting afterwards means no cut can strip a secret of the context its detector needs, and
    blanking a blanked text changes nothing, so the cut parts can go through `leave` again.
    """
    # filters_used empty, as in leave(): nothing leaving this Mac is allowed through.
    with _BLANKING, transient_settings(
        {"plugins_used": [{"name": name} for name in DETECTORS], "filters_used": []}
    ):
        return _blank(text)


def _blank(text):
    """One text with every secret-shaped text in it blanked, private key blocks first and whole.

    A private key's body lines match no shape of their own, so blocks on every header in
    _KEY_HEADERS are blanked over the whole text before anything else is looked for — every block,
    wherever its header and END lines fall, two sharing a line included — and a block with no END marker of
    its kind blanks the rest of this one text, which is the safe side to err on. Only then is each
    line scanned for the other shapes, so a secret standing before a key header on the same line is
    blanked too, open block or not.
    """
    text = _blank_private_keys(text)
    return "\n".join(_blank_line(line) for line in text.split("\n"))


def _walk(value):
    """A copy of one fact with the dropped fields gone and every text blanked."""
    if isinstance(value, dict):
        return {key: _walk(each) for key, each in value.items() if key not in DROPPED}
    if isinstance(value, (list, tuple)):
        return [_walk(each) for each in value]
    if isinstance(value, str):
        return _blank(value)
    return value


def leave(facts, read_at=None):
    """What may leave this Mac: facts with the dropped fields gone, secrets blanked, and the time read.

    `read_at` is when the facts were read; left out, it is now, the moment they leave. An answer that
    already carries `unreadable` parts keeps them, blanked and stamped like everything else.
    """
    # filters_used empty: detect-secrets' default filters are for scanning source files — above all
    # its allowlist, which passes a key through whole on any line carrying `# pragma: allowlist
    # secret`, a marker copied code carries all over. Nothing leaving this Mac is allowed through.
    with _BLANKING, transient_settings(
        {"plugins_used": [{"name": name} for name in DETECTORS], "filters_used": []}
    ):
        left = _walk(facts)
    if not isinstance(left, dict):
        left = {"facts": left}
    left["read_at"] = read_at or read_moment()
    return left


def read_moment():
    """Now, as the stamp leave() puts on an answer: the moment a tool takes it before it reads, so
    the stamp never claims a fact is newer than the reading that found it."""
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
