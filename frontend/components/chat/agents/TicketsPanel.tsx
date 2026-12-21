"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { levelOf, type Scopes } from "@/lib/connected-apps";
import { parseTicketList, plural, type TicketList } from "@/lib/support-tickets";

// A short summary of the agent's tickets (BL-196) with a link to the Tickets page, where they are worked. Shown only for a saved
// agent that has Gmail turned on; the server shows only mail inside its share.
export function TicketsPanel({ agentId, connectorScopes }: { agentId: number | null; connectorScopes: Scopes | null | undefined }) {
  const shown = agentId !== null && levelOf(connectorScopes, "gmail") !== "off";
  const [data, setData] = useState<TicketList | null>(null);
  useEffect(() => {
    if (!shown || agentId === null) return;
    let alive = true;
    api.getTickets(agentId).then((raw) => { if (alive) setData(parseTicketList(raw)); }, () => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [shown, agentId]);
  if (!shown || agentId === null) return null;
  const counts = data !== null && data.agent_id === agentId ? data.counts : null;
  return (
    <section className="space-y-1 rounded-field border border-line p-3 text-sm" aria-label="Tickets">
      <h3 className="font-semibold">Tickets</h3>
      <p className="text-xs text-muted">
        {counts ? `${plural(counts.open, "open ticket")}, ${counts.waiting} waiting on the customer, ${counts.resolved} resolved.` : "Support mail from Gmail as tickets."}
      </p>
      <Link href="/tickets/" className="text-xs font-medium underline">Open Tickets page</Link>
    </section>
  );
}
