"""Support tickets for a Customer support worker (BL-196).

GET  /api/v1/agents/{id}/tickets                         the tickets visible inside the agent's share, with counts
POST /api/v1/agents/{id}/tickets/cleanup                 mark tickets from automated senders as ignored (local only)
POST /api/v1/agents/{id}/tickets/sync                    read recent mail and update the tickets (reads only)
PUT  /api/v1/agents/{id}/tickets/{ticket}/status         open, waiting, resolved or ignored (resolved needs the owner's summary)
POST /api/v1/agents/{id}/tickets/{ticket}/chat           the conversation about this ticket (created on first use)
POST /api/v1/agents/{id}/tickets/{ticket}/resolve        open that conversation and ask the agent to write the summary and close it

A status is kept in Open Dots only: nothing here changes the owner's mailbox."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.agents import get_runtime
from app.schemas.support_tickets import TicketChat, TicketCleanup, TicketList, TicketResponse, TicketStatusRequest, TicketSync
from app.services import support_tickets
from app.services.local_access_policy import require_local_access
from app.services.thread_runtime import ThreadRuntime

router = APIRouter(
    prefix="/agents",
    tags=["Support tickets"],
    dependencies=[Depends(require_local_access)],
)


def _missing() -> HTTPException:
    return HTTPException(status_code=404, detail="Ticket not found")


@router.get("/{agent_id}/tickets", response_model=TicketList)
async def list_tickets(agent_id: int, status: Literal["open", "waiting", "resolved", "ignored"] | None = Query(None),
                       rt: ThreadRuntime = Depends(get_runtime)):
    found = await support_tickets.list_tickets(rt, agent_id, status)
    if found is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    return found


@router.post("/{agent_id}/tickets/sync", response_model=TicketSync)
async def sync_tickets(agent_id: int, rt: ThreadRuntime = Depends(get_runtime)):
    found = await support_tickets.sync(rt, agent_id)
    if found is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    return found


@router.post("/{agent_id}/tickets/cleanup", response_model=TicketCleanup)
async def cleanup_tickets(agent_id: int, rt: ThreadRuntime = Depends(get_runtime)):
    """Mark open and waiting tickets from automated senders (noreply, alerts, ...) as ignored. Local records only."""
    found = await support_tickets.cleanup(rt, agent_id)
    if found is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    return found


@router.put("/{agent_id}/tickets/{ticket_id}/status", response_model=TicketResponse)
async def set_ticket_status(agent_id: int, ticket_id: int, body: TicketStatusRequest,
                            rt: ThreadRuntime = Depends(get_runtime)):
    found = await support_tickets.set_status(rt, agent_id, ticket_id, body.status, body.summary)
    if found is None:
        raise _missing()
    if "error" in found:
        raise HTTPException(status_code=422, detail={"error_code": found["code"], "message": found["error"]})
    return found


@router.post("/{agent_id}/tickets/{ticket_id}/chat", response_model=TicketChat)
async def open_ticket_chat(agent_id: int, ticket_id: int, rt: ThreadRuntime = Depends(get_runtime)):
    found = await support_tickets.open_chat(rt, agent_id, ticket_id)
    if found is None:
        raise _missing()
    return found


@router.post("/{agent_id}/tickets/{ticket_id}/resolve", response_model=TicketChat)
async def resolve_ticket(agent_id: int, ticket_id: int, rt: ThreadRuntime = Depends(get_runtime)):
    """The agent writes the summary and closes the ticket with its `support_ticket_close` tool; until it does, the
    ticket keeps its status. Poll the ticket list to see it resolved."""
    found = await support_tickets.open_chat(rt, agent_id, ticket_id, resolve=True)
    if found is None:
        raise _missing()
    return found
