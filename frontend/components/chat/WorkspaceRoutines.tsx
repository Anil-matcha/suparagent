"use client";

import Link from "next/link";
import { CalendarClock, ExternalLink, FileText, Loader2, Pause, Pencil, Play, Plus, RotateCcw, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  api,
  ApiError,
  subscribeRoutineEvents,
  type Agent,
  type Routine,
  type RoutineRun,
  type Thread,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type { ComposioAccount } from "@/lib/connected-apps";
import { NewAutomationDialog } from "@/components/automations/NewAutomationDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog } from "@/components/ui/Dialog";
import { formatWhen, isActiveRun, nextRunText, routineStatus, runStateTone, triggerLabel } from "@/lib/routines";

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
  const [threads, setThreads] = useState<Thread[]>([]);
  const [accounts, setAccounts] = useState<ComposioAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Routine | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [historyRoutine, setHistoryRoutine] = useState<Routine | null>(null);
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const all = await api.listRoutines({ agent_id: agent.id });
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
        const [all, threadList, acctList] = await Promise.all([
          api.listRoutines({ agent_id: agent.id }),
          api.listThreads(false).catch(() => [] as Thread[]),
          api.listComposioAccounts().catch(() => null),
        ]);
        if (active) {
          setRoutines(all.filter((r) => r.agent_id === agent.id));
          setThreads(threadList);
          setAccounts(acctList);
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
    const unsubscribe = subscribeRoutineEvents((ev) => {
      if (ev.event === "hello") return;
      if (active) void load();
    });
    const timer = setInterval(() => void load(), 30_000);
    return () => {
      active = false;
      unsubscribe();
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

  const confirmDeleteRoutine = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteRoutine(pendingDelete.id);
      setPendingDelete(null);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete routine.");
    } finally {
      setDeleting(false);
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
            onClick={() => {
              setEditingRoutine(null);
              setCreating(true);
            }}
            className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-accent-fg shadow-xs hover:brightness-110"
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-ink text-xs">{routine.name}</span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize",
                          TONE_CLASSES[tone],
                        )}
                      >
                        {routine.paused ? "Paused" : status}
                      </span>
                      {(routine.failure_streak ?? 0) > 0 && (
                        <span className="rounded-full border border-danger/30 bg-danger/15 px-1.5 py-0.5 text-[10px] font-medium text-danger">
                          {routine.failure_streak}× failed
                        </span>
                      )}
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
                      onClick={() => {
                        setEditingRoutine(routine);
                        setCreating(true);
                      }}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
                      title="Edit routine"
                    >
                      <Pencil size={13} />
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
                      onClick={() => setPendingDelete(routine)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-hover hover:text-danger"
                      title="Delete routine"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line/60 pt-2 text-[10px] text-muted">
                  <span>Next: {nextRunText(routine)}</span>
                  {routine.last_run_at && <span>Last: {formatWhen(routine.last_run_at, routine.timezone)}</span>}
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
            Create a recurring schedule, webhook, app trigger, or limit-reset job for {agent.name}.
          </p>
        </div>
      )}

      {/* Full Automation Create / Edit Dialog */}
      <NewAutomationDialog
        open={creating}
        onOpenChange={(open) => {
          setCreating(open);
          if (!open) setEditingRoutine(null);
        }}
        agents={[agent]}
        threads={threads}
        accounts={accounts}
        editing={editingRoutine}
        preset={editingRoutine ? null : { agentId: agent.id }}
        onSaved={() => {
          void load();
        }}
      />

      {/* Confirm Delete */}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete “${pendingDelete.name}”?` : "Delete routine?"}
        description="This deletes future schedules and webhooks. Past threads remain untouched."
        confirmLabel="Delete"
        danger
        loading={deleting}
        onConfirm={confirmDeleteRoutine}
      />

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
                <div key={run.id} className="space-y-1.5 rounded-card border border-line bg-raised/50 p-2.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      Run #{run.id} · {triggerLabel(run.trigger)}
                    </span>
                    <span className="text-muted">{formatWhen(run.started_at || run.created_at)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span>
                      State: {run.state}
                      {run.outcome ? ` · Outcome: ${run.outcome}` : ""}
                    </span>
                    <div className="flex items-center gap-2">
                      {run.thread_id && (
                        <Link href={`/chat?thread=${run.thread_id}`} className="text-accent hover:underline">
                          Open thread
                        </Link>
                      )}
                      {historyRoutine && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.runRoutineNow(historyRoutine.id, {
                              ...(run.trigger_payload ? { payload: JSON.stringify(run.trigger_payload) } : {}),
                            }).catch(() => {});
                            await openHistory(historyRoutine);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 text-accent hover:underline"
                        >
                          <RotateCcw size={10} /> Rerun
                        </button>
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
                  {run.prompt && (
                    <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-inset/40 p-1.5 font-sans text-[10px] text-muted">
                      {run.prompt}
                    </pre>
                  )}
                  {run.result && (
                    <div className="whitespace-pre-wrap text-ink">{run.result}</div>
                  )}
                  {run.error && <p className="break-words text-danger">{run.error}</p>}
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
