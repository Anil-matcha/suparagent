"""Keep a support worker's tickets current when new mail arrives (BL-177 trigger, BL-196 tickets).

The Gmail new-mail event (direct webhook or relay stream, both end in routine_service.accept_app_event) calls
`on_mail_event`. That runs the ticket sync (reads only, no Gmail write) for that one agent:

  * at most once per DEBOUNCE_SECONDS per agent: events inside the window share one trailing sync;
  * failure-safe: an error is logged and swallowed, never reaching the event path;
  * only for a support worker whose Gmail is on.

If the owner turned 'Sort new mail automatically' on (off by default) and the sync created tickets in review, the same
headless sort run the Sort button starts is started, limited to what is left of the agent's daily cap, and never while
another sort run for that agent is in progress. Otherwise the new tickets wait in To review.

No polling: the 15-minute fallback timer was left out on purpose (the BL-177 spec rejects polling Gmail from the backend)."""
import asyncio
import time

from app.core.logging import get_logger
from app.services import agent_skills, support_settings, support_tickets

DEBOUNCE_SECONDS = 60
WAKE_OUTCOMES = frozenset({"queued", "merged", "dropped_cap"})   # the mail arrived; duplicates and rejected events do not count

logger = get_logger(__name__)
_clock = time.monotonic
_last: dict[int, float] = {}             # agent id -> when its last sync started
_trailing: dict[int, asyncio.Task] = {}  # agent id -> the one pending sync for events that came inside the window
_tasks: set[asyncio.Task] = set()


def reset() -> None:
    _last.clear()
    _trailing.clear()


def on_mail_event(rt, agent_id: int | None, outcome: str | None) -> None:
    """Called after a verified new-mail event was accepted. Never raises and never waits for the sync."""
    if agent_id is None or outcome not in WAKE_OUTCOMES:
        return
    try:
        task = asyncio.get_running_loop().create_task(request_sync(rt, agent_id))
    except RuntimeError:
        return
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def request_sync(rt, agent_id: int, send_turn=None) -> str:
    """Sync now, or schedule one trailing sync when the last one was under DEBOUNCE_SECONDS ago.
    Returns "synced", "scheduled", "pending" (a trailing one is already waiting), "not_support" or "failed"."""
    try:
        if not agent_skills.is_support_worker(agent_id):
            return "not_support"
        now = _clock()
        wait = _last.get(agent_id, -DEBOUNCE_SECONDS) + DEBOUNCE_SECONDS - now
        if wait > 0:
            if agent_id in _trailing and not _trailing[agent_id].done():
                return "pending"
            _trailing[agent_id] = asyncio.get_running_loop().create_task(_later(rt, agent_id, wait, send_turn))
            return "scheduled"
        _last[agent_id] = now
        await run_sync(rt, agent_id, send_turn)
        return "synced"
    except Exception:  # noqa: BLE001  the event path must never fail because of this
        logger.exception("automatic ticket sync failed", agent_id=agent_id)
        return "failed"


async def _later(rt, agent_id: int, wait: float, send_turn) -> None:
    try:
        await asyncio.sleep(wait)
        _last[agent_id] = _clock()
        await run_sync(rt, agent_id, send_turn)
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001
        logger.exception("automatic ticket sync failed", agent_id=agent_id)
    finally:
        _trailing.pop(agent_id, None)


async def run_sync(rt, agent_id: int, send_turn=None) -> dict | None:
    """One sync, then the optional automatic sort. Returns the sync result (None: not this owner's agent)."""
    result = await support_tickets.sync(rt, agent_id)
    if result and result.get("created", 0) > 0 and not result.get("error"):
        await maybe_auto_sort(rt, agent_id, send_turn)
    return result


async def maybe_auto_sort(rt, agent_id: int, send_turn=None) -> dict | None:
    """Start the sort run when the owner switched it on, within the daily cap and never over a running sort."""
    prefs = support_settings.load(agent_id)
    if not prefs["auto_sort"]:
        return None
    left = prefs["auto_sort_cap"] - prefs["auto_sort_used"]
    if left <= 0:
        return None
    started = await support_tickets.sort_with_worker(rt, agent_id, send_turn=send_turn, limit=left, only_if_idle=True)
    if started and started.get("started"):
        support_settings.add_auto_sorted(agent_id, started["count"])
    return started
