"""Tool validation and direct service execution for the outward MCP gateway (BL-192)."""

import asyncio
import contextlib
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import live
from app.core import shutdown
from app.db.models.auth import AuthSession
from app.mcp_gateway import access, limits
from app.mcp_gateway.limits import (
    DEFAULT_WAIT_SECONDS,
    MAX_WAIT_SECONDS,
    THREAD_TEXT_MAX_CHARS,
    AuthRevokedError,
    McpToolError,
    event_text_length,
    project_event,
    tracker,
)
from app.mcp_gateway.tools import TOOL_BY_NAME
from app.services import agent_memory, agent_store, conversation_search, thread_store, version_service
from app.services.thread_runtime import (
    AgentArchived,
    EngineModelInvalid,
    NoRunningTurn,
    ProviderUnavailable,
    SessionBroken,
    TurnNotHere,
    UnknownAgent,
    UnknownProvider,
)

WAIT_RECHECK_SECONDS = 5.0


def _validate_int(value, *, minimum: int | None = None, maximum: int | None = None, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise McpToolError(f"Field '{field}' must be an integer.")
    if minimum is not None and value < minimum:
        raise McpToolError(f"Field '{field}' must be at least {minimum}.")
    if maximum is not None and value > maximum:
        raise McpToolError(f"Field '{field}' must be at most {maximum}.")
    return value


def _validate_number(value, *, minimum: float | None = None, maximum: float | None = None, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise McpToolError(f"Field '{field}' must be a number.")
    num = float(value)
    if minimum is not None and num < minimum:
        raise McpToolError(f"Field '{field}' must be at least {minimum}.")
    if maximum is not None and num > maximum:
        raise McpToolError(f"Field '{field}' must be at most {maximum}.")
    return num


def _validate_str(value, *, min_len: int = 0, max_len: int = 20_000, field: str) -> str:
    if not isinstance(value, str):
        raise McpToolError(f"Field '{field}' must be a string.")
    if len(value) < min_len:
        raise McpToolError(f"Field '{field}' must be at least {min_len} characters.")
    if len(value) > max_len:
        raise McpToolError(f"Field '{field}' must be at most {max_len} characters.")
    return value


def validate_tool_arguments(tool_name: str, arguments) -> dict:
    """Validate tool arguments strictly against TOOL_BY_NAME schema rules before running anything."""
    schema = TOOL_BY_NAME.get(tool_name)
    if schema is None:
        raise McpToolError(f"Unknown tool '{tool_name}'.")
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise McpToolError("Tool arguments must be a JSON object.")
    input_schema = schema["inputSchema"]
    props: dict = input_schema.get("properties", {})
    required: list[str] = input_schema.get("required", [])
    unknown = set(arguments) - set(props)
    if unknown:
        raise McpToolError(f"Unknown argument(s): {', '.join(sorted(unknown))}.")
    for req in required:
        if req not in arguments:
            raise McpToolError(f"Missing required argument '{req}'.")
    cleaned: dict = {}
    for key, value in arguments.items():
        spec = props[key]
        kind = spec["type"]
        if kind == "integer":
            cleaned[key] = _validate_int(
                value, minimum=spec.get("minimum"), maximum=spec.get("maximum"), field=key
            )
        elif kind == "number":
            cleaned[key] = _validate_number(
                value, minimum=spec.get("minimum"), maximum=spec.get("maximum"), field=key
            )
        elif kind == "boolean":
            if not isinstance(value, bool):
                raise McpToolError(f"Field '{key}' must be a boolean.")
            cleaned[key] = value
        elif kind == "string":
            cleaned[key] = _validate_str(
                value, min_len=spec.get("minLength", 0), max_len=spec.get("maxLength", 20_000), field=key
            )
    return cleaned


async def _owned_thread(db: AsyncSession, owner_id: str, thread_id: int):
    thread = await thread_store.get_thread(db, thread_id)
    if thread is None or thread.owner_id != owner_id or thread.kind not in ("chat", "team_notices"):
        raise McpToolError("Thread not found.")
    return thread


async def _session_active(runtime, session_id: int | None, person_id: int | None) -> bool:
    if session_id is None:
        return True
    try:
        async with runtime.session() as db:
            record = await db.get(AuthSession, session_id)
            if record is None or record.revoked_at is not None or record.expires_at <= datetime.now(UTC):
                return False
            if person_id is not None:
                from app.auth import people

                return await people.get_active_person(db, person_id) is not None
            return True
    except Exception:
        return True


def _collect_bounded_events(events, after: int, limit: int) -> tuple[list[dict], int, bool]:
    has_more = len(events) > limit
    candidates = events[:limit]
    projected: list[dict] = []
    text_chars = 0
    cursor = after
    for idx, ev in enumerate(candidates):
        item = project_event(ev)
        text_chars += event_text_length(item)
        if text_chars > THREAD_TEXT_MAX_CHARS and idx > 0:
            has_more = True
            break
        projected.append(item)
        cursor = item["seq"]
    return projected, cursor, has_more


async def handle_list_agents(runtime, principal, args: dict) -> dict:
    limit = args.get("limit", 50)
    async with runtime.session() as db:
        agents = await agent_store.list_agents(db, runtime.owner_id, include_archived=False)
    items = []
    for agent in agents[:limit]:
        name, _ = agent_memory.redact_secrets(agent.name or "")
        role, _ = agent_memory.redact_secrets(agent.title or "")
        items.append(
            {
                "id": agent.id,
                "name": name,
                "role": role,
                "engine": agent.provider,
                "model": agent.model,
            }
        )
    return {"agents": items, "has_more": len(agents) > limit}


async def handle_list_threads(runtime, principal, args: dict) -> dict:
    limit = args.get("limit", 50)
    agent_id = args.get("agent_id")
    include_archived = bool(args.get("include_archived", False))
    async with runtime.session() as db:
        rows = await thread_store.list_threads(
            db, runtime.owner_id, include_archived=include_archived, limit=limit * 2 if agent_id else limit + 1, kind="chat"
        )
        if agent_id is not None:
            rows = [r for r in rows if r.agent_id == agent_id]
        has_more = len(rows) > limit
        rows = rows[:limit]
        status_map = await thread_store.thread_live_status_map(db, runtime.owner_id, [r.id for r in rows])
    items = []
    for row in rows:
        st = status_map.get(row.id, {})
        title, _ = agent_memory.redact_secrets(row.title or "")
        items.append(
            {
                "id": row.id,
                "title": title,
                "agent_id": row.agent_id,
                "archived": row.archived_at is not None,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
                "is_working": bool(st.get("is_working", False)),
                "is_waiting_for_person": bool(st.get("is_waiting", False)),
                "waiting_kind": st.get("waiting_kind"),
            }
        )
    return {"threads": items, "has_more": has_more}


async def handle_read_thread(runtime, principal, args: dict) -> dict:
    thread_id = args["thread_id"]
    after = args.get("after", 0)
    limit = args.get("limit", 50)
    async with runtime.session() as db:
        await _owned_thread(db, runtime.owner_id, thread_id)
        events = await thread_store.list_events(db, thread_id, after=after, limit=limit + 1)
    projected, next_after, has_more = _collect_bounded_events(events, after, limit)
    return {
        "thread_id": thread_id,
        "events": projected,
        "next_after": next_after,
        "has_more": has_more,
    }


async def handle_search(runtime, principal, args: dict) -> dict:
    query = args["query"].strip()
    if len(query) < conversation_search.MIN_QUERY_CHARS:
        raise McpToolError(f"Query must contain at least {conversation_search.MIN_QUERY_CHARS} non-space characters.")
    agent_id = args.get("agent_id")
    limit = args.get("limit", 20)
    async with runtime.session() as db:
        hits, has_more = await conversation_search.search_page(
            db, runtime.owner_id, query, agent_id=agent_id, limit=limit
        )
    out = []
    for hit in hits:
        title, _ = agent_memory.redact_secrets(hit.thread_title or "")
        snippet, _ = agent_memory.redact_secrets(hit.snippet or "")
        out.append(
            {
                "thread_id": hit.thread_id,
                "thread_title": title or None,
                "agent_id": hit.agent_id,
                "kind": hit.kind,
                "seq": hit.seq,
                "turn_id": hit.turn_id,
                "at": hit.at.isoformat() if hit.at else None,
                "snippet": snippet,
            }
        )
    return {"query": query, "hits": out, "has_more": has_more}


async def handle_get_status(runtime, principal, args: dict) -> dict:
    scopes = principal.scopes if principal else ()
    return {
        "server": "Suparagent",
        "version": version_service.get_current_version(),
        "access_level": access.token_access_level(scopes),
        "capabilities": {"mcp": "mcp-v1"},
    }


async def handle_create_thread(runtime, principal, args: dict) -> dict:
    agent_id = args["agent_id"]
    title = args.get("title")
    async with runtime.session() as db:
        agent = await agent_store.get_agent(db, agent_id)
        if agent is None or agent.owner_id != runtime.owner_id:
            raise McpToolError("Agent not found.")
    try:
        thread = await runtime.create_thread(agent_id=agent_id, title=title)
    except UnknownAgent:
        raise McpToolError("Agent not found.") from None
    except AgentArchived:
        raise McpToolError("This agent is archived; unarchive it first.") from None
    except (UnknownProvider, EngineModelInvalid, ValueError, OSError) as exc:
        raise McpToolError(str(exc)) from None
    return {
        "thread_id": thread.id,
        "agent_id": thread.agent_id,
        "title": thread.title,
        "engine": thread.provider,
        "model": thread.model,
    }


async def handle_send_message(runtime, principal, args: dict) -> dict:
    thread_id = args["thread_id"]
    message = args["message"]
    wait_seconds = float(args.get("wait_seconds", 0))
    if not message.strip():
        raise McpToolError("Message text cannot be blank.")
    async with runtime.session() as db:
        await _owned_thread(db, runtime.owner_id, thread_id)
        turns = await thread_store.list_turns(db, thread_id)
        all_events = await thread_store.list_events(db, thread_id, after=0, limit=1000)
        cursor = all_events[-1].seq if all_events else 0
        if any(t.status == "running" for t in turns):
            raise McpToolError("A turn is already running in this thread.")

    cap_key = f"session:{principal.session_id}" if principal and principal.session_id else f"owner:{runtime.owner_id}"
    cap_hit = tracker.try_consume_turn(cap_key)
    if cap_hit is not None:
        raise McpToolError(f"Daily MCP turn cap reached ({cap_hit} turns per UTC day). Try again tomorrow.")

    try:
        turn = await runtime.send_turn(
            thread_id,
            message,
            configuration_allowed=False,
            setup_allowed=False,
            person_id=principal.person_id if principal else None,
            person_label=principal.label if principal and principal.person_id is not None else None,
            person_is_owner=(principal is None or principal.person_id is None or principal.role == "owner"),
        )
    except thread_store.ThreadNotFound:
        raise McpToolError("Thread not found.") from None
    except thread_store.ThreadBusy:
        raise McpToolError("A turn is already running in this thread.") from None
    except (ProviderUnavailable, UnknownProvider, SessionBroken) as exc:
        raise McpToolError(str(exc)) from None

    base = {"thread_id": thread_id, "turn_id": turn.id}
    if wait_seconds > 0:
        waited = await handle_wait_for_thread(
            runtime,
            principal,
            {"thread_id": thread_id, "after_event": cursor, "timeout_s": min(MAX_WAIT_SECONDS, max(1.0, wait_seconds))},
        )
        base.update(waited)
    return base


async def _inspect_thread_wait_state(runtime, thread_id: int, after_event: int) -> tuple[str | None, dict | None, list[dict], int, bool]:
    async with runtime.session() as db:
        await _owned_thread(db, runtime.owner_id, thread_id)
        events = await thread_store.list_events(db, thread_id, after=after_event, limit=101)
        pending = await thread_store.list_approvals(db, thread_id, status="pending")
        turns = await thread_store.list_turns(db, thread_id)
        status_map = await thread_store.thread_live_status_map(db, runtime.owner_id, [thread_id])
    projected, next_after, has_more = _collect_bounded_events(events, after_event, 100)
    st = status_map.get(thread_id, {})
    if pending:
        # Never expose approval inputs/secrets over MCP.
        kinds = [{"kind": a.kind, "tool": a.tool} for a in pending]
        return "needs-person", {"waiting_kind": "approval", "pending": kinds}, projected, next_after, has_more
    if st.get("is_waiting"):
        return "needs-person", {"waiting_kind": st.get("waiting_kind") or "question"}, projected, next_after, has_more
    running = any(t.status == "running" for t in turns)
    if running:
        return None, None, projected, next_after, has_more
    if turns:
        last_status = turns[-1].status
        if last_status == "failed":
            return "failed", None, projected, next_after, has_more
    return "settled", None, projected, next_after, has_more


async def handle_wait_for_thread(runtime, principal, args: dict) -> dict:
    thread_id = args["thread_id"]
    after_event = args.get("after_event", 0)
    timeout_s = float(args.get("timeout_s", DEFAULT_WAIT_SECONDS))
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_s
    session_id = principal.session_id if principal else None
    person_id = principal.person_id if principal else None

    if not await _session_active(runtime, session_id, person_id):
        raise AuthRevokedError("Session revoked or expired.")

    subscription = runtime.hub.subscribe(thread_id)
    try:
        with live.watch(session_id) if session_id is not None else contextlib.nullcontext() as stop_evt:
            while True:
                subscription.wake.clear()
                state, extra, events, next_after, has_more = await _inspect_thread_wait_state(
                    runtime, thread_id, after_event
                )
                if state is not None:
                    result = {
                        "thread_id": thread_id,
                        "status": state,
                        "events": events,
                        "next_after": next_after,
                        "has_more": has_more,
                    }
                    if extra:
                        result.update(extra)
                    return result

                remaining = deadline - loop.time()
                if remaining <= 0 or shutdown.stopping():
                    return {
                        "thread_id": thread_id,
                        "status": "timed-out",
                        "events": events,
                        "next_after": next_after,
                        "has_more": has_more,
                        "note": "Turn is still running; call wait_for_thread with next_after to continue.",
                    }

                wait_slice = min(remaining, WAIT_RECHECK_SECONDS)
                if stop_evt is not None:
                    sig_task = asyncio.create_task(subscription.wait(wait_slice))
                    stop_task = asyncio.create_task(stop_evt.wait())
                    done, pending_tasks = await asyncio.wait(
                        {sig_task, stop_task},
                        timeout=wait_slice,
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    for t in pending_tasks:
                        t.cancel()
                    with contextlib.suppress(asyncio.CancelledError, Exception):
                        await asyncio.gather(*pending_tasks, return_exceptions=True)
                    if stop_evt.is_set():
                        raise AuthRevokedError("Device was revoked.")
                else:
                    await subscription.wait(wait_slice)

                if subscription.closed:
                    raise McpToolError("Thread no longer exists.")
                if not await _session_active(runtime, session_id, person_id):
                    raise AuthRevokedError("Device was revoked or expired.")
    finally:
        runtime.hub.unsubscribe(subscription)


async def handle_stop_thread(runtime, principal, args: dict) -> dict:
    thread_id = args["thread_id"]
    async with runtime.session() as db:
        await _owned_thread(db, runtime.owner_id, thread_id)
    try:
        turn_id = await runtime.stop_turn(thread_id)
    except NoRunningTurn:
        raise McpToolError("Nothing is currently running in this thread.") from None
    except TurnNotHere:
        raise McpToolError("This turn is running in another process and cannot be stopped here.") from None
    return {"thread_id": thread_id, "stopped_turn_id": turn_id}


HANDLERS = {
    "list_agents": handle_list_agents,
    "list_threads": handle_list_threads,
    "read_thread": handle_read_thread,
    "search": handle_search,
    "get_status": handle_get_status,
    "create_thread": handle_create_thread,
    "send_message": handle_send_message,
    "wait_for_thread": handle_wait_for_thread,
    "stop_thread": handle_stop_thread,
}


async def dispatch(runtime, principal, tool_name: str, raw_args) -> dict:
    """Validate arguments and execute the corresponding handler."""
    handler = HANDLERS.get(tool_name)
    if handler is None:
        raise McpToolError(f"Unknown tool '{tool_name}'.")
    args = validate_tool_arguments(tool_name, raw_args)
    return await handler(runtime, principal, args)
