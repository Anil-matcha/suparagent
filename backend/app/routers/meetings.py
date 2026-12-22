"""Google Meet session requests, scoped to the owning agent conversation."""

import asyncio
import base64
import binascii
import json

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.meeting import MEETING_DISCLOSURE, MeetingJoinRequest, MeetingListResponse, MeetingResponse
from app.services import meeting_store
from app.meetings import runtime as meeting_runtime
from app.core.config import settings
from app.services.local_access_policy import require_local_access
from app.services.thread_runtime import ThreadRuntime, runtime as default_runtime
from app.services import thread_store


router = APIRouter(
    prefix="/threads",
    tags=["Meetings"],
    dependencies=[Depends(require_local_access)],
)


def get_runtime() -> ThreadRuntime:
    return default_runtime


async def _owned_thread(rt: ThreadRuntime, owner_id: str, thread_id: int):
    async with rt.session() as db:
        thread = await thread_store.get_thread(db, thread_id)
    if thread is None or thread.owner_id != owner_id:
        raise HTTPException(status_code=404, detail="Thread not found")
    return thread


def _response(row) -> MeetingResponse:
    return MeetingResponse.model_validate(row)


@router.post("/{thread_id}/meetings", response_model=MeetingResponse, status_code=202)
async def request_meeting(
    thread_id: int,
    payload: MeetingJoinRequest,
    rt: ThreadRuntime = Depends(get_runtime),
):
    thread = await _owned_thread(rt, rt.owner_id, thread_id)
    if thread.agent_id is None:
        raise HTTPException(status_code=409, detail="Meetings need an agent conversation.")
    problem = meeting_runtime.ready_problem()
    if problem:
        raise HTTPException(status_code=503, detail=problem)
    computers = await rt.computers.for_agents([thread.agent_id])
    computer = computers.get(thread.agent_id)
    if (
        computer is None
        or computer.provider != "boat"
        or computer.kind != "desktop"
        or computer.state != "running"
    ):
        raise HTTPException(
            status_code=409,
            detail="Start a hosted desktop computer for this agent before requesting a meeting.",
        )
    title = (payload.title or "Google Meet call").strip() or "Google Meet call"
    async with rt.session() as db:
        try:
            row, token = await meeting_store.create(
                db,
                owner_id=rt.owner_id,
                agent_id=thread.agent_id,
                thread_id=thread_id,
                title=title,
                url=payload.url,
                disclosure=MEETING_DISCLOSURE,
            )
        except meeting_store.MeetingConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from None
    await meeting_runtime.start(rt, row.id, token)
    return _response(row)


@router.get("/{thread_id}/meetings", response_model=MeetingListResponse)
async def list_meetings(thread_id: int, rt: ThreadRuntime = Depends(get_runtime)):
    await _owned_thread(rt, rt.owner_id, thread_id)
    async with rt.session() as db:
        rows = await meeting_store.list_for_thread(db, rt.owner_id, thread_id)
    return MeetingListResponse(meetings=[_response(row) for row in rows])


@router.post("/{thread_id}/meetings/{meeting_id}/cancel", response_model=MeetingResponse)
async def cancel_meeting(thread_id: int, meeting_id: str, rt: ThreadRuntime = Depends(get_runtime)):
    await _owned_thread(rt, rt.owner_id, thread_id)
    async with rt.session() as db:
        row = await meeting_store.get(db, rt.owner_id, meeting_id)
        if row is None or row.thread_id != thread_id:
            raise HTTPException(status_code=404, detail="Meeting not found")
    try:
        await meeting_runtime.cancel(rt, row)
        async with rt.session() as db:
            row = await meeting_store.transition(db, rt.owner_id, meeting_id, "cancelled")
    except meeting_store.MeetingConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from None
    return _response(row)


class TranscriptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input_audio: dict
    model: str | None = Field(default=None, max_length=100)
    response_format: str | None = Field(default=None, max_length=32)


transcription_router = APIRouter(prefix="/meetings", tags=["Meetings transcription"])


@transcription_router.post("/{meeting_id}/notice", status_code=204)
async def confirm_meeting_notice(
    meeting_id: str,
    authorization: str | None = Header(default=None),
    rt: ThreadRuntime = Depends(get_runtime),
):
    token = authorization[7:] if isinstance(authorization, str) and authorization.startswith("Bearer ") else ""
    if not token or len(token) > 128:
        raise HTTPException(status_code=401, detail="Meeting transcription token required.")
    async with rt.session() as db:
        confirmed = await meeting_store.confirm_notice(db, meeting_id, token)
    if not confirmed:
        raise HTTPException(status_code=401, detail="Meeting transcription token is invalid or expired.")
    return Response(status_code=204)


@transcription_router.post("/{meeting_id}/transcribe")
async def transcribe_meeting_audio(
    meeting_id: str,
    payload: TranscriptionRequest,
    authorization: str | None = Header(default=None),
    rt: ThreadRuntime = Depends(get_runtime),
):
    token = authorization[7:] if isinstance(authorization, str) and authorization.startswith("Bearer ") else ""
    if not token or len(token) > 128:
        raise HTTPException(status_code=401, detail="Meeting transcription token required.")
    async with rt.session() as db:
        meeting = await meeting_store.get_for_transcription(db, meeting_id, token)
    if meeting is None:
        raise HTTPException(status_code=401, detail="Meeting transcription token is invalid or expired.")
    if not isinstance(payload.input_audio, dict):
        raise HTTPException(status_code=422, detail="Audio payload is invalid.")
    encoded = payload.input_audio.get("data")
    audio_format = payload.input_audio.get("format")
    if not isinstance(encoded, str) or len(encoded) > 12_000_000 or audio_format not in {"wav", "flac"}:
        raise HTTPException(status_code=413, detail="Audio segment is too large or unsupported.")
    try:
        audio = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(status_code=422, detail="Audio payload is invalid.") from None
    if not audio or len(audio) > 8_000_000:
        raise HTTPException(status_code=413, detail="Audio segment is too large.")
    key = settings.AUDIO_TRANSCRIPTION_API_KEY.strip()
    if not key:
        raise HTTPException(status_code=503, detail="Configure the audio transcription key before joining meetings.")
    model = settings.AUDIO_TRANSCRIPTION_MODEL.strip()
    data = {"model": model}
    try:
        async with asyncio.timeout(90), httpx.AsyncClient(timeout=httpx.Timeout(90, connect=10), trust_env=False) as client:
            response = await client.post(
                "https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {key}"},
                files={"file": (f"meeting.{audio_format}", audio, f"audio/{audio_format}")},
                data={**data, "response_format": "verbose_json"} if model == "whisper-1" else data,
            )
        if response.status_code != 200 or len(response.content) > 1_000_000:
            raise ValueError()
        result = response.json()
        if not isinstance(result, dict) or not isinstance(result.get("text"), str):
            raise ValueError()
        return JSONResponse({"text": result["text"], "segments": result.get("segments", [])})
    except (httpx.HTTPError, TimeoutError, ValueError, json.JSONDecodeError):
        raise HTTPException(status_code=502, detail="The configured transcription provider failed.") from None
