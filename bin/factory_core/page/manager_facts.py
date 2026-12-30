"""What each Manager last answered on: its login, model, thinking level and the role
its session recorded.

The main page's Manager lines show the model and thinking level and nothing
with it — no login, no time, no usage there. The login a Manager last answered
on stands in its turn here for the panel at the top of the main page, which
shows the usage of each account in use and nowhere else on that page.
"""
from factory_core import managers
from factory_core.page.chains_screen import factory_roles
from factory_core.page.runs_facts import _known_role, _on


def latest_manager_turns(up=None):
    """What each running Manager last answered on, by its label: {label: {login, model, thinking_level, role}}.

    `role` is the one its session recorded, where it is a role the Factory has or
    the list of its roles could not be read, else None (`_known_role` in
    runs_facts.py, the same check a Run's steps get), read against the Factory's
    roles once here, not once per Manager.

    A Manager that has not answered yet has no turn here, though the record
    already names its model and thinking level: its section shows no line
    until it answers. `up`, the Managers a caller has already read
    (`managers.running()` in the same breath), stands in for that read, so a
    build or a re-read reads the record once for both answers (fac-as77.24.16).
    """
    roles = factory_roles()
    return {
        manager.label: {
            "login": manager.login, "model": manager.model, "thinking_level": manager.thinking_level,
            "role": _known_role(manager.session_role, roles),
        }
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


def providers_in_use(logins, snapshot):
    """Each account in use once, by name, with its meters section where the snapshot knows it, or no section.

    `logins` are the logins in use handed in by the caller: those running
    Managers last answered on and those going Runs' current steps run on.
    Several logins of one account — the snapshot sections one of them names,
    under its id or its title — show that account once, under the section's
    title where it has one. A login no section names stands under its own
    name with no section, where the panel says its usage is not known;
    logins the known mapping (`PROVIDER_ACCOUNT_IDS`) names as one account
    still show that account once there. The
    accounts stand A to Z by the name shown, so the panel reads the same way
    whichever login of an account was met first.
    """
    found = {}
    for login in logins:
        if not isinstance(login, str) or not login:
            continue
        section = usage_account_section(login, snapshot)
        if section is None:
            key, name = ("login", PROVIDER_ACCOUNT_IDS.get(login, login)), login
        else:
            section_id = section.get("id")
            title = section.get("title")
            title = title if isinstance(title, str) and title else None
            key = ("section", section_id if isinstance(section_id, str) and section_id else title or login)
            name = title or login
        found.setdefault(key, {"name": name, "section": section})
    return [found[key] for key in sorted(found, key=lambda key: found[key]["name"].casefold())]


def manager_fact(pane, turns):
    """One Manager section's facts: {pane, on, role}, `on` its model and thinking level as `_on` writes them
    without the login, as the main page shows them, and `role` the role its session recorded
    where the Factory has it or its list could not be read, else None — the same field a
    Run's step and a build's line carry,
    so the screen links the `on` words to that role on the Chains page or leaves them plain
    text. A pane with no turn in the record has no facts, and the section shows no line."""
    turn = turns.get(pane) if isinstance(pane, str) else None
    if turn is None:
        return None
    return {"pane": pane, "on": _on(turn, with_login=False), "role": turn.get("role") or None}
