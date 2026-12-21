"""Per-agent support settings (BL-196): an optional Gmail search filter for support mail and the senders the owner ignores.

Kept in a small JSON file in the agent's own folder, like its skills and notes, so no database change is needed and the
settings go away with the agent's folder. The only part that reaches Gmail is the filter, added in brackets to the
read-only search query of a ticket refresh (inside the share and the other skip rules, never replacing them)."""
import json
import os
import re
import tempfile
from datetime import UTC, datetime

from app.services.agent_memory import agent_home

FILE = "support-settings.json"
FILTER_MAX = 200
SENDERS_MAX = 200
AUTO_SORT_CAP_DEFAULT = 50          # threads the worker may sort by itself per day (UTC), per agent
AUTO_SORT_CAP_MAX = 500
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


def _today() -> str:
    return datetime.now(UTC).date().isoformat()


def _count(value: object, default: int, low: int, high: int) -> int:
    return value if type(value) is int and low <= value <= high else default


SORT_STATES = ("running", "done", "unknown")
SORT_RUNNING_STALE_SECONDS = 2 * 3600   # a "running" mark this old was lost with a restart; it is not shown as running


def _last_sort(raw: object) -> dict | None:
    if not isinstance(raw, dict) or raw.get("state") not in SORT_STATES:
        return None
    requested, done = _count(raw.get("requested"), -1, 0, 10**6), _count(raw.get("sorted"), -1, 0, 10**6)
    try:
        at = datetime.fromisoformat(raw.get("at"))
    except (TypeError, ValueError):
        return None
    if requested < 0 or done < 0 or done > requested:
        return None
    state = raw["state"]
    if state == "running" and (datetime.now(UTC) - at).total_seconds() > SORT_RUNNING_STALE_SECONDS:
        state = "unknown"
    return {"state": state, "requested": requested, "sorted": done, "followup": raw.get("followup") is True, "at": at.isoformat()}


def load(agent_id: int) -> dict:
    """The agent's support settings; a missing or damaged file means defaults.

    {"filter", "ignored_senders", "auto_sort" (off by default), "auto_sort_cap" (threads per day), "auto_sort_used"
    (threads sorted automatically today, UTC), "last_synced_at" (ISO time of the last ticket sync, or None), "last_sort"
    (the result of the latest sort run: state running|done|unknown, requested, sorted, followup, at; or None),
    "chat_thread_id" (the agent's one Tickets conversation, or None)}."""
    try:
        raw = json.loads(_path(agent_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    raw = raw if isinstance(raw, dict) else {}
    text = check_filter(raw.get("filter")) if isinstance(raw.get("filter"), str) else ""
    senders = [x for x in raw.get("ignored_senders", []) if isinstance(x, str) and _ADDR.match(x)][:SENDERS_MAX]
    synced = raw.get("last_synced_at")
    try:
        synced = datetime.fromisoformat(synced).isoformat() if isinstance(synced, str) else None
    except ValueError:
        synced = None
    used_today = raw.get("auto_sort_day") == _today()
    return {"filter": text or "", "ignored_senders": sorted(set(senders)),
            "auto_sort": raw.get("auto_sort") is True,
            "auto_sort_cap": _count(raw.get("auto_sort_cap"), AUTO_SORT_CAP_DEFAULT, 1, AUTO_SORT_CAP_MAX),
            "auto_sort_used": _count(raw.get("auto_sort_used"), 0, 0, 10**6) if used_today else 0,
            "last_synced_at": synced, "last_sort": _last_sort(raw.get("last_sort")),
            "chat_thread_id": raw["chat_thread_id"] if type(raw.get("chat_thread_id")) is int and raw["chat_thread_id"] > 0 else None}


def set_chat_thread(agent_id: int, thread_id: int | None) -> dict:
    """Remember the one 'Tickets' conversation of this agent (the chat box on the Tickets tab)."""
    current = load(agent_id)
    current["chat_thread_id"] = thread_id
    _write(agent_id, current)
    return current


def sync_query(base: str, filter_text: str) -> str:
    """The refresh query: the built-in query AND the owner's filter in brackets. Never replaces the built-in part."""
    return f"{base} ({filter_text})" if filter_text else base


def _write(agent_id: int, data: dict) -> None:
    home = agent_home(agent_id)
    home.mkdir(parents=True, exist_ok=True, mode=0o700)
    stored = {**data, "auto_sort_day": _today()}   # `auto_sort_used` counts for this UTC day only
    fd, tmp = tempfile.mkstemp(dir=home, prefix=".support-settings-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(stored, handle)
        os.replace(tmp, _path(agent_id))
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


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
    _write(agent_id, current)
    return current


def set_auto_sort(agent_id: int, enabled: bool, cap: int | None = None) -> dict:
    """Turn automatic sorting on or off and optionally change the daily cap (1 to 500). Keeps today's count."""
    current = load(agent_id)
    current["auto_sort"] = bool(enabled)
    if cap is not None:
        current["auto_sort_cap"] = _count(cap, current["auto_sort_cap"], 1, AUTO_SORT_CAP_MAX)
    _write(agent_id, current)
    return current


def add_auto_sorted(agent_id: int, count: int) -> dict:
    """Count threads the worker was sent to sort by itself today."""
    current = load(agent_id)
    current["auto_sort_used"] = current["auto_sort_used"] + max(0, count)
    _write(agent_id, current)
    return current


def mark_synced(agent_id: int, when: datetime | None = None) -> None:
    current = load(agent_id)
    current["last_synced_at"] = (when or datetime.now(UTC)).isoformat()
    _write(agent_id, current)


def record_sort(agent_id: int, *, state: str, requested: int, sorted: int, followup: bool, thread_id: int | None = None) -> dict:
    """Remember what the latest sort run did: how many of the `requested` tickets left review (`sorted`)."""
    current = load(agent_id)
    current["last_sort"] = {"state": state, "requested": max(0, requested), "sorted": max(0, min(sorted, requested)),
                            "followup": bool(followup), "at": datetime.now(UTC).isoformat()}
    _write(agent_id, current)
    return current
