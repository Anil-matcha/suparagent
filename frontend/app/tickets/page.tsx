"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/AuthGate";
import { LoadingState } from "@/components/chat/PanelState";
import { TicketsPage } from "@/components/tickets/TicketsPage";
import { api, type Agent } from "@/lib/api";

export default function TicketsRoutePage() {
  return (
    <AuthGate>
      <TicketsRoute />
    </AuthGate>
  );
}

function TicketsRoute() {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  useEffect(() => {
    let alive = true;
    void api.listAgents(false).then((list) => { if (alive) setAgents(list); }, () => { if (alive) setAgents([]); });
    return () => { alive = false; };
  }, []);
  if (agents === null) return <div className="p-6"><LoadingState rows={4} /></div>;
  return <div className="h-[100dvh] w-full overflow-hidden"><TicketsPage agents={agents} /></div>;
}
