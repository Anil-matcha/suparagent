"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { levelOf, type Scopes } from "@/lib/connected-apps";
import { chatRouteHref } from "@/lib/panel";
import {
  errorText, inState, parseTicketChat, parseTicketList, parseTicketSync, plural, SHARE_NOTE, STATUSES, STATUS_LABEL, syncText, titleOf,
  type Ticket, type TicketList, type TicketStatus,
} from "@/lib/support-tickets";

const BUTTON = "rounded-field border border-line px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-60";
const SMALL = "rounded-field border border-line px-2 py-1 text-xs font-medium hover:bg-hover disabled:opacity-60";

// The support worker's mail as tickets (BL-196): each thread is open, waiting on the customer, or resolved. The status is kept in
// Open Dots only, so nothing changes in Gmail. A customer reply reopens a ticket; closing one has the worker write a short summary
// in the ticket's own chat. Shown only for a saved agent that has Gmail turned on; the server shows only mail inside its share.
export function TicketsPanel({ agentId, connectorScopes }: { agentId: number | null; connectorScopes: Scopes | null | undefined }) {
  const router = useRouter();
  const shown = agentId !== null && levelOf(connectorScopes, "gmail") !== "off";
  const [data, setData] = useState<TicketList | null>(null);
  const [tab, setTab] = useState<TicketStatus>("open");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ id: number; text: string } | null>(null);
  const live = useRef(true);
  const latest = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const accept = useCallback((mine: number, raw: unknown) => {
    if (!live.current || mine !== latest.current) return;
    const parsed = parseTicketList(raw);
    if (parsed) { setData(parsed); setError(null); }
    else setError("The tickets came back in a form this page does not read.");
  }, []);
  const reject = useCallback((mine: number, err: unknown) => {
    if (!live.current || mine !== latest.current) return;
    setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
  }, []);

  useEffect(() => {
    if (!shown || agentId === null) return;
    const mine = ++latest.current;
    api.getTickets(agentId).then((raw) => accept(mine, raw), (err) => reject(mine, err));
  }, [shown, agentId, accept, reject]);

  const reload = async () => {
    if (agentId === null) return;
    const mine = ++latest.current;
    try { accept(mine, await api.getTickets(agentId)); } catch (err) { reject(mine, err); }
  };

  // Run one action; the screen shows what went wrong and reloads from the server afterwards.
  const act = async (key: string, run: () => Promise<void>) => {
    if (agentId === null || busy) return;
    setBusy(key); setError(null); setNote(null);
    try { await run(); } catch (err) {
      if (live.current) setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
    } finally { if (live.current) setBusy(null); }
    if (live.current) await reload();
  };

  const refresh = () => act("sync", async () => {
    const result = parseTicketSync(await api.syncTickets(agentId as number));
    if (live.current) setNote(result ? syncText(result) : "The refresh came back in a form this page does not read.");
  });
  const move = (ticket: Ticket, status: TicketStatus) => act(`s${ticket.id}`, async () => { await api.setTicketStatus(agentId as number, ticket.id, status); });
  const saveOwnSummary = (ticket: Ticket, summary: string) => act(`s${ticket.id}`, async () => {
    await api.setTicketStatus(agentId as number, ticket.id, "resolved", summary);
    if (live.current) setWriting(null);
  });
  const openChat = (ticket: Ticket, resolve: boolean) => act(`c${ticket.id}`, async () => {
    const chat = parseTicketChat(await (resolve ? api.resolveTicket(agentId as number, ticket.id) : api.openTicketChat(agentId as number, ticket.id)));
    if (chat) router.push(chatRouteHref(`thread=${chat.thread_id}`, null));
    else if (live.current) setError("The chat came back in a form this page does not read.");
  });

  if (!shown || agentId === null) return null;
  const current = data !== null && data.agent_id === agentId ? data : null;
  const rows = current ? inState(current.tickets, tab) : [];

  return (
    <section className="space-y-2 rounded-field border border-line p-3 text-sm" aria-label="Tickets">
      <h3 className="font-semibold">Tickets</h3>
      <p className="text-xs text-muted">{SHARE_NOTE}</p>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {note && <p role="status" className="text-muted">{note}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Ticket status" className="flex flex-wrap gap-1">
          {STATUSES.map((status) => (
            <button key={status} type="button" role="tab" aria-selected={tab === status} onClick={() => setTab(status)}
              className={`${SMALL} ${tab === status ? "bg-hover" : ""}`}>
              {STATUS_LABEL[status]}{current ? ` (${current.counts[status]})` : ""}
            </button>
          ))}
        </div>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void refresh()}>
          {busy === "sync" ? "Reading mail…" : "Refresh from Gmail"}
        </button>
      </div>
      {!current && !error && <p className="text-muted">Loading…</p>}
      {current && rows.length === 0 && (
        <p className="text-muted">
          {current.tickets.length === 0 ? "No tickets yet. Refresh to turn recent support mail into tickets." : `No ${STATUS_LABEL[tab].toLowerCase()} tickets.`}
        </p>
      )}
      <ul className="space-y-2" aria-label={`${STATUS_LABEL[tab]} tickets`}>
        {rows.map((ticket) => (
          <li key={ticket.id} className="space-y-1 rounded-field border border-line p-2">
            <p className="font-medium break-words">{titleOf(ticket)}</p>
            <p className="text-xs text-muted break-words">
              {ticket.customer ?? "Unknown sender"}
              {ticket.last_message_at ? ` · ${new Date(ticket.last_message_at).toLocaleString()}` : ""}
              {ticket.reopened_count > 0 ? ` · reopened ${plural(ticket.reopened_count, "time")}` : ""}
            </p>
            {ticket.summary && (
              <p className="text-xs"><span className="font-medium">Summary{ticket.summary_by === "agent" ? " (by the worker)" : ""}:</span> {ticket.summary}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={SMALL} disabled={busy !== null} onClick={() => void openChat(ticket, false)}>Chat about this ticket</button>
              {ticket.status !== "resolved" && (
                <button type="button" className={SMALL} disabled={busy !== null} onClick={() => void openChat(ticket, true)}>Resolve with the worker</button>
              )}
              {ticket.status !== "resolved" && (
                <button type="button" className={SMALL} disabled={busy !== null} onClick={() => setWriting({ id: ticket.id, text: "" })}>Resolve with my own note</button>
              )}
              {ticket.status === "open" && <button type="button" className={SMALL} disabled={busy !== null} onClick={() => void move(ticket, "waiting")}>Waiting on customer</button>}
              {ticket.status !== "open" && <button type="button" className={SMALL} disabled={busy !== null} onClick={() => void move(ticket, "open")}>Reopen</button>}
            </div>
            {writing?.id === ticket.id && (
              <div className="space-y-1">
                <label className="block text-xs text-muted" htmlFor={`ticket-note-${ticket.id}`}>A short summary of how it was settled</label>
                <textarea id={`ticket-note-${ticket.id}`} className="w-full rounded-field border border-line bg-inset p-2 text-sm" rows={3} maxLength={600}
                  value={writing.text} onChange={(event) => setWriting({ id: ticket.id, text: event.target.value })} />
                <div className="flex gap-2">
                  <button type="button" className={SMALL} disabled={busy !== null || !writing.text.trim()} onClick={() => void saveOwnSummary(ticket, writing.text)}>Resolve</button>
                  <button type="button" className={SMALL} onClick={() => setWriting(null)}>Cancel</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
