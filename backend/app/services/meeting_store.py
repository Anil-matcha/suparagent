"""Owner-scoped persistence and state transitions for meeting sessions."""

from datetime import UTC, datetime
import hashlib
import secrets
from uuid import uuid4

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Meeting
from app.db.transactions import begin_write

ACTIVE_STATES = ("queued", "joining", "waiting", "live")
ALLOWED_TRANSITIONS = {
    "queued": {"joining", "failed", "cancelled"},
    "joining": {"waiting", "live", "failed", "cancelled"},
    "waiting": {"joining", "live", "failed", "cancelled"},
    "live": {"joining", "waiting", "ended", "failed", "cancelled"},
    "ended": set(),
    "failed": set(),
    "cancelled": set(),
}


class MeetingConflict(Exception):
    pass


def utcnow() -> datetime:
    return datetime.now(UTC)


async def create(
    db: AsyncSession,
    *,
    owner_id: str,
    agent_id: int,
    thread_id: int,
    title: str,
    url: str,
    disclosure: str,
) -> tuple[Meeting, str]:
    await begin_write(db)
    active = await db.scalar(
        select(Meeting.id).where(
            Meeting.owner_id == owner_id,
            Meeting.agent_id == agent_id,
            Meeting.state.in_(ACTIVE_STATES),
        ).limit(1)
    )
    if active is not None:
        await db.rollback()
        raise MeetingConflict("This agent already has an active meeting.")
    token = secrets.token_urlsafe(32)
    row = Meeting(
        id=str(uuid4()), owner_id=owner_id, agent_id=agent_id, thread_id=thread_id,
        title=title, url=url, disclosure=disclosure,
        transcription_token_hash=hashlib.sha256(token.encode()).hexdigest(), state="queued", events=[],
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise MeetingConflict("This agent already has an active meeting.") from None
    await db.refresh(row)
    return row, token


async def get_for_transcription(db: AsyncSession, meeting_id: str, token: str) -> Meeting | None:
    digest = hashlib.sha256(token.encode()).hexdigest()
    return await db.scalar(
        select(Meeting).where(
            Meeting.id == meeting_id,
            Meeting.transcription_token_hash == digest,
            Meeting.notice_posted_at.is_not(None),
            Meeting.state.in_(ACTIVE_STATES),
        )
    )


async def get_for_notice(db: AsyncSession, meeting_id: str, token: str) -> Meeting | None:
    digest = hashlib.sha256(token.encode()).hexdigest()
    return await db.scalar(
        select(Meeting).where(
            Meeting.id == meeting_id,
            Meeting.transcription_token_hash == digest,
            Meeting.notice_posted_at.is_(None),
            Meeting.state.in_(ACTIVE_STATES),
        )
    )


async def confirm_notice(db: AsyncSession, meeting_id: str, token: str) -> bool:
    digest = hashlib.sha256(token.encode()).hexdigest()
    await begin_write(db)
    row = await db.scalar(select(Meeting).where(Meeting.id == meeting_id).with_for_update())
    if (
        row is None
        or row.transcription_token_hash != digest
        or row.notice_posted_at is not None
        or row.state not in ACTIVE_STATES
    ):
        await db.rollback()
        return False
    now = utcnow()
    event = {"kind": "notice_posted", "at": now.isoformat()}
    await db.execute(
        update(Meeting).where(Meeting.id == meeting_id).values(
            notice_posted_at=now, events=[*(row.events or []), event], updated_at=now
        )
    )
    await db.commit()
    return True


async def get(db: AsyncSession, owner_id: str, meeting_id: str) -> Meeting | None:
    return await db.scalar(select(Meeting).where(Meeting.owner_id == owner_id, Meeting.id == meeting_id))


async def list_for_thread(db: AsyncSession, owner_id: str, thread_id: int, *, limit: int = 50) -> list[Meeting]:
    rows = await db.scalars(
        select(Meeting)
        .where(Meeting.owner_id == owner_id, Meeting.thread_id == thread_id)
        .order_by(Meeting.created_at.desc(), Meeting.id.desc())
        .limit(limit)
    )
    return list(rows)


async def list_active(db: AsyncSession, owner_id: str) -> list[Meeting]:
    rows = await db.scalars(select(Meeting).where(Meeting.owner_id == owner_id, Meeting.state.in_(ACTIVE_STATES)))
    return list(rows)


async def transition(
    db: AsyncSession,
    owner_id: str,
    meeting_id: str,
    target: str,
    *,
    patch: dict | None = None,
) -> Meeting | None:
    await begin_write(db)
    row = await db.scalar(
        select(Meeting).where(Meeting.owner_id == owner_id, Meeting.id == meeting_id).with_for_update()
    )
    if row is None:
        await db.rollback()
        return None
    if target not in ALLOWED_TRANSITIONS.get(row.state, set()):
        await db.rollback()
        raise MeetingConflict(f"Meeting cannot move from {row.state} to {target}.")
    now = utcnow()
    changes = {**(patch or {}), "state": target, "updated_at": now}
    if target == "live":
        changes["live_at"] = now
    if target in {"ended", "failed", "cancelled"}:
        changes["ended_at"] = now
    await db.execute(
        update(Meeting)
        .where(Meeting.id == meeting_id, Meeting.owner_id == owner_id)
        .values(**changes)
    )
    await db.commit()
    return await get(db, owner_id, meeting_id)


async def patch(db: AsyncSession, owner_id: str, meeting_id: str, values: dict) -> Meeting | None:
    await begin_write(db)
    row = await db.scalar(
        select(Meeting).where(Meeting.owner_id == owner_id, Meeting.id == meeting_id).with_for_update()
    )
    if row is None:
        await db.rollback()
        return None
    changes = {**values, "updated_at": utcnow()}
    await db.execute(
        update(Meeting).where(Meeting.id == meeting_id, Meeting.owner_id == owner_id).values(**changes)
    )
    await db.commit()
    return await get(db, owner_id, meeting_id)


async def append_event(db: AsyncSession, owner_id: str, meeting_id: str, event: dict) -> Meeting | None:
    await begin_write(db)
    row = await db.scalar(
        select(Meeting).where(Meeting.owner_id == owner_id, Meeting.id == meeting_id).with_for_update()
    )
    if row is None:
        await db.rollback()
        return None
    await db.execute(
        update(Meeting)
        .where(Meeting.id == meeting_id, Meeting.owner_id == owner_id)
        .values(events=[*(row.events or []), event], updated_at=utcnow())
    )
    await db.commit()
    return await get(db, owner_id, meeting_id)
