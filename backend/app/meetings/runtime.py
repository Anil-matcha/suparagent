"""Launch and supervise the pinned Meet bot on an agent's hosted desktop."""

from __future__ import annotations

import asyncio
import json
import shlex
from datetime import UTC, datetime
from pathlib import Path

from app.core.config import settings
from app.core.logging import get_logger
from app.computers import background_jobs
from app.services import meeting_store, thread_store
from app.services.thread_runtime import ThreadRuntime

logger = get_logger(__name__)
_tasks: dict[str, asyncio.Task] = {}
_recap_tasks: dict[str, asyncio.Task] = {}
_SUPERVISOR = Path(__file__).with_name("bot_supervisor.mjs")


def _text(result: dict) -> str:
    blocks = result.get("content") if isinstance(result, dict) else None
    return "\n".join(block.get("text", "") for block in blocks or [] if isinstance(block, dict))


def _json_text(result: dict) -> dict:
    try:
        parsed = json.loads(_text(result))
    except (ValueError, TypeError):
        raise RuntimeError("The hosted computer returned an invalid meeting response.") from None
    if not isinstance(parsed, dict):
        raise RuntimeError("The hosted computer returned an invalid meeting response.")
    return parsed


def _public_base_url() -> str:
    value = settings.SUPARAGENT_PUBLIC_URL.strip() or settings.PERMISSION_HOOK_BASE_URL.strip()
    if not value.startswith("https://") or "localhost" in value or "127.0.0.1" in value:
        raise RuntimeError("Set the public HTTPS app URL before starting a meeting.")
    return value.rstrip("/")


def ready_problem() -> str | None:
    if not settings.AUDIO_TRANSCRIPTION_API_KEY.strip():
        return "Configure AUDIO_TRANSCRIPTION_API_KEY before starting meeting transcription."
    try:
        _public_base_url()
    except RuntimeError as exc:
        return str(exc)
    return None


async def _tool(rt: ThreadRuntime, computer, name: str, arguments: dict) -> dict:
    provider = rt.computers.provider(computer.provider)
    result = await rt.computers._call(provider.tool, rt.computers.spec(computer), name, arguments)
    if not isinstance(result, dict) or not isinstance(result.get("content"), list):
        raise RuntimeError("The hosted computer returned an invalid tool response.")
    if result.get("isError"):
        raise RuntimeError(_text(result)[:1200] or "The hosted computer refused the meeting command.")
    return result


def _transcript_path(meeting) -> str:
    stamp = datetime.now(UTC).strftime("%Y-%m-%d-%H%M")
    slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in meeting.title).strip("-")[:50] or "call"
    return f"meetings/{stamp}-{slug}-{meeting.id[:8]}.md"


async def start(rt: ThreadRuntime, meeting_id: str, transcription_token: str) -> None:
    """Install the pinned bot, announce first, then start the transcribing bot."""
    if meeting_id in _tasks:
        return
    task = asyncio.create_task(_supervise(rt, meeting_id, transcription_token))
    _tasks[meeting_id] = task
    task.add_done_callback(lambda _: _tasks.pop(meeting_id, None))


async def recover(rt: ThreadRuntime) -> None:
    """Reattach polling after a worker restart; never start a second bot."""
    async with rt.session() as db:
        meetings = await meeting_store.list_active(db, rt.owner_id)
    for meeting in meetings:
        if meeting.id in _tasks:
            continue
        if not meeting.bot_id:
            await _fail(rt, meeting.id)
            continue
        try:
            computers = await rt.computers.for_agents([meeting.agent_id])
            computer = computers.get(meeting.agent_id)
            if computer is None or computer.provider != "boat":
                await _fail(rt, meeting.id)
                continue
            task = asyncio.create_task(_poll(rt, computer, meeting.id, meeting.bot_id))
            _tasks[meeting.id] = task
            task.add_done_callback(lambda _, key=meeting.id: _tasks.pop(key, None))
        except Exception as exc:
            logger.warning("meeting bot could not be recovered", meeting_id=meeting.id, error=str(exc)[:500])


async def cancel(rt: ThreadRuntime, meeting) -> None:
    task = _tasks.get(meeting.id)
    if task is not None:
        task.cancel()
    if not meeting.bot_id:
        return
    computers = await rt.computers.for_agents([meeting.agent_id])
    computer = computers.get(meeting.agent_id)
    if computer is None or computer.provider != "boat":
        return
    sandbox_id = computer.container_id or ""
    pid = background_jobs.parse_process_id(sandbox_id, meeting.bot_id)
    if pid is None:
        return
    # The provider starts detached process groups. Kill the group first, then
    # the leader as a fallback for providers that return a single process.
    command = f"kill -TERM -- -{pid} 2>/dev/null || kill -TERM {pid} 2>/dev/null || true"
    await _tool(rt, computer, "exec", {"command": command, "cwd": "/workspace"})


async def shutdown(rt: ThreadRuntime) -> None:
    async with rt.session() as db:
        meetings = await meeting_store.list_active(db, rt.owner_id)
    for meeting in meetings:
        try:
            await cancel(rt, meeting)
        except Exception as exc:
            logger.warning("meeting bot could not be stopped", meeting_id=meeting.id, error=str(exc)[:500])
        async with rt.session() as db:
            try:
                await meeting_store.transition(db, rt.owner_id, meeting.id, "failed", patch={"failure": "unavailable"})
            except meeting_store.MeetingConflict:
                pass


async def _supervise(rt: ThreadRuntime, meeting_id: str, token: str) -> None:
    try:
        async with rt.session() as db:
            meeting = await meeting_store.get(db, rt.owner_id, meeting_id)
        if meeting is None or meeting.state != "queued":
            return
        computers = await rt.computers.for_agents([meeting.agent_id])
        computer = computers.get(meeting.agent_id)
        if computer is None or computer.provider != "boat" or computer.kind != "desktop" or computer.state != "running":
            raise RuntimeError("A running Boat hosted desktop is required for Google Meet.")

        base_url = _public_base_url()
        path = _transcript_path(meeting)
        await _tool(rt, computer, "exec", {"command": "mkdir -p /tmp/open-dots-meeting /workspace/meetings", "cwd": "/workspace"})
        script = _SUPERVISOR.read_text(encoding="utf-8")
        await _tool(rt, computer, "write_file", {"path": "/tmp/open-dots-meeting/bot_supervisor.mjs", "content": script})
        await _tool(rt, computer, "write_file", {
            "path": f"/workspace/{path}",
            "content": f"# {meeting.title}\n\n{meeting.url}\n\nThe meeting assistant posts a transcription notice in the call before capture begins.\n\n",
        })
        input_data = {
            "url": meeting.url,
            "name": "Open Dots meeting assistant",
            "disclosure": meeting.disclosure,
            "transcribeUrl": f"{base_url}/api/v1/meetings/{meeting.id}/transcribe",
            "transcribeToken": token,
            "transcribeModel": settings.AUDIO_TRANSCRIPTION_MODEL,
        }
        command = "node /tmp/open-dots-meeting/bot_supervisor.mjs " + shlex.quote(json.dumps(input_data, separators=(",", ":")))
        launched = _json_text(await _tool(rt, computer, "exec", {"command": command, "cwd": "/workspace", "background": True}))
        process_id = launched.get("process_id")
        if not isinstance(process_id, str):
            raise RuntimeError("The hosted computer did not start the meeting bot.")
        async with rt.session() as db:
            await meeting_store.patch(db, rt.owner_id, meeting_id, {"bot_id": process_id, "transcript_path": path})
            current = await meeting_store.get(db, rt.owner_id, meeting_id)
            if current and current.state == "queued":
                await meeting_store.transition(db, rt.owner_id, meeting_id, "joining")
        await _poll(rt, computer, meeting_id, process_id)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning("meeting bot could not start", meeting_id=meeting_id, error=str(exc)[:1200])
        async with rt.session() as db:
            row = await meeting_store.get(db, rt.owner_id, meeting_id)
            if row and row.state in meeting_store.ACTIVE_STATES:
                try:
                    await meeting_store.transition(db, rt.owner_id, meeting_id, "failed", patch={"failure": str(exc)[:500] or "unavailable"})
                except meeting_store.MeetingConflict:
                    pass


async def _poll(rt: ThreadRuntime, computer, meeting_id: str, process_id: str) -> None:
    seen: set[str] = set()
    while True:
        try:
            result = await _tool(rt, computer, "exec_status", {"process_id": process_id, "wait_seconds": 5})
            status = _json_text(result)
            stdout = status.get("stdout") if isinstance(status.get("stdout"), str) else ""
            for line in stdout.splitlines():
                if not line or line in seen:
                    continue
                seen.add(line)
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                await _event(rt, computer, meeting_id, event)
            if status.get("status") != "running":
                async with rt.session() as db:
                    current = await meeting_store.get(db, rt.owner_id, meeting_id)
                if current and current.state in meeting_store.ACTIVE_STATES:
                    detail = status.get("stderr")
                    failure = str(detail or "The meeting assistant process stopped unexpectedly.")[-500:]
                    async with rt.session() as db:
                        try:
                            await meeting_store.transition(db, rt.owner_id, meeting_id, "failed", patch={"failure": failure})
                        except meeting_store.MeetingConflict:
                            pass
                return
            await asyncio.sleep(2)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("meeting bot status check failed", meeting_id=meeting_id, error=str(exc)[:500])
            await asyncio.sleep(5)


async def _event(rt: ThreadRuntime, computer, meeting_id: str, event: dict) -> None:
    kind = event.get("type")
    async with rt.session() as db:
        meeting = await meeting_store.get(db, rt.owner_id, meeting_id)
        if meeting is None or meeting.state not in meeting_store.ACTIVE_STATES:
            return
        if kind == "notice_posted":
            at = _parse_at(event.get("at"))
            await meeting_store.patch(db, rt.owner_id, meeting_id, {"notice_posted_at": at})
            return
        if kind == "state":
            state = {"joining": "joining", "awaiting_admission": "waiting", "active": "live", "completed": "ended", "failed": "failed"}.get(event.get("status"))
            if state and state != meeting.state:
                try:
                    await meeting_store.transition(db, rt.owner_id, meeting_id, state, patch={"failure": "unavailable" if state == "failed" else None})
                except meeting_store.MeetingConflict:
                    return
                if state == "ended" and meeting_id not in _recap_tasks:
                    task = asyncio.create_task(_write_recap(rt, meeting_id))
                    _recap_tasks[meeting_id] = task
                    task.add_done_callback(lambda _: _recap_tasks.pop(meeting_id, None))
            return
        if kind == "transcript" and event.get("completed") is True and isinstance(event.get("text"), str):
            speaker = str(event.get("speaker") or "Participant")[:160]
            text = " ".join(event["text"].split())[:12_000]
            if not text:
                return
            path = meeting.transcript_path
            await meeting_store.append_event(db, rt.owner_id, meeting_id, {"kind": "transcript", "speaker": speaker, "text": text, "at": str(event.get("at") or "")})
        else:
            return
    await _tool(rt, computer, "exec", {
        "command": "mkdir -p " + shlex.quote("/workspace/meetings") + " && printf '%s\\n\\n' " +
        shlex.quote(f"**{speaker}:** {text}") + " >> " + shlex.quote(f"/workspace/{path}"),
        "cwd": "/workspace",
    })


async def _write_recap(rt: ThreadRuntime, meeting_id: str) -> None:
    deadline = asyncio.get_running_loop().time() + 3600
    try:
        async with rt.session() as db:
            meeting = await meeting_store.get(db, rt.owner_id, meeting_id)
        if meeting is None or meeting.state != "ended" or not meeting.transcript_path:
            return
        prompt = (
            f"The Google Meet call {meeting.title!r} has ended. Read the transcript file "
            f"{meeting.transcript_path} in your workspace. Write a concise summary and the agreed actions "
            "with owners. End your response with a JSON object on its own line using exactly this shape: "
            '{"summary":"...","actions":[{"text":"...","owner":"..."}]}. '
            "Do not send messages or perform follow-up actions outside this conversation."
        )
        while asyncio.get_running_loop().time() < deadline:
            try:
                turn = await rt.send_turn(meeting.thread_id, prompt, internal=True, configuration_allowed=True)
                break
            except thread_store.ThreadBusy:
                await asyncio.sleep(5)
        else:
            return
        while asyncio.get_running_loop().time() < deadline:
            async with rt.session() as db:
                current = await thread_store.get_turn(db, turn.id)
            if current is None or current.status in {"failed", "cancelled", "interrupted"}:
                return
            if current.status == "succeeded":
                answer = current.result or ""
                recap = _recap_from_answer(answer)
                async with rt.session() as db:
                    await meeting_store.patch(db, rt.owner_id, meeting_id, {"recap": recap})
                return
            await asyncio.sleep(2)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning("meeting recap could not be generated", meeting_id=meeting_id, error=str(exc)[:1000])


def _recap_from_answer(answer: str) -> dict:
    candidate = answer[answer.rfind("{"): answer.rfind("}") + 1] if "{" in answer and "}" in answer else ""
    try:
        value = json.loads(candidate)
    except (ValueError, TypeError):
        value = {}
    summary = value.get("summary") if isinstance(value, dict) else None
    actions = value.get("actions") if isinstance(value, dict) else None
    if not isinstance(summary, str) or not summary.strip():
        summary = answer.strip()[:12_000] or "The call ended without a recap."
    clean_actions = []
    if isinstance(actions, list):
        for item in actions[:100]:
            if isinstance(item, dict) and isinstance(item.get("text"), str) and item["text"].strip():
                clean_actions.append({"text": item["text"].strip()[:1000], "owner": str(item.get("owner") or "")[:160] or None})
    return {"summary": summary.strip()[:12_000], "actions": clean_actions}


async def _fail(rt: ThreadRuntime, meeting_id: str) -> None:
    async with rt.session() as db:
        row = await meeting_store.get(db, rt.owner_id, meeting_id)
        if row and row.state in meeting_store.ACTIVE_STATES:
            try:
                await meeting_store.transition(db, rt.owner_id, meeting_id, "failed", patch={"failure": "The meeting assistant process stopped unexpectedly."})
            except meeting_store.MeetingConflict:
                pass


def _parse_at(value: object) -> datetime:
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            pass
    return datetime.now(UTC)
