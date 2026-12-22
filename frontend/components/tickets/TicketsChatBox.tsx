"use client";

import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type ThreadTurn } from "@/lib/api";
import { chatRouteHref } from "@/lib/panel";
import { GmailDraftsCard } from "@/components/chat/GmailDraftsCard";
import { draftsRequestOf, type DraftsRequest } from "@/lib/gmail-drafts";
import {
  ALLOW_DRAFTS_CHIP, chatLines, chipMessage, draftsAllowed, examplePrompts, type GmailLevel, freshReceipt, parseReceipts, parseTicketChat, receiptText, undoResultText, withContext,
  type TicketReceipt,
} from "@/lib/support-tickets";

type Context = { id: number; subject: string | null; accountLabel: string | null } | null;

// The chat box of the Tickets tab. Every ticket action is a message to the agent's one Tickets conversation: the agent changes
// tickets with its own tools, and this shows its last few messages and, after a change, a receipt line with Undo. The full chat
// view (streaming, tool cards) is not embedded in this narrow drawer; "Open full chat" goes to it.
export function TicketsChatBox({ agentId, agentName, gmailLevel, threadId, context, onThread, onChanged }: {
  agentId: number; agentName: string; gmailLevel: GmailLevel | null; threadId: number | null; context: Context; onThread: (id: number) => void; onChanged: () => void;
}) {
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<ThreadTurn[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TicketReceipt | null>(null);
  const [undoNote, setUndoNote] = useState<string | null>(null);
  // Whether the agent may save Gmail drafts (its Gmail level), the agent's own "Allow drafts" request seen in the conversation, and the
  // "Allow drafts, then draft a reply" chip's own panel.
  const [allowedNow, setAllowedNow] = useState(false);
  const level: GmailLevel | null = allowedNow ? "write" : gmailLevel;
  const [request, setRequest] = useState<DraftsRequest | null>(null);
  const [chipPanel, setChipPanel] = useState(false);
  const live = useRef(true);
  const sentAt = useRef(0);
  const follow = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const read = useCallback(async (id: number): Promise<boolean> => {
    const detail = await api.getThread(id);
    if (live.current) setTurns(detail.turns ?? []);
    return detail.active_turn_id === null || detail.active_turn_id === undefined;
  }, []);

  const readReceipt = useCallback(async () => {
    const list = parseReceipts(await api.getTicketReceipts(agentId));
    if (live.current && list) setReceipt(freshReceipt(list, sentAt.current));
  }, [agentId]);

  // Show the conversation that already exists.
  useEffect(() => {
    if (threadId === null) return;
    void read(threadId).catch(() => {});
  }, [threadId, read]);

  // The agent's own request to allow drafts is a card in the full chat; here it is shown from the stored events of the conversation.
  useEffect(() => {
    if (threadId === null) return;
    const stop = new AbortController();
    void api.streamThread(threadId, null, (event) => { const found = draftsRequestOf(event); if (found && live.current) setRequest(found); }, stop.signal).catch(() => {});
    return () => stop.abort();
  }, [threadId]);

  // After a message: watch the agent's turn, refresh the list as it goes, then read the receipt of what it changed.
  const watch = useCallback(async (id: number) => {
    const mine = ++follow.current;
    setWorking(true);
    const started = Date.now();
    try {
      while (live.current && mine === follow.current && Date.now() - started < 10 * 60_000) {
        await new Promise((r) => window.setTimeout(r, 1500));
        let idle = false;
        try { idle = await read(id); } catch { /* try again on the next tick */ }
        onChanged();
        if (idle) break;
      }
      await readReceipt().catch(() => {});
      onChanged();
    } finally { if (live.current && mine === follow.current) setWorking(false); }
  }, [read, readReceipt, onChanged]);

  const send = async (message: string): Promise<boolean> => {
    const body = message.trim();
    if (!body || working) return false;
    setError(null); setUndoNote(null); setReceipt(null);
    sentAt.current = Date.now();
    setWorking(true);
    try {
      const chat = parseTicketChat(await api.ticketsChat(agentId, withContext(body, context ? { id: context.id, subject: context.subject } : null, context?.accountLabel ?? null)));
      if (!chat) { setError("The chat came back in a form this tab does not read."); setWorking(false); return false; }
      setText("");
      onThread(chat.thread_id);
      void watch(chat.thread_id);
      return true;
    } catch (err) {
      setWorking(false);
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Could not send the message.");
      return false;
    }
  };

  const undo = async () => {
    if (!receipt) return;
    try {
      const result = await api.undoTicketReceipt(agentId, receipt.id);
      if (live.current) { setUndoNote(undoResultText(result)); setReceipt(null); }
    } catch (err) {
      if (live.current) setUndoNote(err instanceof Error ? err.message : "Could not undo that.");
    }
    onChanged();
  };

  const lines = chatLines(turns, 2);
  const mayDraft = draftsAllowed(level);
  const examples = examplePrompts(context !== null, mayDraft);
  const showRequest = request !== null && !mayDraft && !working;
  return (
    <section aria-label="Ask the agent about tickets" className="sticky bottom-0 z-10 -mx-4 space-y-1.5 border-t border-line bg-surface px-4 pb-2 pt-2 text-xs">
      {lines.length > 0 && (
        <div className="max-h-32 space-y-1 overflow-y-auto rounded-field bg-inset p-2" aria-live="polite">
          {lines.map((line, i) => (
            <p key={i} className={`whitespace-pre-wrap break-words ${line.who === "you" ? "text-muted" : line.failed ? "text-danger" : "text-ink"}`}>
              <span className="font-medium">{line.who === "you" ? "You: " : "Agent: "}</span>{line.running && !line.text ? "working…" : line.text}
            </p>
          ))}
          {threadId !== null && <Link href={chatRouteHref(`thread=${threadId}`, null)} className="inline-block text-accent hover:underline">Open full chat</Link>}
        </div>
      )}
      {(receipt || undoNote) && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-muted">
          <span>{undoNote ?? (receipt ? receiptText(receipt) : "")}</span>
          {receipt && receipt.undoable && !undoNote && <button type="button" className="cursor-pointer font-medium text-accent hover:underline" onClick={() => void undo()}>Undo</button>}
        </p>
      )}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {showRequest && (
        <GmailDraftsCard key={request.requestId} requestId={request.requestId} agentId={request.agentId || agentId} agentName={request.agentName || agentName}
          reason={request.reason} onDone={(allowed) => { if (allowed) setAllowedNow(true); }} onContinue={send} />
      )}
      {chipPanel && !mayDraft && !showRequest && (
        <GmailDraftsCard requestId={`chip-${agentId}`} agentId={agentId} agentName={agentName} canContinue={false}
          onDone={(allowed) => { setChipPanel(false); if (allowed) { setAllowedNow(true); setText("Draft a reply"); } }} />
      )}
      {lines.length === 0 && text === "" && (
        <div className="flex flex-wrap gap-1" aria-label="Example requests">
          {examples.map((example) => (
            <button key={example} type="button" className="cursor-pointer rounded-full border border-line px-2 py-0.5 text-muted hover:bg-hover hover:text-ink" onClick={() => { if (example === ALLOW_DRAFTS_CHIP) setChipPanel(true); else setText(chipMessage(example)); }}>{example}</button>
          ))}
        </div>
      )}
      <form className="flex items-end gap-1.5" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <textarea
          aria-label={context ? `Ask the agent about ticket ${context.id}` : "Ask the agent about your tickets"}
          rows={1} maxLength={3800} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
          placeholder={context ? "Ask about this ticket…" : "Ask about your tickets…"}
          className="min-h-[2rem] max-h-24 min-w-0 flex-1 resize-none rounded-field border border-line bg-transparent px-2 py-1.5 text-sm"
        />
        <button type="submit" aria-label="Send" disabled={working || text.trim() === ""} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full bg-ink text-surface disabled:cursor-not-allowed disabled:opacity-40">
          <ArrowUp size={16} aria-hidden="true" />
        </button>
      </form>
      {working && <p className="text-muted" aria-live="polite">The agent is working…</p>}
    </section>
  );
}
