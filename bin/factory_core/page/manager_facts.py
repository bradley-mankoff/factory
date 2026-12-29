"""What each Manager last answered on: its model and thinking level.

The main page shows that and nothing with it — no login, no time, no usage.
Reading a login's usage out of usage-bar's snapshot (`usage_account_section`
below) stands here for the panel fac-as77.183.1 shows at the top of the main
page; until that panel lands, nothing calls it.
"""
from factory_core import managers
from factory_core.page.runs_facts import _on


def latest_manager_turns(up=None):
    """What each running Manager last answered on, by its label: {label: {model, thinking_level}}.

    A Manager that has not answered yet has no turn here, though the record
    already names its model and thinking level: its section shows no line
    until it answers. `up`, the Managers a caller has already read
    (`managers.running()` in the same breath), stands in for that read, so a
    build or a re-read reads the record once for both answers (fac-as77.24.16).
    """
    return {
        manager.label: {"model": manager.model, "thinking_level": manager.thinking_level}
        for manager in (managers.running() if up is None else up)
        if manager.last_answer_at and manager.model
    }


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
    account usage-bar reads, and no usage is read for it.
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


def manager_fact(pane, turns):
    """One Manager section's facts: {pane, on}, `on` its model and thinking level as `_on` writes them
    without the login, as the main page shows them. A pane with no turn in the record has no facts, and
    the section shows no line."""
    turn = turns.get(pane) if isinstance(pane, str) else None
    if turn is None:
        return None
    return {"pane": pane, "on": _on(turn, with_login=False)}
