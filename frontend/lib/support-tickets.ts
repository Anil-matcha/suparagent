// Support tickets (BL-196): the plain logic of the "Tickets" panel, apart from the component.
// A ticket is a Gmail thread seen with a status that is kept in Open Dots only; nothing here changes the owner's mailbox.

export type TicketStatus = "open" | "waiting" | "resolved" | "ignored";
export type Ticket = {
  id: number;
  agent_id: number;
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
};
export type TicketCounts = Record<TicketStatus, number>;
export type TicketList = { agent_id: number; counts: TicketCounts; tickets: Ticket[] };
export type TicketSyncResult = { created: number; reopened: number; waiting: number; checked: number; accounts: number; partial: boolean; error: string | null };
export type TicketChat = { thread_id: number; created: boolean; started: boolean };

export const STATUSES: TicketStatus[] = ["open", "waiting", "resolved"];
// The Tickets page also offers "Not support" (ignored): automated mail and anything the owner dismissed.
export const FILTERS: TicketStatus[] = ["open", "waiting", "resolved", "ignored"];
export const STATUS_LABEL: Record<TicketStatus, string> = { open: "Open", waiting: "Waiting on customer", resolved: "Resolved", ignored: "Not support" };

const MAX_TICKETS = 500;
const isStatus = (value: unknown): value is TicketStatus => value === "open" || value === "waiting" || value === "resolved" || value === "ignored";
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000_000;
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value && value.length <= max ? value : null);

function parseTicket(raw: unknown): Ticket | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "number" || !Number.isInteger(r.id) || typeof r.agent_id !== "number" || !isStatus(r.status)) return null;
  const thread = text(r.thread_id, 200);
  if (!thread || !count(r.reopened_count)) return null;
  return {
    id: r.id, agent_id: r.agent_id, thread_id: thread, subject: text(r.subject, 400), customer: text(r.customer, 400), status: r.status,
    summary: text(r.summary, 4000), summary_by: r.summary_by === "agent" || r.summary_by === "owner" ? r.summary_by : null,
    last_message_at: text(r.last_message_at, 64), resolved_at: text(r.resolved_at, 64), reopened_count: r.reopened_count,
    chat_thread_id: typeof r.chat_thread_id === "number" && Number.isInteger(r.chat_thread_id) ? r.chat_thread_id : null,
  };
}

// A well-formed answer, or null: anything else is an error message, never a half-drawn list. Unknown fields are dropped.
export function parseTicketList(raw: unknown): TicketList | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const c = r.counts as Record<string, unknown> | null;
  if (typeof r.agent_id !== "number" || !c || typeof c !== "object" || !count(c.open) || !count(c.waiting) || !count(c.resolved)) return null;
  const ignored = c.ignored === undefined ? 0 : c.ignored;
  if (!count(ignored)) return null;
  if (!Array.isArray(r.tickets) || r.tickets.length > MAX_TICKETS) return null;
  const tickets: Ticket[] = [];
  for (const item of r.tickets) {
    const ticket = parseTicket(item);
    if (!ticket) return null;
    tickets.push(ticket);
  }
  return { agent_id: r.agent_id, counts: { open: c.open, waiting: c.waiting, resolved: c.resolved, ignored }, tickets };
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

export const SHARE_NOTE = "Only mail inside this worker's share is shown. Statuses are kept here only: nothing changes in Gmail.";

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

// The list on the Tickets page: one status, then the search, newest mail first.
export function visibleTickets(tickets: Ticket[], status: TicketStatus, query: string): Ticket[] {
  return searchTickets(inState(tickets, status), query);
}

// The agents the Tickets page may offer: Gmail is on for them. `agents` need only carry an id and their connector scopes.
export function ticketAgents<T extends { connector_scopes?: Record<string, string> | null; archived_at?: string | null }>(agents: T[]): T[] {
  return agents.filter((a) => !a.archived_at && ["read", "write", "labels"].includes(a.connector_scopes?.gmail ?? ""));
}

// "Last refreshed" for the page header.
export function refreshedText(at: number | null, now: number): string {
  if (at === null) return "Not refreshed yet";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "Last refreshed just now";
  if (minutes < 60) return `Last refreshed ${plural(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `Last refreshed ${plural(hours, "hour")} ago` : `Last refreshed ${plural(Math.floor(hours / 24), "day")} ago`;
}

export function cleanupText(ignored: number): string {
  return ignored === 0 ? "Nothing to clean up: no tickets from automated senders." : `${plural(ignored, "ticket")} from automated senders moved to Not support.`;
}
