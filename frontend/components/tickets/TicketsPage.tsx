"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Agent } from "@/lib/api";
import { chatRouteHref } from "@/lib/panel";
import {
  cleanupText, errorText, FILTERS, parseTicketChat, parseTicketList, parseTicketSync, plural, refreshedText, STATUS_LABEL, syncText,
  titleOf, visibleTickets, ticketAgents, type Ticket, type TicketList, type TicketStatus,
} from "@/lib/support-tickets";

const BUTTON = "cursor-pointer rounded-field border border-line px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60";
const SMALL = "cursor-pointer rounded-field border border-line px-2.5 py-1 text-xs font-medium hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60";
const REFRESHED_KEY = (agentId: number) => `suparagent:tickets-refreshed:${agentId}`;

function readRefreshed(agentId: number): number | null {
  try {
    const raw = window.localStorage.getItem(REFRESHED_KEY(agentId));
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

// The Tickets page: the support worker's mail as tickets, newest first, with the selected ticket's actions on the right. The
// ticket's chat is the normal chat for its thread, opened from the buttons (it is not rebuilt here). Statuses live in Open Dots only.
export function TicketsPage({ agents }: { agents: Agent[] }) {
  const router = useRouter();
  const candidates = useMemo(() => ticketAgents(agents), [agents]);
  const [agentId, setAgentId] = useState<number | null>(candidates[0]?.id ?? null);
  const [data, setData] = useState<TicketList | null>(null);
  const [filter, setFilter] = useState<TicketStatus>("open");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const live = useRef(true);
  const latest = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);

  const active = candidates.some((a) => a.id === agentId) ? agentId : candidates[0]?.id ?? null;

  const reload = useCallback(async (id: number) => {
    const mine = ++latest.current;
    try {
      const parsed = parseTicketList(await api.getTickets(id));
      if (!live.current || mine !== latest.current) return;
      if (parsed) { setData(parsed); setError(null); } else setError("The tickets came back in a form this page does not read.");
    } catch (err) {
      if (live.current && mine === latest.current) setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
    }
  }, []);

  useEffect(() => {
    if (active === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setData(null); setSelectedId(null); setWriting(null); setNote(null); setRefreshedAt(readRefreshed(active));
    void reload(active);
  }, [active, reload]);

  const current = data !== null && data.agent_id === active ? data : null;
  const rows = useMemo(() => (current ? visibleTickets(current.tickets, filter, query) : []), [current, filter, query]);
  const selected = current?.tickets.find((t) => t.id === selectedId) ?? null;

  const act = async (key: string, run: (id: number) => Promise<void>) => {
    if (active === null || busy) return;
    setBusy(key); setError(null); setNote(null);
    try { await run(active); } catch (err) {
      if (live.current) setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
    } finally { if (live.current) setBusy(null); }
    if (live.current) await reload(active);
  };

  const refresh = () => act("sync", async (id) => {
    const result = parseTicketSync(await api.syncTickets(id));
    const stamp = Date.now();
    try { window.localStorage.setItem(REFRESHED_KEY(id), String(stamp)); } catch { /* the time is only a hint */ }
    if (live.current) { setRefreshedAt(stamp); setNow(stamp); setNote(result ? syncText(result) : "The refresh came back in a form this page does not read."); }
  });
  const cleanUp = () => act("cleanup", async (id) => {
    const result = await api.cleanupTickets(id);
    if (live.current) setNote(cleanupText(result.ignored));
  });
  const move = (ticket: Ticket, status: TicketStatus) => act(`s${ticket.id}`, async (id) => { await api.setTicketStatus(id, ticket.id, status); });
  const saveOwnNote = (ticket: Ticket, text: string) => act(`s${ticket.id}`, async (id) => {
    await api.setTicketStatus(id, ticket.id, "resolved", text);
    if (live.current) setWriting(null);
  });
  const openChat = (ticket: Ticket, resolve: boolean) => act(`c${ticket.id}`, async (id) => {
    const chat = parseTicketChat(await (resolve ? api.resolveTicket(id, ticket.id) : api.openTicketChat(id, ticket.id)));
    if (chat) router.push(chatRouteHref(`thread=${chat.thread_id}`, null));
    else if (live.current) setError("The chat came back in a form this page does not read.");
  });

  if (candidates.length === 0 || active === null) {
    return (
      <div className="mx-auto max-w-xl p-8 text-sm">
        <h1 className="text-lg font-semibold">Tickets</h1>
        <p className="mt-2 text-muted">
          Tickets turn a worker&apos;s support mail into a list you can work through. Turn on Gmail for an agent (agent settings, Access) and it will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h1 className="text-lg font-semibold">Tickets</h1>
        {candidates.length > 1 && (
          <select aria-label="Agent" value={active} onChange={(e) => setAgentId(Number(e.target.value))}
            className="rounded-field border border-line bg-transparent px-2 py-1.5 text-sm">
            {candidates.map((a) => <option key={a.id} value={a.id}>{a.title || a.name}</option>)}
          </select>
        )}
        {candidates.length === 1 && <span className="text-muted">{candidates[0].title || candidates[0].name}</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted" aria-live="polite">{refreshedText(refreshedAt, now)}</span>
          <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void cleanUp()}
            title="Move tickets from noreply, alert and notification senders to Not support">
            {busy === "cleanup" ? "Cleaning up…" : "Clean up"}
          </button>
          <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void refresh()}>
            {busy === "sync" ? "Reading mail…" : "Refresh from Gmail"}
          </button>
        </div>
      </header>
      {error && <p role="alert" className="px-4 pt-2 text-danger">{error}</p>}
      {note && <p role="status" className="px-4 pt-2 text-muted">{note}</p>}
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(280px,380px)_1fr]">
        <section aria-label="Ticket list" className="flex min-h-0 flex-col border-r border-line">
          <div role="tablist" aria-label="Ticket status" className="flex flex-wrap gap-1 p-3">
            {FILTERS.map((status) => (
              <button key={status} type="button" role="tab" aria-selected={filter === status} onClick={() => setFilter(status)}
                className={`${SMALL} ${filter === status ? "bg-hover" : ""}`}>
                {STATUS_LABEL[status]}{current ? ` (${current.counts[status]})` : ""}
              </button>
            ))}
          </div>
          <div className="px-3 pb-2">
            <input type="search" aria-label="Search tickets" placeholder="Search subject or customer" value={query}
              onChange={(e) => setQuery(e.target.value)} className="w-full rounded-field border border-line bg-transparent px-3 py-1.5 text-sm placeholder:text-muted" />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto" aria-label={`${STATUS_LABEL[filter]} tickets`}>
            {!current && !error && <li className="p-4 text-muted">Loading…</li>}
            {current && rows.length === 0 && (
              <li className="p-4 text-muted">
                {current.tickets.length === 0 ? "No tickets yet. Refresh from Gmail to turn recent support mail into tickets." : query ? "No ticket matches that search." : `No ${STATUS_LABEL[filter].toLowerCase()} tickets.`}
              </li>
            )}
            {rows.map((ticket) => (
              <li key={ticket.id}>
                <button type="button" aria-current={ticket.id === selectedId ? "true" : undefined} onClick={() => { setSelectedId(ticket.id); setWriting(null); }}
                  className={`block w-full cursor-pointer border-b border-line px-4 py-2.5 text-left hover:bg-hover ${ticket.id === selectedId ? "bg-hover" : ""}`}>
                  <span className="block truncate font-medium">{titleOf(ticket)}</span>
                  <span className="block truncate text-xs text-muted">{ticket.customer ?? "Unknown sender"}</span>
                  {ticket.last_message_at && <span className="block text-xs text-muted">{new Date(ticket.last_message_at).toLocaleString()}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section aria-label="Selected ticket" className="min-h-0 overflow-y-auto p-5">
          {!selected && <p className="text-muted">Select a ticket to read it, chat about it with the worker, or resolve it.</p>}
          {selected && (
            <div className="max-w-2xl space-y-3">
              <h2 className="break-words text-base font-semibold">{titleOf(selected)}</h2>
              <p className="break-words text-xs text-muted">
                {selected.customer ?? "Unknown sender"} · {STATUS_LABEL[selected.status]}
                {selected.last_message_at ? ` · last message ${new Date(selected.last_message_at).toLocaleString()}` : ""}
                {selected.reopened_count > 0 ? ` · reopened ${plural(selected.reopened_count, "time")}` : ""}
              </p>
              {selected.status === "resolved" && selected.summary && (
                <p className="rounded-field border border-line p-3">
                  <span className="font-medium">Summary{selected.summary_by === "agent" ? " (by the worker)" : ""}:</span> {selected.summary}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void openChat(selected, false)}>Chat about this ticket</button>
                {selected.status !== "resolved" && selected.status !== "ignored" && (
                  <>
                    <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void openChat(selected, true)}>Resolve with the worker</button>
                    <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => setWriting("")}>Resolve with my own note</button>
                  </>
                )}
                {selected.status === "open" && <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void move(selected, "waiting")}>Waiting on customer</button>}
                {selected.status !== "open" && <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void move(selected, "open")}>Reopen</button>}
                {selected.status !== "ignored" && selected.status !== "resolved" && (
                  <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void move(selected, "ignored")}>Not a support request</button>
                )}
              </div>
              {writing !== null && (
                <div className="space-y-1">
                  <label className="block text-xs text-muted" htmlFor="ticket-own-note">A short summary of how it was settled</label>
                  <textarea id="ticket-own-note" className="w-full rounded-field border border-line bg-inset p-2 text-sm" rows={3} maxLength={600}
                    value={writing} onChange={(e) => setWriting(e.target.value)} />
                  <div className="flex gap-2">
                    <button type="button" className={SMALL} disabled={busy !== null || !writing.trim()} onClick={() => void saveOwnNote(selected, writing)}>Resolve</button>
                    <button type="button" className={SMALL} onClick={() => setWriting(null)}>Cancel</button>
                  </div>
                </div>
              )}
              <p className="text-xs text-muted">
                The chat opens in the normal chat view with the thread read for you; replies are saved as Gmail drafts and nothing changes in Gmail.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
