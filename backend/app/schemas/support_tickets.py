"""Support tickets (services/support_tickets.py): a Gmail thread seen as a ticket with a status kept in Open Dots only."""
from typing import Literal

from pydantic import BaseModel, Field


class TicketResponse(BaseModel):
    id: int
    agent_id: int
    account_id: str
    thread_id: str
    subject: str | None
    customer: str | None
    status: Literal["open", "waiting", "resolved", "ignored"]
    summary: str | None
    summary_by: str | None
    last_message_at: str | None
    last_customer_at: str | None
    status_changed_at: str | None
    resolved_at: str | None
    reopened_count: int
    chat_thread_id: int | None


class TicketCounts(BaseModel):
    open: int
    waiting: int
    resolved: int
    ignored: int = 0


class TicketList(BaseModel):
    agent_id: int
    counts: TicketCounts
    tickets: list[TicketResponse]


class TicketSync(BaseModel):
    created: int
    reopened: int
    waiting: int
    checked: int
    accounts: int
    partial: bool
    error: str | None


class TicketStatusRequest(BaseModel):
    status: Literal["open", "waiting", "resolved", "ignored"]
    summary: str | None = Field(default=None, max_length=2000)


class TicketChat(BaseModel):
    thread_id: int
    created: bool
    started: bool


class TicketCleanup(BaseModel):
    ignored: int
