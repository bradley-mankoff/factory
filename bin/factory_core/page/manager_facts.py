"""What each Manager last answered on, and how much of that login is left."""
from factory_core import managers
from factory_core.page.bars import BAR_PAGES, bar_snapshot


def latest_manager_turns(up=None):
    """What each running Manager last answered on, by its label: {label: {at, model}}.

    `up`, the Managers a caller has already read (`managers.running()` in
    the same breath), stands in for that read, so a build or a re-read reads
    the record once for both answers (fac-as77.24.16)."""
    return {
        manager.label: {"at": manager.last_answer_at, "model": f"{manager.login}/{manager.model}"}
        for manager in (managers.running() if up is None else up)
        if manager.last_answer_at and manager.model
    }


def manager_usage_snapshot():
    """usage-bar's snapshot, or None when this Mac has none to read: its Manager sections then show the
    model and the time alone. An old one is read again in the background, so the main page never waits
    for the app and never tells it that somebody looks at its own page.
    """
    for page in BAR_PAGES:
        if page["source"] == "usage-bar":
            snapshot, _message = bar_snapshot(page, wanted=False)
            return snapshot
    return None


# The account a model's provider names in usage-bar's snapshot when the
# snapshot itself does not say: usage-bar's Claude account is the one the
# claude-bridge and anthropic providers both reach. A snapshot section's own
# piProviders list, when it carries one, names its providers directly and
# wins over this table.
PROVIDER_ACCOUNT_IDS = {"claude-bridge": "claude", "anthropic": "claude"}


def usage_account_section(provider, snapshot):
    """The meters section of usage-bar's snapshot for one model provider, or None.

    A section naming the provider in its piProviders is the provider's
    account, as usage-bar writes it. Failing that, the section whose id is
    the provider, its mapped account id, or a Codex seat named for the
    provider (codex:<provider>) is. A provider no section names has no
    account usage-bar reads, and its Manager shows no usage.
    """
    if not provider or not isinstance(snapshot, dict):
        return None
    sections = [section for section in snapshot.get("sections") or [] if isinstance(section, dict) and section.get("kind") == "meters"]
    for section in sections:
        providers = section.get("piProviders")
        if isinstance(providers, list) and provider in providers:
            return section
    account = PROVIDER_ACCOUNT_IDS.get(provider, provider)
    for section in sections:
        if section.get("id") in (provider, account, f"codex:{provider}"):
            return section
    return None


# How usage-bar names the two windows the main page spreads, by meter id:
# the five-hour window is five_hour, a Codex seat's primary_window and
# OpenCode Go's rolling window in older snapshots; the weekly window is
# weekly, seven_day and secondary_window there. A window's name ("5 Hour",
# "Weekly") names it too, so either spelling is read.
FIVE_HOUR_WINDOW_IDS = ("five_hour", "primary_window", "rolling")


WEEKLY_WINDOW_IDS = ("weekly", "seven_day", "secondary_window")


def usage_window_kind(item):
    """Which of the two spread windows one usage meter is — five_hour or weekly — or None for any other window."""
    name = item.get("name").casefold() if isinstance(item.get("name"), str) else ""
    item_id = item.get("id") if isinstance(item.get("id"), str) else ""
    if "5 hour" in name or "five" in name or item_id in FIVE_HOUR_WINDOW_IDS:
        return "five_hour"
    if "week" in name or "seven" in name or item_id in WEEKLY_WINDOW_IDS:
        return "weekly"
    return None


def percent_left(item):
    """How much of one window is left, as a percent: 100 minus the percent usage-bar shows used.

    The meter's value is the percent used, as the Usage page shows it; its
    fraction (0 to 1 used) says the same when the value names none. A meter
    with neither — an unavailable window — has no percent left to show. The
    left percent is rounded to two places, as the Usage page's meter rounds
    its percent, so a fraction-only meter reads 89% left rather than the
    88.99999999999999 the subtraction alone would hand the page.
    """
    value = item.get("value") if isinstance(item.get("value"), dict) else {}
    used = value.get("value")
    if isinstance(used, bool) or not isinstance(used, (int, float)):
        fraction = item.get("fraction")
        if isinstance(fraction, bool) or not isinstance(fraction, (int, float)):
            return None
        used = fraction * 100
    elif value.get("unit") not in (None, "%"):
        return None
    left = round(max(0, min(100, 100 - used)), 2)
    return int(left) if float(left).is_integer() else left


def manager_usage(model, snapshot):
    """One model's account usage from usage-bar's snapshot: each spread window's percent left and reset time, or None.

    The account is the model's provider as the activity record names it
    (claude-bridge to usage-bar's claude, opencode-go to opencode-go). A
    model naming no provider, or whose account usage-bar does not read,
    has no usage to show.
    """
    if not isinstance(model, str) or "/" not in model:
        return None
    section = usage_account_section(model.split("/", 1)[0], snapshot)
    if section is None:
        return None
    windows = {}
    for item in section.get("items") or []:
        if not isinstance(item, dict):
            continue
        kind = usage_window_kind(item)
        left = percent_left(item) if kind else None
        if kind is None or left is None or kind in windows:
            continue
        resets_at = item.get("resetsAt") if isinstance(item.get("resetsAt"), str) else None
        windows[kind] = {"left": left, "resets_at": resets_at}
    return windows or None


def manager_fact(pane, turns, snapshot):
    """One Manager section's facts: its pane's latest turn, and its account's usage left when usage-bar reads it.

    {pane, model, at} from the activity record, with a usage entry (the
    five-hour and weekly windows, each a percent left and a reset time)
    when the model's account is one usage-bar reads. A pane with no turn in
    the record has no facts, and the section shows none.
    """
    turn = turns.get(pane) if isinstance(pane, str) else None
    if turn is None:
        return None
    fact = {"pane": pane, "model": turn["model"], "at": turn["at"]}
    usage = manager_usage(turn["model"], snapshot)
    if usage:
        fact["usage"] = usage
    return fact
