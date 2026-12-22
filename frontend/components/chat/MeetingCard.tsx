"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Square, Video } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { api, type Meeting } from "@/lib/api";

const ACTIVE = new Set<Meeting["state"]>(["queued", "joining", "waiting", "live"]);
const STATE_LABEL: Record<Meeting["state"], string> = {
  queued: "Starting meeting assistant…",
  joining: "Joining Google Meet…",
  waiting: "Waiting for the host to admit the assistant",
  live: "Meeting is live and being transcribed",
  ended: "Meeting ended",
  failed: "Meeting assistant could not join",
  cancelled: "Meeting cancelled",
};

export function MeetingCard({ threadId, enabled }: { threadId: number | null; enabled: boolean }) {
  const [url, setUrl] = useState("");
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (threadId === null || !enabled) return;
    try {
      const result = await api.listMeetings(threadId);
      setMeetings(result.meetings);
    } catch {
      // Older servers can lack meeting routes while the chat remains usable.
    }
  }, [threadId, enabled]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!meetings.some((meeting) => ACTIVE.has(meeting.state))) return;
    const timer = window.setInterval(() => { void refresh(); }, 2500);
    return () => window.clearInterval(timer);
  }, [meetings, refresh]);

  const join = async () => {
    if (threadId === null || !url.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const meeting = await api.createMeeting(threadId, url.trim());
      setMeetings((current) => [meeting, ...current.filter((item) => item.id !== meeting.id)]);
      setUrl("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start meeting notes.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (meetingId: string) => {
    if (threadId === null) return;
    try {
      const meeting = await api.cancelMeeting(threadId, meetingId);
      setMeetings((current) => current.map((item) => item.id === meeting.id ? meeting : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the meeting assistant.");
    }
  };

  if (!enabled || threadId === null) return null;
  return (
    <section aria-label="Google Meet notes" className="mx-auto mb-2 w-full max-w-3xl px-3">
      <div className="rounded-field border border-line bg-raised px-3 py-2.5">
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <Video size={16} aria-hidden="true" /> Google Meet notes
        </div>
        <p className="mt-1 text-xs text-muted">
          The assistant posts a notice in the call before transcription starts. A configured transcription key is required.
        </p>
        <div className="mt-2 flex gap-2">
          <input
            aria-label="Google Meet link"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") void join(); }}
            placeholder="https://meet.google.com/abc-defg-hij"
            className="min-w-0 flex-1 rounded-field border border-line bg-canvas px-3 py-2 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <Button onClick={() => void join()} loading={busy} disabled={!url.trim()} icon={<Video size={15} />}>
            Join
          </Button>
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
        {meetings.length > 0 && (
          <div className="mt-3 space-y-2">
            {meetings.map((meeting) => (
              <article key={meeting.id} className="rounded-field border border-line bg-canvas px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{meeting.title}</p>
                    <p className="text-xs text-muted">{STATE_LABEL[meeting.state]}</p>
                  </div>
                  {ACTIVE.has(meeting.state) && (
                    <Button size="sm" variant="danger" onClick={() => void cancel(meeting.id)} icon={<Square size={13} />}>
                      Stop
                    </Button>
                  )}
                  {meeting.state === "queued" && <Loader2 size={15} className="animate-spin text-muted" aria-label="Starting" />}
                </div>
                {meeting.failure && <p className="mt-1 text-xs text-danger">{meeting.failure}</p>}
                {meeting.transcript_path && <p className="mt-1 break-all text-xs text-muted">Transcript: {meeting.transcript_path}</p>}
                {meeting.recap && (
                  <div className="mt-2 border-t border-line pt-2">
                    <p className="whitespace-pre-wrap text-sm text-ink">{meeting.recap.summary}</p>
                    {meeting.recap.actions.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
                        {meeting.recap.actions.map((action, index) => (
                          <li key={`${index}-${action.text}`}>{action.text}{action.owner ? ` — ${action.owner}` : ""}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
