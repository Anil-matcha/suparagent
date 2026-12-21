// Support tickets (BL-196): the plain logic of the Tickets tab, apart from the component.
// A ticket is a Gmail thread seen with a status that is kept in Open Dots only; nothing here changes the owner's mailbox.

export type TicketStatus = "review" | "open" | "attention" | "waiting" | "resolved" | "ignored";
export type TicketPriority = "urgent" | "high" | "normal" | "low";
export type TicketSortMode = "priority" | "newest" | "waiting";
export type Ticket = {
  id: number;
  agent_id: number;
  account_id: string;
  thread_id: string;
  subject: string | null;
  customer: string | null;
  status: TicketStatus;
  summary: string | null;
  summary_by: "agent" | "owner" | null;
  last_message_at: string | null;
  resolved_at: string | null;
  reopened_count: number;
  chat_thread_id: number | null;
  priority: TicketPriority | null;
  priority_reason: string | null;
  priority_stale: boolean;
};
export type TicketCounts = Record<TicketStatus, number>;
export type TicketList = { agent_id: number; counts: TicketCounts; tickets: Ticket[] };
export type TicketSyncResult = { created: number; reopened: number; waiting: number; checked: number; accounts: number; partial: boolean; error: string | null };
export type TicketChat = { thread_id: number; created: boolean; started: boolean };
export type ThreadMessage = { sender: string | null; at: string | null; from_owner: boolean; text: string; truncated: boolean };
export type TicketThread = { ticket_id: number; messages: ThreadMessage[]; older_not_shown: boolean };
// What the latest sort run did, from the server: how many of the `requested` tickets left review (`sorted`). `at` is epoch ms.
export type TicketSortResult = { state: "running" | "done" | "unknown"; requested: number; sorted: number; followup: boolean; at: number };
export type TicketSettings = {
  filter: string; ignored_senders: string[];
  auto_sort: boolean; auto_sort_cap: number; auto_sort_used: number; last_synced_at: number | null; // last_synced_at: epoch ms
  last_sort: TicketSortResult | null;
  chat_thread_id: number | null; // the agent's one Tickets conversation, once it has started
};
export type TicketSort = { thread_id: number | null; count: number; batches: number; started: boolean };

// Every state is always offered, each with its count. "Not support" is just another section, not a bin.
export const FILTERS: TicketStatus[] = ["review", "open", "attention", "waiting", "resolved", "ignored"];
export const STATUS_LABEL: Record<TicketStatus, string> = { review: "To review", open: "Open", attention: "Needs your attention", waiting: "Waiting on customer", resolved: "Resolved", ignored: "Not support" };
// One short line under the tabs saying what the selected state holds.
export const STATUS_HINT: Partial<Record<TicketStatus, string>> = {
  attention: "Mail you must act on that is not a customer asking for help: a balance or payment problem, an account or legal notice, an expiring domain.",
};
export const PRIORITIES: TicketPriority[] = ["urgent", "high", "normal", "low"];
export const PRIORITY_LABEL: Record<TicketPriority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };
export const SORT_LABEL: Record<TicketSortMode, string> = { priority: "Priority", newest: "Newest", waiting: "Waiting longest" };
export const SORT_CAP = 100; // tickets one "Sort with the worker" click sends; the server enforces the same cap

const MAX_TICKETS = 500;
const isStatus = (value: unknown): value is TicketStatus => typeof value === "string" && (FILTERS as string[]).includes(value);
const isPriority = (value: unknown): value is TicketPriority => typeof value === "string" && (PRIORITIES as string[]).includes(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000_000;
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value && value.length <= max ? value : null);

function parseTicket(raw: unknown): Ticket | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "number" || !Number.isInteger(r.id) || typeof r.agent_id !== "number" || !isStatus(r.status)) return null;
  const thread = text(r.thread_id, 200);
  if (!thread || !count(r.reopened_count)) return null;
  return {
    id: r.id, agent_id: r.agent_id, account_id: text(r.account_id, 200) ?? "", thread_id: thread, subject: text(r.subject, 400), customer: text(r.customer, 400), status: r.status,
    summary: text(r.summary, 4000), summary_by: r.summary_by === "agent" || r.summary_by === "owner" ? r.summary_by : null,
    last_message_at: text(r.last_message_at, 64), resolved_at: text(r.resolved_at, 64), reopened_count: r.reopened_count,
    chat_thread_id: typeof r.chat_thread_id === "number" && Number.isInteger(r.chat_thread_id) ? r.chat_thread_id : null,
    priority: isPriority(r.priority) ? r.priority : null, priority_reason: text(r.priority_reason, 300), priority_stale: r.priority_stale === true,
  };
}

// A well-formed answer, or null: anything else is an error message, never a half-drawn list. Unknown fields are dropped.
export function parseTicketList(raw: unknown): TicketList | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const c = r.counts as Record<string, unknown> | null;
  if (typeof r.agent_id !== "number" || !c || typeof c !== "object" || !count(c.open) || !count(c.waiting) || !count(c.resolved)) return null;
  const ignored = c.ignored === undefined ? 0 : c.ignored;
  const review = c.review === undefined ? 0 : c.review;
  const attention = c.attention === undefined ? 0 : c.attention;
  if (!count(ignored) || !count(review) || !count(attention)) return null;
  if (!Array.isArray(r.tickets) || r.tickets.length > MAX_TICKETS) return null;
  const tickets: Ticket[] = [];
  for (const item of r.tickets) {
    const ticket = parseTicket(item);
    if (!ticket) return null;
    tickets.push(ticket);
  }
  return { agent_id: r.agent_id, counts: { review, open: c.open, attention, waiting: c.waiting, resolved: c.resolved, ignored }, tickets };
}

export function parseTicketSync(raw: unknown): TicketSyncResult | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!count(r.created) || !count(r.reopened) || !count(r.waiting) || !count(r.checked) || !count(r.accounts) || typeof r.partial !== "boolean") return null;
  return { created: r.created, reopened: r.reopened, waiting: r.waiting, checked: r.checked, accounts: r.accounts, partial: r.partial, error: typeof r.error === "string" ? r.error : null };
}

export function parseTicketChat(raw: unknown): TicketChat | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.thread_id !== "number" || !Number.isInteger(r.thread_id) || typeof r.created !== "boolean" || typeof r.started !== "boolean") return null;
  return { thread_id: r.thread_id, created: r.created, started: r.started };
}

export function parseTicketThread(raw: unknown): TicketThread | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.ticket_id !== "number" || !Array.isArray(r.messages) || r.messages.length > 100) return null;
  const messages: ThreadMessage[] = [];
  for (const item of r.messages) {
    if (typeof item !== "object" || item === null) return null;
    const m = item as Record<string, unknown>;
    if (typeof m.text !== "string" || typeof m.from_owner !== "boolean") return null;
    messages.push({ sender: text(m.sender, 400), at: text(m.at, 64), from_owner: m.from_owner, text: m.text.slice(0, 5000), truncated: m.truncated === true });
  }
  return { ticket_id: r.ticket_id, messages, older_not_shown: r.older_not_shown === true };
}

export function parseTicketSettings(raw: unknown): TicketSettings | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.filter !== "string" || !Array.isArray(r.ignored_senders) || !r.ignored_senders.every((x) => typeof x === "string")) return null;
  const cap = typeof r.auto_sort_cap === "number" && Number.isInteger(r.auto_sort_cap) && r.auto_sort_cap >= 1 && r.auto_sort_cap <= 500 ? r.auto_sort_cap : 50;
  const used = count(r.auto_sort_used) ? r.auto_sort_used : 0;
  const synced = typeof r.last_synced_at === "string" ? Date.parse(r.last_synced_at) : NaN;
  return {
    filter: r.filter.slice(0, 400), ignored_senders: (r.ignored_senders as string[]).slice(0, 200),
    auto_sort: r.auto_sort === true, auto_sort_cap: cap, auto_sort_used: used, last_synced_at: Number.isFinite(synced) ? synced : null,
    last_sort: parseSortResult(r.last_sort),
    chat_thread_id: typeof r.chat_thread_id === "number" && Number.isInteger(r.chat_thread_id) && r.chat_thread_id > 0 ? r.chat_thread_id : null,
  };
}

function parseSortResult(raw: unknown): TicketSortResult | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.state !== "running" && r.state !== "done" && r.state !== "unknown") return null;
  if (!count(r.requested) || !count(r.sorted) || r.sorted > r.requested || typeof r.at !== "string") return null;
  const at = Date.parse(r.at);
  if (!Number.isFinite(at)) return null;
  return { state: r.state, requested: r.requested, sorted: r.sorted, followup: r.followup === true, at };
}

export function parseTicketSort(raw: unknown): TicketSort | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!count(r.count) || !count(r.batches) || typeof r.started !== "boolean") return null;
  return { thread_id: typeof r.thread_id === "number" ? r.thread_id : null, count: r.count, batches: r.batches, started: r.started };
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export const titleOf = (ticket: Ticket): string => ticket.subject ?? "(no subject)";

// The tickets in one state, newest mail first; the server sorts too, this keeps the screen stable after a local change.
export function inState(tickets: Ticket[], status: TicketStatus): Ticket[] {
  return tickets.filter((t) => t.status === status).sort((a, b) => (b.last_message_at ?? "").localeCompare(a.last_message_at ?? "") || b.id - a.id);
}

// What a refresh found, in the owner's words.
export function syncText(result: TicketSyncResult): string {
  if (result.error === "no_gmail") return "Turn on Gmail for this worker to see tickets.";
  const parts = [`${plural(result.created, "new ticket")}`];
  if (result.reopened > 0) parts.push(`${plural(result.reopened, "ticket")} reopened by a customer reply`);
  if (result.waiting > 0) parts.push(`${plural(result.waiting, "ticket")} now waiting on the customer`);
  const base = parts.join(", ") + ".";
  if (result.error) return `${base} Some mail could not be read; try again in a moment.`;
  return result.partial ? `${base} Only the newest mail was read.` : base;
}


export function errorText(status: number | undefined, message: string): string {
  if (status === 404) return "That ticket is no longer here (it may be outside this worker's share).";
  return message || "Could not reach the tickets. Try again in a moment.";
}

// The search box: a ticket matches when every word is in its subject, customer or summary (case ignored).
export function searchTickets(tickets: Ticket[], query: string): Ticket[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return tickets;
  return tickets.filter((t) => {
    const hay = `${t.subject ?? ""} ${t.customer ?? ""} ${t.summary ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const PRIORITY_RANK: Record<TicketPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const at = (t: Ticket): string => t.last_message_at ?? "";

// Order a list. Priority: urgent first, unranked last, and within one priority the customer who has waited longest first.
export function sortTickets(tickets: Ticket[], mode: TicketSortMode): Ticket[] {
  const rank = (t: Ticket) => (t.priority ? PRIORITY_RANK[t.priority] : 4);
  const sorted = [...tickets];
  if (mode === "newest") return sorted.sort((a, b) => at(b).localeCompare(at(a)) || b.id - a.id);
  if (mode === "waiting") return sorted.sort((a, b) => (at(a) || "~").localeCompare(at(b) || "~") || a.id - b.id);
  return sorted.sort((a, b) => rank(a) - rank(b) || (at(a) || "~").localeCompare(at(b) || "~") || a.id - b.id);
}

// The tickets of one connected Gmail account, or all of them when `account` is null.
export const forAccount = (tickets: Ticket[], account: string | null): Ticket[] => (account === null ? tickets : tickets.filter((t) => t.account_id === account));

// Status counts for the tickets shown (all accounts, or one account).
export function countsFor(tickets: Ticket[], account: string | null): TicketCounts {
  const counts: TicketCounts = { review: 0, open: 0, attention: 0, waiting: 0, resolved: 0, ignored: 0 };
  for (const t of forAccount(tickets, account)) counts[t.status] += 1;
  return counts;
}

// The list on the Tickets tab: one account (or all), one status, then the search, in the chosen order.
export function visibleTickets(tickets: Ticket[], status: TicketStatus, query: string, account: string | null = null, mode: TicketSortMode = "priority"): Ticket[] {
  return sortTickets(searchTickets(inState(forAccount(tickets, account), status), query), mode);
}

// What a person sees for a Gmail account: its address, else the name it was given, else the raw id.
export function accountLabel(accounts: { id: string; alias?: string | null; label?: string | null }[], id: string): string {
  const found = accounts.find((a) => a.id === id);
  return found ? found.label || found.alias || found.id : id;
}

// The account filter: the distinct accounts among the tickets, only when there is more than one.
export function accountChoices(tickets: Ticket[], accounts: { id: string; alias?: string | null; label?: string | null }[]): { id: string; label: string }[] {
  const ids = [...new Set(tickets.map((t) => t.account_id).filter(Boolean))].sort();
  return ids.length > 1 ? ids.map((id) => ({ id, label: accountLabel(accounts, id) })) : [];
}

// Whether the agent drawer shows the Tickets tab: a support worker (decided by the server) with Gmail on.
export function showTicketsTab(agent: { is_support_worker?: boolean; connector_scopes?: Record<string, string> | null; archived_at?: string | null }): boolean {
  return agent.is_support_worker === true && ticketAgents([agent]).length > 0;
}

// What the owner is asked before a sort run, and how many tickets it sends.
// The honest result line of the latest sort run: never silence when the worker recorded nothing.
export function sortResultText(result: TicketSortResult | null): string | null {
  if (!result || result.requested === 0) return null;
  if (result.state === "running") return result.followup ? "The worker is finishing the sort…" : "The worker is sorting…";
  if (result.state === "unknown") return "This app could not tell how the last sort went. Check To review.";
  if (result.sorted === 0) return "The worker did not record any verdicts. Try again, or check that the agent's engine can use the support tools.";
  const left = result.requested - result.sorted;
  return `Sorted ${result.sorted} of ${result.requested} thread${result.requested === 1 ? "" : "s"}.` + (left > 0 ? ` ${left} still wait in To review.` : "");
}
export const sortCount = (review: number): number => Math.min(review, SORT_CAP);
export function sortConfirmText(review: number): string {
  const n = sortCount(review);
  return `Sort ${plural(n, "thread")} with the worker?${review > n ? ` (${review - n} more wait for the next run.)` : ""} The worker reads mail and uses its time; nothing is sent or changed in Gmail.`;
}

// The agents the Tickets tab may be offered for: Gmail is on for them. `agents` need only carry an id and their connector scopes.
export function ticketAgents<T extends { connector_scopes?: Record<string, string> | null; archived_at?: string | null }>(agents: T[]): T[] {
  return agents.filter((a) => !a.archived_at && ["read", "write", "labels"].includes(a.connector_scopes?.gmail ?? ""));
}

// "Last refreshed" for the tab header.
export function refreshedText(at: number | null, now: number): string {
  if (at === null) return "Not refreshed yet";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Last refreshed just now";
  if (minutes < 60) return `Last refreshed ${plural(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `Last refreshed ${plural(hours, "hour")} ago` : `Last refreshed ${plural(Math.floor(hours / 24), "day")} ago`;
}

// The newest of the server's last sync (which includes syncs the new-mail trigger ran) and this screen's own refresh.
export function lastSyncedAt(settings: TicketSettings | null, refreshedAt: number | null): number | null {
  const times = [settings?.last_synced_at ?? null, refreshedAt].filter((x): x is number => x !== null);
  return times.length === 0 ? null : Math.max(...times);
}

export function lastSyncedText(at: number | null, now: number): string {
  return at === null ? "Not synced yet" : refreshedText(at, now).replace("Last refreshed", "Last synced");
}

// What the 'Sort new mail automatically' switch means right now, including today's cap.
export function autoSortText(settings: TicketSettings, review: number): string {
  if (!settings.auto_sort) {
    return review > 0 ? `Automatic sorting is off. ${plural(review, "ticket")} waiting in To review.` : "Automatic sorting is off. New mail waits in To review.";
  }
  const left = Math.max(0, settings.auto_sort_cap - settings.auto_sort_used);
  return `Automatic sorting is on: ${settings.auto_sort_used} of ${plural(settings.auto_sort_cap, "thread")} sorted today` + (left === 0 ? "; new mail waits in To review until tomorrow." : ".");
}

// -- the chat box and the header chips -------------------------------------------------------------------------------------

// The status chips in one row: the ones with tickets, plus Open and Not support always. Needs-attention first.
export const CHIP_ORDER: TicketStatus[] = ["attention", "open", "waiting", "review", "resolved", "ignored"];
export function chipStatuses(counts: TicketCounts, selected: TicketStatus): TicketStatus[] {
  return CHIP_ORDER.filter((s) => counts[s] > 0 || s === "open" || s === "ignored" || s === selected);
}

// "6 min ago" style age of a ticket's last message; empty when there is none.
export function relativeAge(iso: string | null, now: number): string {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days < 60 ? `${days} d` : `${Math.floor(days / 30)} mo`;
}

// "synced 6 min ago" for the small line next to the refresh icon.
export function syncedShort(at: number | null, now: number): string {
  if (at === null) return "not synced yet";
  const age = relativeAge(new Date(at).toISOString(), now);
  return age === "now" ? "synced just now" : `synced ${age} ago`;
}

// The line put before a chat message sent while a ticket is open, so the agent knows which ticket "it" is.
export function contextPrefix(ticket: Pick<Ticket, "id" | "subject">, accountLabel: string | null): string {
  const subject = (ticket.subject ?? "no subject").replace(/\s+/g, " ").slice(0, 80);
  return `[Ticket #${ticket.id}${accountLabel ? ` · ${accountLabel}` : ""} · ${subject}]\n`;
}
export const withContext = (message: string, ticket: Pick<Ticket, "id" | "subject"> | null, accountLabel: string | null): string =>
  ticket ? contextPrefix(ticket, accountLabel) + message : message;

// What the owner typed, taken back out of the prompt text the server stored (the starter and the ticket line are not shown).
export function displayPrompt(prompt: string): string {
  const mark = "Owner's message:\n";
  const at = prompt.lastIndexOf(mark);
  const body = at >= 0 ? prompt.slice(at + mark.length) : prompt;
  return body.replace(/^\[Ticket #\d+[^\]\n]*\]\n/, (m) => m.replace(/\n$/, " ")).trim();
}

export const EXAMPLES_QUEUE = [
  "Show me the urgent tickets",
  "Resolve all the receipts and notifications",
  "Ignore everything from this sender",
  "Which tickets have waited the longest?",
];
export const EXAMPLES_TICKET = [
  "Resolve this: refunded and replied",
  "Make this urgent",
  "Waiting on the customer",
  "Draft a reply",
];
export const examplePrompts = (ticketOpen: boolean): string[] => (ticketOpen ? EXAMPLES_TICKET : EXAMPLES_QUEUE);

export type TicketReceipt = { id: string; at: string | null; by: string | null; text: string; tickets: number; undoable: boolean; undone: boolean };

export function parseReceipts(raw: unknown): TicketReceipt[] | null {
  if (typeof raw !== "object" || raw === null || !Array.isArray((raw as Record<string, unknown>).receipts)) return null;
  const out: TicketReceipt[] = [];
  for (const item of (raw as { receipts: unknown[] }).receipts.slice(0, 50)) {
    if (typeof item !== "object" || item === null) return null;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id || typeof r.text !== "string" || !count(r.tickets)) return null;
    out.push({ id: r.id.slice(0, 40), at: text(r.at, 64), by: text(r.by, 20), text: r.text.slice(0, 300), tickets: r.tickets, undoable: r.undoable === true, undone: r.undone === true });
  }
  return out;
}

// The receipt line shown after a change made by chat: the newest receipt made after `since` (epoch ms) (an undone one is shown as such).
export function freshReceipt(receipts: TicketReceipt[], since: number): TicketReceipt | null {
  return receipts.find((r) => r.at !== null && Date.parse(r.at) >= since - 2000) ?? null;
}
export function receiptText(receipt: TicketReceipt): string {
  if (receipt.undone) return `Undone: ${receipt.text}.`;
  return `${receipt.text.replace(/^./, (c) => c.toUpperCase())}.` + (receipt.undoable ? "" : " This cannot be undone.");
}
export function undoResultText(result: { restored: number; skipped: { id: number; reason: string }[] }): string {
  const skipped = result.skipped.length;
  if (result.restored === 0) return skipped > 0 ? "Nothing was undone: those tickets changed again since." : "Nothing to undo.";
  return `Undone: ${plural(result.restored, "ticket")} put back.` + (skipped > 0 ? ` ${plural(skipped, "ticket")} skipped because they changed again.` : "");
}

// The last few turns of the Tickets conversation, as the owner and the agent said them (what the server stored per turn).
export type ChatLine = { who: "you" | "agent"; text: string; running?: boolean; failed?: boolean };
export function chatLines(turns: { prompt_text: string; status: string; result: string | null; error: string | null }[], keep = 3): ChatLine[] {
  const lines: ChatLine[] = [];
  for (const t of turns.slice(-keep)) {
    lines.push({ who: "you", text: displayPrompt(t.prompt_text) });
    if (t.status === "running") lines.push({ who: "agent", text: t.result ?? "", running: true });
    else if (t.status === "succeeded") lines.push({ who: "agent", text: t.result ?? "" });
    else lines.push({ who: "agent", text: t.error ?? "The agent could not finish this.", failed: true });
  }
  return lines;
}

// A transient status line (a sync or sort result) lasts this long unless the owner dismisses it first.
export const STATUS_LINE_MS = 10_000;
