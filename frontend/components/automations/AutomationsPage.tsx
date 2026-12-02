"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  Calendar as CalendarIcon,
  List,
  PauseCircle,
  PhoneCall,
  PlayCircle,
  Plus,
  Upload,
} from "lucide-react";
import { AutomationDetailsPanel } from "@/components/automations/AutomationDetailsPanel";
import { AutomationList } from "@/components/automations/AutomationList";
import { AutomationsCalendar } from "@/components/automations/AutomationsCalendar";
import { CalendarCallEditor } from "@/components/automations/CalendarCallEditor";
import { GlobalActivityView } from "@/components/automations/GlobalActivityView";
import {
  NewAutomationDialog,
  type AutomationPreset,
} from "@/components/automations/NewAutomationDialog";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog } from "@/components/ui/Dialog";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { activeAgents } from "@/lib/agents";
import {
  ApiError,
  api,
  subscribeRoutineEvents,
  type Agent,
  type CalendarCall,
  type LimitResetEngine,
  type Routine,
  type RoutineCalendarEvent,
  type Thread,
} from "@/lib/api";
import {
  attentionCountForRoutines,
  normalizeImportPayload,
  pauseAllTargets,
  type AutomationTab,
} from "@/lib/automations";
import type { ComposioAccount } from "@/lib/connected-apps";
import { cn } from "@/lib/cn";
import { formatWhen } from "@/lib/routines";

const PAUSED_BATCH_STORAGE_KEY = "suparagent.automations.last_paused_batch";

function readPausedBatch(): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(PAUSED_BATCH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is number => typeof id === "number") : [];
  } catch {
    return [];
  }
}

function writePausedBatch(ids: number[]): void {
  if (typeof window === "undefined") return;
  try {
    if (ids.length === 0) window.sessionStorage.removeItem(PAUSED_BATCH_STORAGE_KEY);
    else window.sessionStorage.setItem(PAUSED_BATCH_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors.
  }
}

export function AutomationsPage({
  agents,
  threads,
  accounts,
  embedded = false,
  initialTab = "list",
  initialRoutineId = null,
  onClose,
  onOpenThread,
  onOpenRoom,
  onOpenChatWithAgent,
}: {
  agents: readonly Agent[];
  threads: readonly Thread[];
  accounts: ComposioAccount[] | null;
  embedded?: boolean;
  initialTab?: AutomationTab;
  initialRoutineId?: number | null;
  onClose?: () => void;
  onOpenThread?: (threadId: number) => void;
  onOpenRoom?: (roomId: number) => void;
  onOpenChatWithAgent?: (agentId: number, draftPrompt: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<AutomationTab>(initialTab);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [calls, setCalls] = useState<CalendarCall[]>([]);
  const [limitResets, setLimitResets] = useState<LimitResetEngine[]>([]);
  const [selectedRoutineId, setSelectedRoutineId] = useState<number | null>(initialRoutineId);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const [selectedCalendarEventId, setSelectedCalendarEventId] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<Routine | null>(null);
  const [preset, setPreset] = useState<AutomationPreset | null>(null);

  const [callOpen, setCallOpen] = useState(false);
  const [editingCall, setEditingCall] = useState<CalendarCall | null>(null);
  const [callPresetIso, setCallPresetIso] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<Routine | null>(null);
  const [importDocs, setImportDocs] = useState<Record<string, unknown>[] | null>(null);
  const [importAgentId, setImportAgentId] = useState<number | null>(null);
  const [pausedBatchIds, setPausedBatchIds] = useState<number[]>(() => readPausedBatch());
  const [busyBulk, setBusyBulk] = useState(false);

  const refreshData = useCallback(async () => {
    const [routineList, callList, resetList] = await Promise.all([
      api.listRoutines().catch(() => [] as Routine[]),
      api.listCalendarCalls().catch(() => [] as CalendarCall[]),
      api.getRoutineLimitResets().catch(() => [] as LimitResetEngine[]),
    ]);
    setRoutines(routineList);
    setCalls(callList);
    setLimitResets(resetList);
    setRefreshVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.listRoutines().catch(() => [] as Routine[]),
      api.listCalendarCalls().catch(() => [] as CalendarCall[]),
      api.getRoutineLimitResets().catch(() => [] as LimitResetEngine[]),
    ]).then(([routineList, callList, resetList]) => {
      if (!cancelled) {
        setRoutines(routineList);
        setCalls(callList);
        setLimitResets(resetList);
      }
    });

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!cancelled) void refreshData();
      }, 180);
    };
    const unsubscribe = subscribeRoutineEvents((ev) => {
      if (ev.event === "hello") return;
      scheduleRefresh();
    });
    const fallbackTimer = setInterval(() => {
      if (!cancelled) void refreshData();
    }, 30_000);

    return () => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
      clearInterval(fallbackTimer);
    };
  }, [refreshData]);

  const selectedRoutine = useMemo(
    () => routines.find((r) => r.id === selectedRoutineId) ?? null,
    [routines, selectedRoutineId]
  );
  const selectedCall = useMemo(
    () => calls.find((c) => c.id === selectedCallId) ?? null,
    [calls, selectedCallId]
  );

  const attentionCount = useMemo(() => attentionCountForRoutines(routines), [routines]);
  const limitPausedCount = useMemo(
    () => routines.filter((r) => Boolean(r.paused_reason)).length,
    [routines]
  );
  const pauseTargets = useMemo(() => pauseAllTargets(routines), [routines]);
  const resumableBatch = useMemo(
    () => pausedBatchIds.filter((id) => routines.some((r) => r.id === id && r.paused)),
    [pausedBatchIds, routines]
  );

  const handlePauseAll = async () => {
    if (pauseTargets.length === 0) return;
    setBusyBulk(true);
    try {
      const res = await api.bulkPauseRoutines(pauseTargets, true);
      const updatedIds = res.updated.map((r) => r.id);
      writePausedBatch(updatedIds);
      setPausedBatchIds(updatedIds);
      toast(`Paused ${updatedIds.length} automation(s)`);
      await refreshData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not pause automations.", "danger");
    } finally {
      setBusyBulk(false);
    }
  };

  const handleBulkSelectionPause = async (ids: number[], paused: boolean) => {
    if (ids.length === 0) return;
    try {
      const res = await api.bulkPauseRoutines(ids, paused);
      toast(`${paused ? "Paused" : "Resumed"} ${res.updated.length} automation(s)`);
      await refreshData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update selected automations.", "danger");
    }
  };

  const handleResumeBatch = async () => {
    const targets = resumableBatch.length > 0
      ? resumableBatch
      : routines.filter((r) => r.paused).map((r) => r.id);
    if (targets.length === 0) return;
    setBusyBulk(true);
    try {
      const res = await api.bulkPauseRoutines(targets, false);
      writePausedBatch([]);
      setPausedBatchIds([]);
      toast(`Resumed ${res.updated.length} automation(s)`);
      await refreshData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not resume automations.", "danger");
    } finally {
      setBusyBulk(false);
    }
  };

  const executeImport = async (targetAgentId: number, documents: Record<string, unknown>[]) => {
    try {
      const created = await api.importRoutines(targetAgentId, documents);
      toast(`Imported ${created.length} automation(s)`);
      setImportDocs(null);
      await refreshData();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not import automations.", "danger");
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const documents = normalizeImportPayload(parsed);
      if (documents.length === 0) {
        toast("JSON file contained no automation documents.", "danger");
        return;
      }
      const choices = activeAgents(agents);
      const fallbackPool = choices.length > 0 ? choices : agents;
      if (fallbackPool.length === 0) {
        toast("Create an agent first before importing automations.", "danger");
        return;
      }
      if (fallbackPool.length === 1) {
        await executeImport(fallbackPool[0].id, documents);
      } else {
        setImportAgentId(fallbackPool[0].id);
        setImportDocs(documents);
      }
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Invalid automation JSON file.", "danger");
    }
  };

  const handleSelectCalendarEvent = (ev: RoutineCalendarEvent) => {
    setSelectedCalendarEventId(ev.id);
    if (ev.kind === "call" && ev.call_id) {
      setSelectedRoutineId(null);
      setSelectedCallId(ev.call_id);
      return;
    }
    if (ev.routine_id) {
      setSelectedCallId(null);
      setSelectedRoutineId(ev.routine_id);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-canvas text-ink">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-raised px-4 py-3">
        <div className="flex items-center gap-3">
          {onClose ? (
            <Button size="sm" variant="ghost" icon={<ArrowLeft size={15} />} onClick={onClose}>
              Back
            </Button>
          ) : embedded ? null : (
            <Button
              size="sm"
              variant="ghost"
              icon={<ArrowLeft size={15} />}
              onClick={() => {
                router.push("/chat");
              }}
            >
              Chat
            </Button>
          )}
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold text-ink">Automations</h1>
              {attentionCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger/15 px-1.5 text-[11px] font-semibold text-danger">
                  {attentionCount}
                </span>
              )}
            </div>
          </div>

          <div className="inline-flex rounded-field border border-line bg-inset p-0.5">
            {(
              [
                ["list", "List", List],
                ["calendar", "Calendar", CalendarIcon],
                ["activity", "Activity", Activity],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-field px-3 py-1 text-xs font-medium",
                  tab === id ? "bg-raised text-ink shadow-xs" : "text-muted hover:text-ink"
                )}
              >
                <Icon size={13} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {resumableBatch.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<PlayCircle size={14} />}
              loading={busyBulk}
              onClick={handleResumeBatch}
            >
              Resume paused ({resumableBatch.length})
            </Button>
          ) : pauseTargets.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<PauseCircle size={14} />}
              loading={busyBulk}
              onClick={handlePauseAll}
            >
              Pause all
            </Button>
          ) : routines.some((r) => r.paused) ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<PlayCircle size={14} />}
              loading={busyBulk}
              onClick={handleResumeBatch}
            >
              Resume all paused
            </Button>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <Button
            size="sm"
            variant="secondary"
            icon={<Upload size={13} aria-hidden="true" />}
            onClick={() => fileInputRef.current?.click()}
          >
            Import
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<PhoneCall size={13} aria-hidden="true" />}
            onClick={() => {
              setEditingCall(null);
              setCallPresetIso(null);
              setCallOpen(true);
            }}
          >
            New call
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={14} aria-hidden="true" />}
            onClick={() => {
              setEditingRoutine(null);
              setPreset(null);
              setCreateOpen(true);
            }}
          >
            New automation
          </Button>
        </div>
      </header>

      {limitPausedCount > 0 && (
        <div className="border-b border-line px-4 py-2">
          <Banner tone="warning">
            {limitPausedCount} automation{limitPausedCount === 1 ? " is" : "s are"} currently paused due to safety, error, or limit conditions. Open details to inspect and resume.
          </Banner>
        </div>
      )}

      {limitResets
        .filter((lr) => lr.due_before_reset > 0 && Boolean(lr.resets_at))
        .map((lr) => {
          const resetMs = lr.resets_at ? Date.parse(lr.resets_at) : Number.NaN;
          const matchingRoutine = routines.find((r) => {
            if (r.paused || !r.next_run_at) return false;
            const ag = agents.find((a) => a.id === r.agent_id);
            if (!ag?.provider?.startsWith(lr.engine)) return false;
            return Number.isFinite(resetMs) && Date.parse(r.next_run_at) <= resetMs;
          });
          return (
            <div key={lr.engine} className="border-b border-line px-4 py-2">
              <Banner tone="warning">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {lr.name} quota resets {formatWhen(lr.resets_at)} — {lr.due_before_reset} automation
                    {lr.due_before_reset === 1 ? "" : "s"} due before reset
                    {lr.tone === "out" ? " (currently exhausted)" : ""}.
                  </span>
                  {matchingRoutine && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        try {
                          await api.moveRoutineAfterReset({
                            routine_id: matchingRoutine.id,
                            engine: lr.engine,
                            reset_at: lr.resets_at,
                          });
                          toast(`Moved “${matchingRoutine.name}” to after reset`);
                          await refreshData();
                        } catch (err) {
                          toast(err instanceof ApiError ? err.message : "Could not reschedule routine.", "danger");
                        }
                      }}
                    >
                      Move “{matchingRoutine.name}” after reset
                    </Button>
                  )}
                </div>
              </Banner>
            </div>
          );
        })}

      {/* Workspace + Resizable Details Drawer Row */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {tab === "list" && (
            <AutomationList
              routines={routines}
              calls={calls}
              agents={agents}
              selectedRoutineId={selectedRoutineId}
              selectedCallId={selectedCallId}
              onSelectRoutine={(r) => {
                setSelectedCallId(null);
                setSelectedRoutineId(r.id);
              }}
              onSelectCall={(c) => {
                setSelectedRoutineId(null);
                setSelectedCallId(c.id);
              }}
              onCreateNew={() => {
                setEditingRoutine(null);
                setPreset(null);
                setCreateOpen(true);
              }}
              onEditRoutine={(r) => {
                setEditingRoutine(r);
                setPreset(null);
                setCreateOpen(true);
              }}
              onRunNow={async (r) => {
                try {
                  await api.runRoutineNow(r.id);
                  toast(`Started “${r.name}”`);
                  await refreshData();
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not run automation.", "danger");
                }
              }}
              onTogglePause={async (r) => {
                try {
                  if (r.paused) await api.resumeRoutine(r.id);
                  else await api.pauseRoutine(r.id);
                  toast(r.paused ? "Automation resumed" : "Automation paused");
                  await refreshData();
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not update automation.", "danger");
                }
              }}
              onBulkPause={handleBulkSelectionPause}
              onDuplicate={async (r) => {
                try {
                  const dup = await api.duplicateRoutine(r.id);
                  toast(`Duplicated as “${dup.name}”`);
                  await refreshData();
                  setSelectedRoutineId(dup.id);
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not duplicate automation.", "danger");
                }
              }}
              onExport={async (r) => {
                try {
                  const doc = await api.exportRoutine(r.id);
                  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${r.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "automation"}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch {
                  toast("Could not export JSON", "danger");
                }
              }}
              onDelete={(r) => setPendingDelete(r)}
            />
          )}

          {tab === "calendar" && (
            <AutomationsCalendar
              agents={agents}
              limitResets={limitResets}
              refreshVersion={refreshVersion}
              selectedEventId={selectedCalendarEventId}
              onSelectEvent={handleSelectCalendarEvent}
              onRefreshParent={refreshData}
              onRunNow={async (routineId) => {
                try {
                  await api.runRoutineNow(routineId);
                  toast("Run started");
                  await refreshData();
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not run automation.", "danger");
                }
              }}
              onTogglePause={async (routineId, currentlyPaused) => {
                try {
                  if (currentlyPaused) await api.resumeRoutine(routineId);
                  else await api.pauseRoutine(routineId);
                  toast(currentlyPaused ? "Automation resumed" : "Automation paused");
                  await refreshData();
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not update automation.", "danger");
                }
              }}
              onOpenThread={onOpenThread}
              onOpenNewAutomation={(nextPreset) => {
                setEditingRoutine(null);
                setPreset(nextPreset);
                setCreateOpen(true);
              }}
              onOpenNewCall={(atIso) => {
                setEditingCall(null);
                setCallPresetIso(atIso ?? null);
                setCallOpen(true);
              }}
            />
          )}

          {tab === "activity" && (
            <GlobalActivityView
              routines={routines}
              agents={agents}
              refreshVersion={refreshVersion}
              onSelectRoutineId={(id) => {
                setSelectedCallId(null);
                setSelectedRoutineId(id);
              }}
              onOpenThread={onOpenThread}
              onRunsChanged={refreshData}
            />
          )}
        </main>

        {(selectedRoutine || selectedCall) && (
          <AutomationDetailsPanel
            routine={selectedRoutine}
            call={selectedCall}
            agents={agents}
            onClose={() => {
              setSelectedRoutineId(null);
              setSelectedCallId(null);
              setSelectedCalendarEventId(null);
            }}
            onEditRoutine={(r) => {
              setEditingRoutine(r);
              setPreset(null);
              setCreateOpen(true);
            }}
            onEditCall={(c) => {
              setEditingCall(c);
              setCallPresetIso(null);
              setCallOpen(true);
            }}
            onRefresh={refreshData}
            onDeletedRoutine={(id) => {
              if (selectedRoutineId === id) setSelectedRoutineId(null);
              refreshData();
            }}
            onOpenThread={onOpenThread}
            onOpenRoom={onOpenRoom}
          />
        )}
      </div>

      <NewAutomationDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        agents={agents}
        threads={threads}
        accounts={accounts}
        editing={editingRoutine}
        preset={preset}
        onSaved={(saved) => {
          refreshData();
          setSelectedCallId(null);
          setSelectedRoutineId(saved.id);
        }}
        onOpenCallModal={() => {
          setEditingCall(null);
          setCallPresetIso(preset?.atIso ?? null);
          setCallOpen(true);
        }}
        onOpenChatWithAgent={onOpenChatWithAgent}
      />

      {callOpen && (
        <CalendarCallEditor
          key={`${editingCall?.id ?? "new"}:${callPresetIso ?? ""}`}
          open={callOpen}
          onOpenChange={setCallOpen}
          agents={agents}
          editing={editingCall}
          presetAtIso={callPresetIso}
          onSaved={(saved) => {
            refreshData();
            setSelectedRoutineId(null);
            setSelectedCallId(saved.id);
          }}
          onDeleted={(callId) => {
            if (selectedCallId === callId) setSelectedCallId(null);
            refreshData();
          }}
          onOpenRoom={onOpenRoom}
        />
      )}

      <Dialog
        open={Boolean(importDocs)}
        onOpenChange={(open) => {
          if (!open) setImportDocs(null);
        }}
        title="Import automations"
        description={`Choose which agent should own the ${importDocs?.length ?? 0} imported automation(s). Imported automations start paused for review.`}
        size="sm"
      >
        {importDocs && (
          <div className="space-y-4">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-ink">Target agent</span>
              <Select
                value={importAgentId ? String(importAgentId) : ""}
                onChange={(e) => setImportAgentId(Number(e.target.value))}
                aria-label="Target agent for import"
              >
                {(activeAgents(agents).length > 0 ? activeAgents(agents) : agents).map((ag) => (
                  <option key={ag.id} value={String(ag.id)}>
                    {ag.name}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setImportDocs(null)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (importAgentId && importDocs) void executeImport(importAgentId, importDocs);
                }}
              >
                Import ({importDocs.length})
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete “${pendingDelete.name}”?` : "Delete automation?"}
        description="This removes future schedules and webhooks. Past threads remain untouched."
        confirmLabel="Delete"
        danger
        onConfirm={async () => {
          if (!pendingDelete) return;
          const targetId = pendingDelete.id;
          try {
            await api.deleteRoutine(targetId);
            setPendingDelete(null);
            if (selectedRoutineId === targetId) setSelectedRoutineId(null);
            toast("Automation deleted");
            await refreshData();
          } catch (err) {
            toast(err instanceof ApiError ? err.message : "Could not delete automation.", "danger");
          }
        }}
      />
    </div>
  );
}
