"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type Agent } from "@/lib/api";
import { accountName, type ComposioAccount } from "@/lib/connected-apps";
import { chatRouteHref } from "@/lib/panel";
import {
  accountChoices, accountLabel, autoSortText, sortResultText, cleanupText, lastSyncedAt, lastSyncedText, countsFor, errorText, FILTERS, mergeText, parseTicketChat, parseTicketList, parseTicketSettings, parseTicketSort,
  parseTicketSync, parseTicketThread, plural, PRIORITIES, PRIORITY_LABEL, sortConfirmText, sortCount, SORT_LABEL, STATUS_HINT, STATUS_LABEL, syncText,
  titleOf, visibleTickets, type Ticket, type TicketList, type TicketPriority, type TicketSettings, type TicketSortMode, type TicketStatus, type TicketThread,
} from "@/lib/support-tickets";

const BUTTON = "cursor-pointer rounded-field border border-line px-2.5 py-1 text-xs font-medium hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60";
const FIELD = "rounded-field border border-line bg-transparent px-2 py-1 text-xs";
const REFRESHED_KEY = (agentId: number) => `suparagent:tickets-refreshed:${agentId}`;
const PRIORITY_STYLE: Record<TicketPriority, string> = {
  urgent: "bg-danger/15 text-danger", high: "bg-warning/20 text-ink", normal: "bg-inset text-muted", low: "bg-inset text-muted",
};

function readRefreshed(agentId: number): number | null {
  try {
    const raw = window.localStorage.getItem(REFRESHED_KEY(agentId));
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

function PriorityBadge({ ticket }: { ticket: Ticket }) {
  if (!ticket.priority) return null;
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${PRIORITY_STYLE[ticket.priority]}`}>{PRIORITY_LABEL[ticket.priority]}{ticket.priority_stale ? " (may be out of date)" : ""}</span>;
}

// The Tickets tab of a support agent's drawer: a single column. A list of the worker's support mail as tickets, and on click a detail view
// with the conversation and the actions. The ticket's chat is the normal chat for its thread (opened from the buttons, not rebuilt here).
// Statuses, priorities and the support filter live in Open Dots only: nothing here changes the mailbox.
export function AgentTicketsTab({ agent }: { agent: Agent }) {
  const router = useRouter();
  const agentId = agent.id;
  const [data, setData] = useState<TicketList | null>(null);
  const [settings, setSettings] = useState<TicketSettings | null>(null);
  const [filterDraft, setFilterDraft] = useState("");
  const [accounts, setAccounts] = useState<ComposioAccount[]>([]);
  const [filter, setFilter] = useState<TicketStatus>("open");
  const [account, setAccount] = useState<string | null>(null);
  const [order, setOrder] = useState<TicketSortMode>("priority");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [thread, setThread] = useState<{ id: number; value: TicketThread | null; error: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [confirmSort, setConfirmSort] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(() => readRefreshed(agentId));
  const [now, setNow] = useState(() => Date.now());
  const live = useRef(true);
  const latest = useRef(0);
  const picked = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const parsed = parseTicketList(await api.getTickets(agentId));
      if (!live.current || mine !== latest.current) return;
      if (parsed) {
        setData(parsed); setError(null);
        if (!picked.current) { picked.current = true; if (parsed.counts.open === 0 && parsed.counts.review > 0) setFilter("review"); }
      } else setError("The tickets came back in a form this tab does not read.");
    } catch (err) {
      if (live.current && mine === latest.current) setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
    }
  }, [agentId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
    api.getTicketSettings(agentId).then((raw) => { const s = parseTicketSettings(raw); if (live.current && s) { setSettings(s); setFilterDraft(s.filter); } }, () => {});
    api.listComposioAccounts().then((list) => { if (live.current) setAccounts(list.filter((a) => a.toolkit === "gmail")); }, () => {});
  }, [agentId, reload]);

  const tickets = useMemo(() => data?.tickets ?? [], [data]);
  const choices = useMemo(() => accountChoices(tickets, accounts), [tickets, accounts]);
  const activeAccount = account !== null && choices.some((c) => c.id === account) ? account : null;
  const counts = useMemo(() => countsFor(tickets, activeAccount), [tickets, activeAccount]);
  const rows = useMemo(() => visibleTickets(tickets, filter, query, activeAccount, order), [tickets, filter, query, activeAccount, order]);
  const selected = tickets.find((t) => t.id === selectedId) ?? null;
  const labelOf = (id: string) => accountLabel(accounts.map((a) => ({ id: a.id, alias: a.alias, label: accountName(a) === a.id ? null : accountName(a) })), id);

  // Read the conversation of the selected ticket (read-only; the server checks the share again).
  useEffect(() => {
    if (selectedId === null) return;
    let alive = true;
    api.getTicketThread(agentId, selectedId).then(
      (raw) => { if (alive) { const value = parseTicketThread(raw); setThread({ id: selectedId, value, error: value ? null : "The conversation came back in a form this tab does not read." }); } },
      (err) => { if (alive) setThread({ id: selectedId, value: null, error: err instanceof ApiError && err.status === 404 ? "This conversation is no longer available (it may be outside this worker's share)." : "The conversation could not be read from Gmail right now. Try again in a moment." }); },
    );
    return () => { alive = false; };
  }, [agentId, selectedId]);

  // New mail arrives on its own (the server syncs when it does), so quietly re-read the list now and then.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void reload();
      api.getTicketSettings(agentId).then((raw) => { const s = parseTicketSettings(raw); if (live.current && s) setSettings(s); }, () => {});
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [agentId, reload]);

  // While the worker sorts, watch the review count go down; stop when it reaches zero or after two minutes.
  useEffect(() => {
    if (!sorting) return;
    const started = Date.now();
    let serverRunning = false;
    const timer = window.setInterval(() => {
      void reload();
      // The server says when the sort run is over and how it went; the time limit is only the fallback for the "Sorting…" label.
      api.getTicketSettings(agentId).then((raw) => {
        const s = parseTicketSettings(raw);
        if (!live.current || !s) return;
        setSettings(s);
        serverRunning = s.last_sort?.state === "running" && s.last_sort.at >= started - 5000;
        if (s.last_sort && s.last_sort.state !== "running" && s.last_sort.at >= started - 5000) { setSorting(false); setNote(null); }
      }, () => {});
      if (Date.now() - started > (serverRunning ? 45 * 60_000 : 120_000)) setSorting(false);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [sorting, reload, agentId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (sorting && data && data.counts.review === 0) setSorting(false);
  }, [sorting, data]);

  const act = async (key: string, run: () => Promise<void>) => {
    if (busy) return;
    setBusy(key); setError(null); setNote(null);
    try { await run(); } catch (err) {
      if (live.current) setError(errorText(err instanceof ApiError ? err.status : undefined, err instanceof Error ? err.message : ""));
    } finally { if (live.current) setBusy(null); }
    if (live.current) await reload();
  };

  const refresh = () => act("sync", async () => {
    const result = parseTicketSync(await api.syncTickets(agentId));
    const stamp = Date.now();
    try { window.localStorage.setItem(REFRESHED_KEY(agentId), String(stamp)); } catch { /* the time is only a hint */ }
    if (!live.current) return;
    setRefreshedAt(stamp); setNow(stamp);
    setNote(result ? syncText(result) : "The refresh came back in a form this tab does not read.");
    if (result && result.created > 0) { setFilter("review"); setConfirmSort(true); }
  });
  const cleanUp = () => act("cleanup", async () => { const result = await api.cleanupTickets(agentId); if (live.current) setNote(cleanupText(result.ignored)); });
  const mergeDuplicates = () => act("merge", async () => { const result = await api.mergeTicketDuplicates(agentId); if (live.current) setNote(mergeText(result.merged)); });
  const move = (ticket: Ticket, status: TicketStatus) => act(`s${ticket.id}`, async () => { await api.setTicketStatus(agentId, ticket.id, status); });
  const saveOwnNote = (ticket: Ticket, text: string) => act(`s${ticket.id}`, async () => {
    await api.setTicketStatus(agentId, ticket.id, "resolved", text);
    if (live.current) setWriting(null);
  });
  const openChat = (ticket: Ticket, resolve: boolean) => act(`c${ticket.id}`, async () => {
    const chat = parseTicketChat(await (resolve ? api.resolveTicket(agentId, ticket.id) : api.openTicketChat(agentId, ticket.id)));
    if (chat) router.push(chatRouteHref(`thread=${chat.thread_id}`, null));
    else if (live.current) setError("The chat came back in a form this tab does not read.");
  });
  const setPriority = (ticket: Ticket, value: string) => act(`p${ticket.id}`, async () => {
    await api.setTicketPriority(agentId, ticket.id, value === "" ? null : (value as TicketPriority));
  });
  const ignoreSender = (ticket: Ticket) => act(`i${ticket.id}`, async () => {
    const result = await api.ignoreTicketSender(agentId, ticket.id);
    const s = parseTicketSettings(await api.getTicketSettings(agentId));
    if (live.current) { if (s) setSettings(s); setNote(`${plural(result.ignored, "ticket")} from ${result.sender} moved to Not support. New mail from them is skipped.`); setSelectedId(null); }
  });
  const allowSender = (sender: string) => act(`a${sender}`, async () => {
    const s = parseTicketSettings(await api.allowTicketSender(agentId, sender));
    if (live.current && s) setSettings(s);
  });
  const saveFilter = () => act("filter", async () => {
    const s = parseTicketSettings(await api.setTicketFilter(agentId, filterDraft));
    if (live.current && s) { setSettings(s); setFilterDraft(s.filter); setNote(s.filter ? "Support filter saved. The next refresh reads only mail that matches it." : "Support filter cleared."); }
  });
  const [capDraft, setCapDraft] = useState<string | null>(null);
  const saveAutoSort = (enabled: boolean, cap?: number) => act("auto", async () => {
    const s = parseTicketSettings(await api.setTicketAutoSort(agentId, enabled, cap));
    if (live.current && s) { setSettings(s); setCapDraft(null); }
  });
  const sendOpenToReview = () => act("review", async () => {
    const result = await api.sendTicketsToReview(agentId);
    if (live.current) { setNote(`${plural(result.moved, "open ticket")} sent to review.`); setFilter("review"); }
  });
  const sort = () => act("sort", async () => {
    setConfirmSort(false);
    const result = parseTicketSort(await api.sortTickets(agentId));
    if (!live.current) return;
    if (!result) setError("The sort came back in a form this tab does not read.");
    else if (result.count === 0) setNote("Nothing is waiting for review.");
    else if (!result.started) setError("The worker could not start, so nothing was sorted. Its engine may be unavailable; try again in a moment.");
    else { setSorting(true); setNote(`The worker is sorting ${plural(result.count, "thread")} in ${plural(result.batches, "batch")}. This list updates as it goes.`); }
  });

  // -- one ticket ---------------------------------------------------------------------------------------------------------
  if (selected) {
    const view = thread && thread.id === selected.id ? thread : null;
    const latestCustomer = view?.value ? [...view.value.messages].reverse().find((m) => !m.from_owner) : undefined;
    const blocked = busy !== null;
    return (
      <div className="space-y-3 text-sm">
        <button type="button" className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted hover:text-ink" onClick={() => { setSelectedId(null); setWriting(null); }}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to tickets
        </button>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <h3 className="break-words text-base font-semibold">{titleOf(selected)}</h3>
        <p className="break-words text-xs text-muted">
          {selected.customer ?? "Unknown sender"} · {STATUS_LABEL[selected.status]}
          {choices.length > 0 ? ` · ${labelOf(selected.account_id)}` : ""}
          {selected.last_message_at ? ` · last message ${new Date(selected.last_message_at).toLocaleString()}` : ""}
          {selected.reopened_count > 0 ? ` · reopened ${plural(selected.reopened_count, "time")}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <PriorityBadge ticket={selected} />
          <label className="flex items-center gap-1 text-xs text-muted">Priority
            <select aria-label="Priority" className={FIELD} disabled={blocked} value={selected.priority ?? ""} onChange={(e) => void setPriority(selected, e.target.value)}>
              <option value="">Not ranked</option>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </label>
        </div>
        {selected.priority_reason && <p className="text-xs text-muted">Why this priority: {selected.priority_reason}</p>}
        {selected.status === "attention" && selected.summary && <p className="rounded-field border border-line p-3 text-xs"><span className="font-medium">Why it needs your attention:</span> {selected.summary}</p>}
        {selected.status === "ignored" && selected.summary && <p className="rounded-field border border-line p-3 text-xs"><span className="font-medium">Sorted as not support:</span> {selected.summary}</p>}
        {selected.status === "resolved" && selected.summary && (
          <p className="rounded-field border border-line p-3 text-xs"><span className="font-medium">Summary{selected.summary_by === "agent" ? " (by the worker)" : ""}:</span> {selected.summary}</p>
        )}
        <section aria-label="Conversation" className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Conversation</h4>
          {!view && <p className="text-xs text-muted">Reading the conversation…</p>}
          {view?.error && <p role="alert" className="text-xs text-danger">{view.error}</p>}
          {view?.value && view.value.messages.length === 0 && <p className="text-xs text-muted">No messages could be shown for this thread.</p>}
          {view?.value?.older_not_shown && <p className="text-xs text-muted">Older messages are not shown.</p>}
          {view?.value?.messages.map((m, i) => (
            <article key={i} className={`rounded-field border p-3 ${m === latestCustomer ? "border-ink/30 bg-hover/60" : "border-line"}`}>
              <p className="break-words text-xs text-muted">{m.from_owner ? "You" : (m.sender ?? "Unknown sender")}{m.at ? ` · ${new Date(m.at).toLocaleString()}` : ""}{m === latestCustomer ? " · latest from the customer" : ""}</p>
              <p className="mt-1 whitespace-pre-wrap break-words">{m.text || "(no text)"}{m.truncated ? " …" : ""}</p>
            </article>
          ))}
          <p className="text-xs text-muted">The agent drafts replies in Gmail; nothing is sent. Statuses are kept here only.</p>
        </section>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BUTTON} disabled={blocked} onClick={() => void openChat(selected, false)}>Chat about this ticket</button>
          {selected.status !== "resolved" && selected.status !== "ignored" && (
            <>
              <button type="button" className={BUTTON} disabled={blocked} onClick={() => void openChat(selected, true)}>Resolve with the worker</button>
              <button type="button" className={BUTTON} disabled={blocked} onClick={() => setWriting("")}>Resolve with my own note</button>
            </>
          )}
          {(selected.status === "open" || selected.status === "review") && <button type="button" className={BUTTON} disabled={blocked} onClick={() => void move(selected, "waiting")}>Waiting on customer</button>}
          {selected.status !== "open" && <button type="button" className={BUTTON} disabled={blocked} onClick={() => void move(selected, "open")}>{selected.status === "resolved" ? "Reopen" : "Move to Open"}</button>}
          {selected.status !== "review" && <button type="button" className={BUTTON} disabled={blocked} onClick={() => void move(selected, "review")}>Move to To review</button>}
          {selected.status !== "ignored" && selected.status !== "resolved" && <button type="button" className={BUTTON} disabled={blocked} onClick={() => void move(selected, "ignored")}>Not support</button>}
          {selected.status !== "ignored" && <button type="button" className={BUTTON} disabled={blocked} onClick={() => void ignoreSender(selected)}>Not support: all from this sender</button>}
        </div>
        {writing !== null && (
          <div className="space-y-1">
            <label className="block text-xs text-muted" htmlFor="ticket-own-note">A short summary of how it was settled</label>
            <textarea id="ticket-own-note" className="w-full rounded-field border border-line bg-inset p-2 text-sm" rows={3} maxLength={600} value={writing} onChange={(e) => setWriting(e.target.value)} />
            <div className="flex gap-2">
              <button type="button" className={BUTTON} disabled={blocked || !writing.trim()} onClick={() => void saveOwnNote(selected, writing)}>Resolve</button>
              <button type="button" className={BUTTON} onClick={() => setWriting(null)}>Cancel</button>
            </div>
          </div>
        )}
        <p className="text-xs text-muted">The chat opens in the normal chat view with the thread read for you; nothing changes in Gmail.</p>
      </div>
    );
  }

  // -- the list -----------------------------------------------------------------------------------------------------------
  const review = counts.review;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void refresh()}>{busy === "sync" ? "Reading mail…" : "Refresh from Gmail"}</button>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void cleanUp()} title="Move tickets from noreply, alert and notification senders to Not support">{busy === "cleanup" ? "Cleaning up…" : "Clean up"}</button>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void mergeDuplicates()} title="The same email in two connected Gmail accounts becomes one ticket">{busy === "merge" ? "Merging…" : "Merge duplicates"}</button>
        <span className="text-xs text-muted" aria-live="polite">{lastSyncedText(lastSyncedAt(settings, refreshedAt), now)}</span>
      </div>
      {settings && (
        <div className="flex flex-wrap items-center gap-2 rounded-field border border-line p-2 text-xs">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={settings.auto_sort} disabled={busy !== null} onChange={(e) => void saveAutoSort(e.target.checked)} />
            Sort new mail automatically
          </label>
          <label className="flex items-center gap-1 text-muted" htmlFor="auto-sort-cap">Daily limit
            <input id="auto-sort-cap" type="number" min={1} max={500} className={`${FIELD} w-20`} value={capDraft ?? String(settings.auto_sort_cap)} onChange={(e) => setCapDraft(e.target.value)} />
            threads
          </label>
          <button type="button" className={BUTTON} disabled={busy !== null || capDraft === null || !/^\d+$/.test(capDraft) || Number(capDraft) < 1 || Number(capDraft) > 500}
            onClick={() => void saveAutoSort(settings.auto_sort, Number(capDraft))}>Save limit</button>
          <span className="text-muted" aria-live="polite">{autoSortText(settings, review)}</span>
          {sortResultText(settings.last_sort) && <span className="w-full text-muted" aria-live="polite">{sortResultText(settings.last_sort)}</span>}
        </div>
      )}
      {settings && settings.filter === "" && (
        <p className="rounded-field border border-line p-2 text-xs text-muted">Showing all mail in this worker&apos;s share. Set a support filter so only support mail becomes tickets.</p>
      )}
      <details className="rounded-field border border-line p-2 text-xs">
        <summary className="cursor-pointer font-medium">Support mail filter and ignored senders</summary>
        <div className="mt-2 space-y-2">
          <label className="block text-muted" htmlFor="support-filter">A Gmail search, for example label:support or to:support@example.com. It is added to every refresh; the worker&apos;s share still applies.</label>
          <div className="flex gap-2">
            <input id="support-filter" className={`${FIELD} min-w-0 flex-1`} maxLength={200} value={filterDraft} onChange={(e) => setFilterDraft(e.target.value)} placeholder="label:support" />
            <button type="button" className={BUTTON} disabled={busy !== null || filterDraft === (settings?.filter ?? "")} onClick={() => void saveFilter()}>Save</button>
          </div>
          {settings && settings.ignored_senders.length > 0 && (
            <ul className="space-y-1" aria-label="Ignored senders">
              {settings.ignored_senders.map((sender) => (
                <li key={sender} className="flex items-center justify-between gap-2"><span className="truncate">{sender}</span>
                  <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void allowSender(sender)}>Stop ignoring</button></li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {note && <p role="status" className="text-muted">{note}</p>}
      {choices.length > 0 && (
        <select aria-label="Gmail account" className={`${FIELD} w-full`} value={activeAccount ?? ""} onChange={(e) => setAccount(e.target.value === "" ? null : e.target.value)}>
          <option value="">All accounts</option>
          {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      )}
      <div role="tablist" aria-label="Ticket status" className="flex flex-wrap gap-1">
        {FILTERS.map((status) => (
          <button key={status} type="button" role="tab" aria-selected={filter === status} onClick={() => setFilter(status)} className={`${BUTTON} ${filter === status ? "bg-hover" : ""}`}>
            {STATUS_LABEL[status]} ({counts[status]})
          </button>
        ))}
      </div>
      {STATUS_HINT[filter] && <p className="text-xs text-muted">{STATUS_HINT[filter]}</p>}
      <div className="flex gap-2">
        <input type="search" aria-label="Search tickets" placeholder="Search subject or customer" value={query} onChange={(e) => setQuery(e.target.value)} className={`${FIELD} min-w-0 flex-1`} />
        <select aria-label="Order" className={FIELD} value={order} onChange={(e) => setOrder(e.target.value as TicketSortMode)}>
          {(Object.keys(SORT_LABEL) as TicketSortMode[]).map((m) => <option key={m} value={m}>{SORT_LABEL[m]}</option>)}
        </select>
      </div>
      {filter === "review" && review > 0 && (
        confirmSort ? (
          <div className="flex flex-wrap items-center gap-2 rounded-field border border-line p-2 text-xs">
            <span>{sortConfirmText(review)}</span>
            <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void sort()}>Sort {plural(sortCount(review), "thread")}</button>
            <button type="button" className={BUTTON} onClick={() => setConfirmSort(false)}>Cancel</button>
          </div>
        ) : (
          <button type="button" className={BUTTON} disabled={busy !== null || sorting} onClick={() => setConfirmSort(true)}>{sorting ? `Sorting… ${review} left` : "Sort with the worker"}</button>
        )
      )}
      {filter === "open" && counts.open > 0 && <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void sendOpenToReview()}>Send all open to review</button>}
      <ul aria-label={`${STATUS_LABEL[filter]} tickets`} className="-mx-1">
        {!data && !error && <li className="p-3 text-muted">Loading…</li>}
        {data && rows.length === 0 && (
          <li className="p-3 text-muted">
            {tickets.length === 0 ? "No tickets yet. Refresh from Gmail to turn recent mail into tickets to review." : query ? "No ticket matches that search." : `Nothing in ${STATUS_LABEL[filter]}.`}
          </li>
        )}
        {rows.map((ticket) => (
          <li key={ticket.id}>
            <button type="button" onClick={() => { setSelectedId(ticket.id); setWriting(null); setThread(null); }} className="block w-full cursor-pointer border-b border-line px-2 py-2 text-left hover:bg-hover">
              <span className="flex items-start justify-between gap-2"><span className="block truncate font-medium">{titleOf(ticket)}</span><PriorityBadge ticket={ticket} /></span>
              <span className="block truncate text-xs text-muted">{ticket.customer ?? "Unknown sender"}{choices.length > 0 ? ` · ${labelOf(ticket.account_id)}` : ""}</span>
              {ticket.last_message_at && <span className="block text-xs text-muted">{new Date(ticket.last_message_at).toLocaleString()}</span>}
              {ticket.status === "attention" && ticket.summary && <span className="block truncate text-xs text-muted">Why: {ticket.summary}</span>}
              {ticket.status === "ignored" && ticket.summary && <span className="block truncate text-xs text-muted">Sorted as not support: {ticket.summary}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
