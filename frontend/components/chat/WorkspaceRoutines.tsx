"use client";

import Link from "next/link";
import { CalendarClock, Check, ExternalLink, FileText, Loader2, Pause, Play, Plus, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  api,
  ApiError,
  type Agent,
  type Routine,
  type RoutineRun,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { Dialog } from "@/components/ui/Dialog";
import { formatWhen, isActiveRun, nextRunText, routineStatus, runStateTone } from "@/lib/routines";

const TONE_CLASSES: Record<ReturnType<typeof runStateTone>, string> = {
  ok: "bg-success/15 text-success border-success/30",
  warn: "bg-warning/15 text-warning border-warning/30",
  bad: "bg-danger/15 text-danger border-danger/30",
  busy: "bg-accent/15 text-accent border-accent/30",
  muted: "bg-surface text-muted border-line",
};

export function WorkspaceRoutines({
  agent,
}: {
  agent: Agent;
}) {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [historyRoutine, setHistoryRoutine] = useState<Routine | null>(null);
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);

  // New routine draft state
  const [draftName, setDraftName] = useState("");
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftSchedule, setDraftSchedule] = useState("0 9 * * 1-5"); // 9 AM Mon-Fri
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await api.listRoutines();
      setRoutines(all.filter((r) => r.agent_id === agent.id));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load routines.");
    } finally {
      setLoading(false);
    }
  }, [agent.id]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const all = await api.listRoutines();
        if (active) {
          setRoutines(all.filter((r) => r.agent_id === agent.id));
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Could not load routines.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    const timer = setInterval(() => void load(), 8_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [agent.id, load]);

  const togglePause = async (routine: Routine) => {
    try {
      if (routine.paused) {
        await api.resumeRoutine(routine.id);
      } else {
        await api.pauseRoutine(routine.id);
      }
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update routine.");
    }
  };

  const runNow = async (routineId: number) => {
    setRunningId(routineId);
    try {
      await api.runRoutineNow(routineId);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not trigger routine run.");
    } finally {
      setRunningId(null);
    }
  };

  const deleteRoutine = async (routineId: number) => {
    if (!confirm("Are you sure you want to delete this routine?")) return;
    try {
      await api.deleteRoutine(routineId);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete routine.");
    }
  };

  const openHistory = async (routine: Routine) => {
    setHistoryRoutine(routine);
    setRunsLoading(true);
    try {
      const items = await api.listRoutineRuns(routine.id, 20);
      setRuns(items);
    } catch {
      setRuns([]);
    } finally {
      setRunsLoading(false);
    }
  };

  const saveNewRoutine = async () => {
    if (!draftName.trim() || !draftPrompt.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api.createRoutine({
        name: draftName.trim(),
        agent_id: agent.id,
        prompt: draftPrompt.trim(),
        schedule_kind: "cron",
        schedule_spec: { expression: draftSchedule.trim() || "0 9 * * *" },
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        run_limit_minutes: 60,
        approval_mode: "ask",
        approval_timeout_minutes: 60,
        catch_up_minutes: 0,
        quiet_reporting: false,
        retry_limit: 0,
        retry_delay_minutes: 5,
        connected_app_grants: [],
        uninterrupted_access: false,
      });
      setCreating(false);
      setDraftName("");
      setDraftPrompt("");
      await load();
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not create routine.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header card matching reference */}
      <div className="rounded-card border border-line bg-raised p-4">
        <div className="flex items-center gap-2">
          <CalendarClock size={16} className="text-accent" />
          <h2 className="min-w-0 flex-1 text-sm font-semibold text-ink">Routines</h2>
          <span className="text-xs text-muted">{routines ? routines.length : 0}</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white shadow-xs hover:brightness-110"
          >
            <Plus size={14} />
            <span>Create routine</span>
          </button>
          <Link
            href="/automations"
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-hover"
          >
            <ExternalLink size={13} />
            <span>Automations</span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {/* Routine list */}
      {loading && !routines ? (
        <div className="flex flex-col items-center justify-center py-12 text-muted">
          <Loader2 size={18} className="animate-spin text-accent" />
          <span className="mt-2 text-xs">Loading routines…</span>
        </div>
      ) : routines && routines.length > 0 ? (
        <div className="space-y-2">
          {routines.map((routine) => {
            const status = routineStatus(routine);
            const tone = runStateTone(status);
            const isRunning = runningId === routine.id;

            return (
              <div
                key={routine.id}
                className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3 transition-colors hover:border-line-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-ink text-xs">{routine.name}</span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize",
                          TONE_CLASSES[tone],
                        )}
                      >
                        {routine.paused ? "Paused" : status}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted">{routine.prompt}</p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isRunning || routine.paused}
                      onClick={() => runNow(routine.id)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink disabled:opacity-40"
                      title="Run now"
                    >
                      {isRunning ? <Loader2 size={13} className="animate-spin text-accent" /> : <Play size={13} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePause(routine)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      title={routine.paused ? "Resume routine" : "Pause routine"}
                    >
                      {routine.paused ? <Play size={13} /> : <Pause size={13} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openHistory(routine)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      title="View execution logs"
                    >
                      <FileText size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteRoutine(routine.id)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-danger"
                      title="Delete routine"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line/60 pt-2 text-[10px] text-muted">
                  <span>Next: {nextRunText(routine)}</span>
                  {routine.last_run_at && <span>Last: {formatWhen(routine.last_run_at)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 rounded-card border border-line bg-raised/50 py-10 text-center text-muted">
          <CalendarClock size={24} className="opacity-40" />
          <p className="text-xs font-medium text-ink">No routines configured</p>
          <p className="max-w-xs text-[11px]">
            Create a recurring schedule or routine above to automate tasks for {agent.name}.
          </p>
        </div>
      )}

      {/* Create routine dialog */}
      <Dialog open={creating} onOpenChange={(open) => setCreating(open)} title={`New Routine · ${agent.name}`}>
        <div className="space-y-3 p-4 text-xs">
          {saveError && (
            <div className="rounded border border-danger/30 bg-danger/10 p-2 text-danger">
              {saveError}
            </div>
          )}
          <div>
            <label className="block font-medium text-ink mb-1">Routine name</label>
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="e.g. Daily morning summary"
              className="w-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-ink mb-1">Agent instructions / prompt</label>
            <textarea
              value={draftPrompt}
              onChange={(e) => setDraftPrompt(e.target.value)}
              rows={3}
              placeholder="What should the agent do on each scheduled run?"
              className="w-full rounded-md border border-line bg-surface p-2 text-xs text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-ink mb-1">Cron schedule expression</label>
            <input
              type="text"
              value={draftSchedule}
              onChange={(e) => setDraftSchedule(e.target.value)}
              placeholder="0 9 * * 1-5 (At 09:00 AM, Monday through Friday)"
              className="w-full rounded-md border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-muted">Standard 5-part cron: minute, hour, day of month, month, day of week.</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-md border border-line px-3 py-1.5 text-xs font-medium hover:bg-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !draftName.trim() || !draftPrompt.trim()}
              onClick={saveNewRoutine}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-50"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              <span>Save Routine</span>
            </button>
          </div>
        </div>
      </Dialog>

      {/* Routine history / runs dialog */}
      <Dialog
        open={historyRoutine !== null}
        onOpenChange={(open) => { if (!open) setHistoryRoutine(null); }}
        title={`Execution Logs · ${historyRoutine?.name}`}
      >
        <div className="max-h-[70vh] overflow-y-auto p-4 text-xs">
          {runsLoading ? (
            <div className="flex items-center justify-center py-8 text-muted">
              <Loader2 size={16} className="animate-spin text-accent" />
              <span className="ml-2">Loading execution history…</span>
            </div>
          ) : runs && runs.length > 0 ? (
            <div className="space-y-2">
              {runs.map((run) => (
                <div key={run.id} className="rounded-card border border-line bg-raised/50 p-2.5 font-mono text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">Run #{run.id}</span>
                    <span className="text-muted">{formatWhen(run.started_at)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-muted">
                    <span>State: {run.state}</span>
                    <div className="flex items-center gap-2 font-sans">
                      {run.thread_id && (
                        <Link href={`/chat?thread=${run.thread_id}`} className="text-accent hover:underline">
                          Open thread
                        </Link>
                      )}
                      {historyRoutine && isActiveRun(run) && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.cancelRoutineRun(historyRoutine.id, run.id).catch(() => {});
                            await openHistory(historyRoutine);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 text-danger hover:underline"
                        >
                          <Square size={10} /> Stop
                        </button>
                      )}
                    </div>
                  </div>
                  {run.error && <p className="mt-1 text-danger break-words">{run.error}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-muted">No past execution logs for this routine.</p>
          )}
        </div>
      </Dialog>
    </div>
  );
}
