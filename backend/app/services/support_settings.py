"""Per-agent support settings (BL-196): an optional Gmail search filter for support mail and the senders the owner ignores.

Kept in a small JSON file in the agent's own folder, like its skills and notes, so no database change is needed and the
settings go away with the agent's folder. The only part that reaches Gmail is the filter, added in brackets to the
read-only search query of a ticket refresh (inside the share and the other skip rules, never replacing them)."""
import json
import os
import re
import tempfile

from app.services.agent_memory import agent_home

FILE = "support-settings.json"
FILTER_MAX = 200
SENDERS_MAX = 200
_ADDR = re.compile(r"^[a-z0-9._%+'-]+@[a-z0-9.-]+$")


def _path(agent_id: int):
    return agent_home(agent_id) / FILE


def check_filter(value: object) -> str | None:
    """The filter as one trimmed line, or None when it is not acceptable: too long, control characters, or brackets
    that do not match (an unbalanced bracket could change the meaning of the query it is put into)."""
    if not isinstance(value, str):
        return None
    if any(ord(c) < 32 and c not in "\n\t" for c in value):
        return None
    text = " ".join(value.split())
    if len(text) > FILTER_MAX:
        return None
    depth = 0
    for char in text:
        depth += (char == "(") - (char == ")")
        if depth < 0:
            return None
    return text if depth == 0 else None


def load(agent_id: int) -> dict:
    """{"filter": str, "ignored_senders": [address, ...]}; a missing or damaged file means defaults."""
    try:
        raw = json.loads(_path(agent_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    raw = raw if isinstance(raw, dict) else {}
    text = check_filter(raw.get("filter")) if isinstance(raw.get("filter"), str) else ""
    senders = [x for x in raw.get("ignored_senders", []) if isinstance(x, str) and _ADDR.match(x)][:SENDERS_MAX]
    return {"filter": text or "", "ignored_senders": sorted(set(senders))}


def sync_query(base: str, filter_text: str) -> str:
    """The refresh query: the built-in query AND the owner's filter in brackets. Never replaces the built-in part."""
    return f"{base} ({filter_text})" if filter_text else base


def save(agent_id: int, *, filter: str | None = None, add_ignored: str | None = None, remove_ignored: str | None = None) -> dict:
    current = load(agent_id)
    if filter is not None:
        current["filter"] = filter
    senders = set(current["ignored_senders"])
    if add_ignored and _ADDR.match(add_ignored):
        senders.add(add_ignored)
    if remove_ignored:
        senders.discard(remove_ignored)
    current["ignored_senders"] = sorted(senders)[:SENDERS_MAX]
    home = agent_home(agent_id)
    home.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp = tempfile.mkstemp(dir=home, prefix=".support-settings-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(current, handle)
        os.replace(tmp, _path(agent_id))
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return current
