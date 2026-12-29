"""The bar-config/1 document both kinds of settings program print, read in one place.

The menu bar apps' settings programs (bars.py) and the installed pi-chains-config
(chains_screen.py) speak the same document: `get` prints it, `set` takes values in it
and prints it back or a refusal document carrying one sentence. How such a document
is read, and how its refusal sentence is taken, stands here once for both.
"""
import json


def parse_bar_document(text, schema, list_key):
    """One bar document as data, or None when it is not a document of the schema
    named holding a list under the key named.

    A document the server cannot read as one — not JSON, another schema, no
    such list — is no document of that kind, never a guess at one.
    """
    try:
        document = json.loads(text)
    except (ValueError, TypeError):
        return None
    if not isinstance(document, dict) or document.get("schema") != schema or not isinstance(document.get(list_key), list):
        return None
    return document


def parse_bar_config(text):
    """One settings document as data, or None when it is not a bar-config/1 document."""
    return parse_bar_document(text, "bar-config/1", "fields")


def refusal_sentence(printed):
    """A settings program's refusal sentence from what it printed, or the one plain
    sentence: the program's own error text where it printed one, and the fallback
    where it printed none that can be read."""
    try:
        document = json.loads(printed)
    except (ValueError, TypeError):
        document = None
    error = document.get("error") if isinstance(document, dict) else None
    text = error.get("text") if isinstance(error, dict) else None
    return text if isinstance(text, str) and text else "The settings program refused the change."
