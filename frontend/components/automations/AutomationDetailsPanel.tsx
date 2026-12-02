"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { RightPanelShell } from "@/components/chat/RightPanelShell";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import {
  ApiError,
  api,
  type Agent,
  type CalendarCall,
  type Routine,
  type RoutineAppAction,
  type RoutineRun,
  type WebhookAttempt,
  type WebhookHmacSecret,
  type WebhookSecret,
} from "@/lib/api";
import { lastEventText, stateLabel, todayLines } from "@/lib/app-event";
import {
  automationNeedsAttention,
  automationTriggerKind,
  automationTriggerLabel,
  isUnseenRun,
} from "@/lib/automations";
import { copyToClipboard } from "@/lib/clipboard";
import {
  curlExample,
  formatWhen,
  hmacCurlExample,
  isActiveRun,
  nextRunText,
  runStateLabel,
  runStateTone,
  triggerLabel,
  webhookUrl,
} from "@/lib/routines";

const RUN_BADGE: Record<ReturnType<typeof runStateTone>, "success" | "warning" | "danger" | "accent" | "neutral"> = {
  ok: "success",
  warn: "warning",
  bad: "danger",
  busy: "accent",
  muted: "neutral",
};

export function AutomationDetailsPanel({
  routine,
  call,
  agents,
  onClose,
  onEditRoutine,
  onEditCall,
  onRefresh,
  onDeletedRoutine,
  onOpenThread,
  onOpenRoom,
}: {
  routine: Routine | null;
  call: CalendarCall | null;
  agents: readonly Agent[];
  onClose: () => void;
  onEditRoutine: (routine: Routine) => void;
  onEditCall: (call: CalendarCall) => void;
  onRefresh: () => Promise<void> | void;
  onDeletedRoutine: (routineId: number) => void;
  onOpenThread?: (threadId: number) => void;
  onOpenRoom?: (roomId: number) => void;
}) {
  if (!routine && !call) return null;
  const key = routine ? `routine:${routine.id}` : `call:${call?.id ?? "none"}`;
  return (
    <AutomationDetailsInner
      key={key}
      routine={routine}
      call={call}
      agents={agents}
      onClose={onClose}
      onEditRoutine={onEditRoutine}
      onEditCall={onEditCall}
      onRefresh={onRefresh}
      onDeletedRoutine={onDeletedRoutine}
      onOpenThread={onOpenThread}
      onOpenRoom={onOpenRoom}
    />
  );
}

function AutomationDetailsInner({
  routine,
  call,
  agents,
  onClose,
  onEditRoutine,
  onEditCall,
  onRefresh,
  onDeletedRoutine,
  onOpenThread,
  onOpenRoom,
}: {
  routine: Routine | null;
  call: CalendarCall | null;
  agents: readonly Agent[];
  onClose: () => void;
  onEditRoutine: (routine: Routine) => void;
  onEditCall: (call: CalendarCall) => void;
  onRefresh: () => Promise<void> | void;
  onDeletedRoutine: (routineId: number) => void;
  onOpenThread?: (threadId: number) => void;
  onOpenRoom?: (roomId: number) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [attempts, setAttempts] = useState<WebhookAttempt[]>([]);
  const [actionsByRun, setActionsByRun] = useState<Record<number, RoutineAppAction[]>>({});
  const [secretInfo, setSecretInfo] = useState<WebhookSecret | null>(null);
  const [hmacInfo, setHmacInfo] = useState<WebhookHmacSecret | null>(null);
  const [testEvent, setTestEvent] = useState("test");
  const [testPayload, setTestPayload] = useState('{\n  "event": "test",\n  "source": "console"\n}');
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [rerunEditRunId, setRerunEditRunId] = useState<number | null>(null);
  const [rerunPromptDraft, setRerunPromptDraft] = useState("");
  const [rerunPayloadDraft, setRerunPayloadDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const routineId = routine?.id ?? null;
  const webhookEnabled = Boolean(routine?.webhook_enabled);

  useEffect(() => {
    if (!routineId) return;
    let cancelled = false;
    api
      .listRoutineRuns(routineId, 25)
      .then((list) => {
        if (!cancelled) setRuns(list);
      })
      .catch(() => {
        if (!cancelled) setRuns([]);
      });
    if (webhookEnabled) {
      api
        .listWebhookAttempts(routineId, 20)
        .then((list) => {
          if (!cancelled) setAttempts(list);
        })
        .catch(() => {
          if (!cancelled) setAttempts([]);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [routineId, webhookEnabled, routine?.updated_at]);

  if (!routine && !call) return null;

  if (call && !routine) {
    const participants = agents.filter((a) => call.agent_ids.includes(a.id));
    return (
      <RightPanelShell
        inline
        ariaLabel="Scheduled call details"
        resizeLabel="Resize details drawer"
        onClose={onClose}
        header={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <PhoneCall size={16} aria-hidden="true" className="shrink-0 text-accent" />
              <h2 className="truncate text-sm font-semibold text-ink">{call.name}</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
            >
              <X size={15} />
            </button>
          </div>
        }
      >
        <div className="space-y-4 p-4 text-sm">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => onEditCall(call)}>
              Edit call
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.openCalendarCallRoom(call.id);
                  if (res.room_id && onOpenRoom) onOpenRoom(res.room_id);
                  else toast("Call room ready", "info");
                } catch (err) {
                  toast(err instanceof ApiError ? err.message : "Could not open room", "danger");
                } finally {
                  setBusy(false);
                }
              }}
              loading={busy}
            >
              Open room
            </Button>
          </div>

          <div className="space-y-2 rounded-field border border-line bg-inset/40 p-3 text-xs">
            {call.description && (
              <div className="whitespace-pre-wrap text-ink">{call.description}</div>
            )}
            <div>
              <span className="text-muted">Duration:</span> {call.duration_minutes} minutes
            </div>
            <div>
              <span className="text-muted">Next scheduled:</span>{" "}
              {call.next_run_at ? formatWhen(call.next_run_at, call.timezone) : "On demand / Paused"}
            </div>
            {call.last_run_at && (
              <div>
                <span className="text-muted">Last run:</span> {formatWhen(call.last_run_at, call.timezone)}
              </div>
            )}
            <div>
              <span className="text-muted">Status:</span> {call.paused ? "Paused" : "Active"}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">Participants</div>
            <div className="space-y-1.5">
              {participants.map((agent) => (
                <div key={agent.id} className="flex items-center gap-2 rounded-field border border-line bg-raised px-2.5 py-1.5 text-xs">
                  <Avatar agentId={agent.id} name={agent.name} size="sm" />
                  <span className="font-medium text-ink">{agent.name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </RightPanelShell>
    );
  }

  if (!routine) return null;

  const agent = agents.find((a) => a.id === routine.agent_id);
  const trigKind = automationTriggerKind(routine);
  const needsAttention = automationNeedsAttention(routine);
  const fullWebhookUrl = secretInfo
    ? webhookUrl(secretInfo.path)
    : routine.webhook_path
      ? webhookUrl(routine.webhook_path)
      : null;

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleLoadActions = async (runId: number) => {
    if (actionsByRun[runId]) return;
    try {
      const list = await api.listRoutineRunAppActions(routine.id, runId);
      setActionsByRun((prev) => ({ ...prev, [runId]: list }));
    } catch {
      setActionsByRun((prev) => ({ ...prev, [runId]: [] }));
    }
  };

  return (
    <>
      <RightPanelShell
        inline
        ariaLabel="Automation details"
        resizeLabel="Resize automation details drawer"
        onClose={onClose}
        header={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {agent && <Avatar agentId={agent.id} name={agent.name} size="sm" />}
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-ink">{routine.name}</h2>
                <div className="truncate text-[11px] text-muted">{agent?.name ?? `Agent #${routine.agent_id}`}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close automation details"
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
            >
              <X size={15} />
            </button>
          </div>
        }
      >
        <div className="space-y-4 p-4 text-xs">
          {error && <Banner tone="danger">{error}</Banner>}

          {needsAttention && (
            <Banner tone="warning">
              {routine.paused_reason ||
                routine.app_event_status?.reason ||
                routine.latest_run?.error ||
                "This automation had a failed or interrupted run."}
            </Banner>
          )}

          {(routine.skipped_runs ?? 0) > 0 && (
            <Banner tone="info">
              {routine.skipped_runs} scheduled {routine.skipped_runs === 1 ? "run was" : "runs were"} skipped due to overlap or quiet hours
              {routine.last_skipped_at ? ` (last: ${formatWhen(routine.last_skipped_at, routine.timezone)})` : ""}.
            </Banner>
          )}

          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="primary"
              icon={<Play size={13} aria-hidden="true" />}
              loading={busy}
              onClick={() =>
                runAction(async () => {
                  await api.runRoutineNow(routine.id);
                  const latest = await api.listRoutineRuns(routine.id, 25);
                  setRuns(latest);
                  toast("Run started");
                })
              }
            >
              Run now
            </Button>
            <Button
              size="sm"
              icon={routine.paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  if (routine.paused) await api.resumeRoutine(routine.id);
                  else await api.pauseRoutine(routine.id);
                  toast(routine.paused ? "Automation resumed" : "Automation paused");
                })
              }
            >
              {routine.paused ? "Resume" : "Pause"}
            </Button>
            <Button size="sm" icon={<Pencil size={13} aria-hidden="true" />} onClick={() => onEditRoutine(routine)}>
              Edit
            </Button>
            <Button
              size="sm"
              icon={<Copy size={13} aria-hidden="true" />}
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await api.duplicateRoutine(routine.id);
                  toast("Duplicated");
                })
              }
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              icon={<Download size={13} aria-hidden="true" />}
              onClick={async () => {
                try {
                  const doc = await api.exportRoutine(routine.id);
                  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${routine.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "automation"}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch {
                  toast("Could not export JSON", "danger");
                }
              }}
            >
              Export
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 size={13} aria-hidden="true" />}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </Button>
          </div>

          <div className="space-y-1.5 rounded-field border border-line bg-inset/40 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={routine.paused ? "neutral" : "success"}>
                {routine.paused ? "Paused" : "Active"}
              </Badge>
              <Badge tone="accent">{automationTriggerLabel(trigKind)}</Badge>
              {routine.overlap_policy && <Badge>{routine.overlap_policy}</Badge>}
              {routine.same_conversation && <Badge>Same thread</Badge>}
              {routine.run_on_startup && <Badge>Startup</Badge>}
              {(routine.failure_streak ?? 0) > 0 && (
                <Badge tone="danger">{routine.failure_streak}× failed</Badge>
              )}
              {(routine.webhook_delivery_count ?? 0) > 0 && (
                <Badge>{routine.webhook_delivery_count} deliveries</Badge>
              )}
            </div>
            <div className="text-ink">{routine.summary}</div>
            <div className="text-muted">{nextRunText(routine)}</div>
            {(routine.model_override || routine.effort_override) && (
              <div className="text-muted">
                Model override: {routine.model_override || "Agent default"}
                {routine.effort_override ? ` · Effort: ${routine.effort_override}` : ""}
              </div>
            )}
            {routine.computer && (
              <div className="text-muted">Environment: {routine.computer}</div>
            )}
            {(routine.results_thread_id || routine.group_id) && (
              <div className="text-muted">
                Destination:{" "}
                {routine.group_id ? `Room #${routine.group_id}` : `Thread #${routine.results_thread_id}`}
                {routine.delivery_mode === "post" ? " (direct post)" : ""}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="font-semibold text-muted">Instruction prompt</div>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-field border border-line bg-inset/30 p-2.5 font-sans text-xs text-ink">
              {routine.prompt}
            </pre>
          </div>

          {/* Webhook management & test fire console */}
          <div className="space-y-2 rounded-field border border-line bg-inset/30 p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink">Webhook endpoint</span>
              {routine.webhook_enabled ? (
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    icon={<RotateCcw size={12} aria-hidden="true" />}
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        const res = await api.enableRoutineWebhook(routine.id);
                        setSecretInfo(res);
                        toast("Webhook secret rotated");
                      })
                    }
                  >
                    Rotate secret
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await api.disableRoutineWebhook(routine.id);
                        setSecretInfo(null);
                        toast("Webhook disabled");
                      })
                    }
                  >
                    Disable
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const res = await api.enableRoutineWebhook(routine.id);
                      setSecretInfo(res);
                      toast("Webhook enabled");
                    })
                  }
                >
                  Enable webhook
                </Button>
              )}
            </div>

            {routine.webhook_enabled && (
              <div className="space-y-2">
                {fullWebhookUrl && (
                  <div className="flex items-center justify-between gap-2 rounded border border-line bg-raised px-2 py-1 font-mono text-[11px] text-ink">
                    <span className="truncate">{fullWebhookUrl}</span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(fullWebhookUrl).then(() => toast("Copied URL"))}
                      className="cursor-pointer text-accent hover:underline"
                    >
                      Copy
                    </button>
                  </div>
                )}

                {secretInfo && (
                  <div className="space-y-1.5 rounded border border-warning/40 bg-warning/10 p-2">
                    <div className="font-medium text-warning">One-time Bearer secret (copy now):</div>
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-ink">
                      <span className="truncate">{secretInfo.secret}</span>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(secretInfo.secret).then(() => toast("Copied secret"))}
                        className="cursor-pointer text-accent hover:underline"
                      >
                        Copy
                      </button>
                    </div>
                    {fullWebhookUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          copyToClipboard(curlExample(fullWebhookUrl, secretInfo.secret)).then(() =>
                            toast("Copied curl command")
                          )
                        }
                        className="cursor-pointer text-[11px] text-accent hover:underline"
                      >
                        Copy Bearer curl example
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 rounded border border-line/70 bg-raised/70 p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      <ShieldCheck size={12} className="text-accent" aria-hidden="true" />
                      GitHub HMAC signing (X-Hub-Signature-256)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            const res = await api.enableRoutineWebhookHmac(routine.id);
                            setHmacInfo(res);
                            toast(routine.webhook_hmac_enabled ? "HMAC secret rotated" : "HMAC signing enabled");
                          })
                        }
                      >
                        {routine.webhook_hmac_enabled ? "Rotate HMAC" : "Enable HMAC"}
                      </Button>
                      {routine.webhook_hmac_enabled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await api.disableRoutineWebhookHmac(routine.id);
                              setHmacInfo(null);
                              toast("HMAC signing disabled");
                            })
                          }
                        >
                          Disable HMAC
                        </Button>
                      )}
                    </div>
                  </div>
                  {hmacInfo && (
                    <div className="space-y-1 rounded border border-warning/40 bg-warning/10 p-2">
                      <div className="font-medium text-warning">One-time HMAC secret (copy now):</div>
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-ink">
                        <span className="truncate">{hmacInfo.hmac_secret}</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(hmacInfo.hmac_secret).then(() => toast("Copied HMAC secret"))}
                          className="cursor-pointer text-accent hover:underline"
                        >
                          Copy
                        </button>
                      </div>
                      {fullWebhookUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            copyToClipboard(hmacCurlExample(fullWebhookUrl, hmacInfo.hmac_secret)).then(() =>
                              toast("Copied HMAC curl command")
                            )
                          }
                          className="cursor-pointer text-[11px] text-accent hover:underline"
                        >
                          Copy GitHub HMAC curl example
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 border-t border-line/60 pt-2">
                  <div className="font-medium text-ink">Test fire webhook</div>
                  <input
                    type="text"
                    value={testEvent}
                    onChange={(e) => setTestEvent(e.target.value)}
                    placeholder="Event name (e.g. pull_request.opened)"
                    className="w-full rounded border border-line bg-raised px-2 py-1 text-xs text-ink"
                  />
                  <textarea
                    rows={3}
                    value={testPayload}
                    onChange={(e) => setTestPayload(e.target.value)}
                    className="w-full rounded border border-line bg-raised px-2 py-1 font-mono text-[11px] text-ink"
                  />
                  <Button
                    size="sm"
                    icon={<Send size={12} aria-hidden="true" />}
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        const res = await api.testRoutineWebhook(routine.id, {
                          payload: testPayload,
                          event_name: testEvent.trim() || "test",
                        });
                        toast(
                          res.accepted
                            ? `Webhook test accepted${res.run_id ? ` (Run #${res.run_id})` : ""}`
                            : "Webhook test rejected",
                          res.accepted ? "success" : "danger"
                        );
                        const [latestRuns, latestAttempts] = await Promise.all([
                          api.listRoutineRuns(routine.id, 25),
                          api.listWebhookAttempts(routine.id, 20),
                        ]);
                        setRuns(latestRuns);
                        setAttempts(latestAttempts);
                      })
                    }
                  >
                    Send test payload
                  </Button>
                </div>

                {attempts.length > 0 && (
                  <div className="space-y-1 border-t border-line/60 pt-2">
                    <div className="font-medium text-muted">Recent webhook deliveries</div>
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      {attempts.map((attempt) => (
                        <div key={attempt.id} className="rounded border border-line bg-raised px-2 py-1 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-ink">
                              {attempt.outcome} ({attempt.status_code})
                              {attempt.event_name ? ` · ${attempt.event_name}` : ""}
                            </span>
                            <span className="text-muted">{formatWhen(attempt.created_at, routine.timezone)}</span>
                          </div>
                          {attempt.delivery_id && (
                            <div className="font-mono text-[10px] text-muted">ID: {attempt.delivery_id}</div>
                          )}
                          {attempt.reason && <div className="text-muted">{attempt.reason}</div>}
                          {attempt.preview && (
                            <div className="line-clamp-1 font-mono text-[10px] text-muted">{attempt.preview}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {routine.app_event_status && (
            <div className="space-y-1 rounded-field border border-line bg-inset/30 p-3">
              <div className="font-semibold text-ink">
                App event: {stateLabel(routine.app_event_status.state)}
              </div>
              <div className="text-muted">{lastEventText(routine.app_event_status.last_event_at)}</div>
              {todayLines(routine.app_event_status.today).map((line) => (
                <div key={line} className="text-muted">
                  • {line}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-muted">Recent runs</span>
              {runs.some((r) => isUnseenRun(r)) && (
                <button
                  type="button"
                  onClick={() =>
                    runAction(async () => {
                      await api.markAllRoutineRunsSeen(routine.id);
                      const updated = await api.listRoutineRuns(routine.id, 25);
                      setRuns(updated);
                    })
                  }
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-accent hover:underline"
                >
                  <CheckCheck size={12} />
                  Mark all seen
                </button>
              )}
            </div>

            {runs.length === 0 ? (
              <p className="text-muted">No runs recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {runs.map((run) => {
                  const tone = runStateTone(run.state);
                  const active = isActiveRun(run);
                  const actions = actionsByRun[run.id];
                  const expanded = expandedRunId === run.id;
                  const editingRerun = rerunEditRunId === run.id;
                  return (
                    <div key={run.id} className="space-y-1.5 rounded-field border border-line bg-raised p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={RUN_BADGE[tone]}>{runStateLabel(run.state)}</Badge>
                          <span className="text-muted">{triggerLabel(run.trigger)}</span>
                          {run.outcome && <Badge>{run.outcome}</Badge>}
                          {isUnseenRun(run) && <span className="size-2 rounded-full bg-accent" title="Unseen" />}
                        </div>
                        <span className="text-[11px] text-muted">
                          {formatWhen(run.started_at || run.created_at, routine.timezone)}
                        </span>
                      </div>

                      {run.error && <div className="text-danger">{run.error}</div>}
                      {run.result && (
                        <div className={expanded ? "whitespace-pre-wrap text-ink" : "line-clamp-3 whitespace-pre-wrap text-ink"}>
                          {run.result}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setExpandedRunId(expanded ? null : run.id)}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-accent hover:underline"
                        >
                          {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                          {expanded ? "Hide inspector" : "Inspect"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await api.runRoutineNow(routine.id, {
                                ...(run.trigger_payload
                                  ? { payload: JSON.stringify(run.trigger_payload) }
                                  : {}),
                              });
                              const updated = await api.listRoutineRuns(routine.id, 25);
                              setRuns(updated);
                              toast("Rerun started");
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted hover:text-ink"
                        >
                          <RotateCcw size={10} />
                          Rerun
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (editingRerun) {
                              setRerunEditRunId(null);
                            } else {
                              setRerunEditRunId(run.id);
                              setRerunPromptDraft(run.prompt || routine.prompt);
                              setRerunPayloadDraft(
                                run.trigger_payload ? JSON.stringify(run.trigger_payload, null, 2) : ""
                              );
                            }
                          }}
                          className="cursor-pointer text-[11px] text-muted hover:text-ink"
                        >
                          Edit &amp; rerun
                        </button>
                        {run.thread_id && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isUnseenRun(run)) {
                                api.markRoutineRunSeen(run.id).catch(() => {});
                              }
                              if (onOpenThread) onOpenThread(run.thread_id!);
                              else router.push(`/chat?thread=${run.thread_id}`);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-accent hover:underline"
                          >
                            <ExternalLink size={11} />
                            Open thread
                          </button>
                        )}
                        {active && (
                          <button
                            type="button"
                            onClick={() =>
                              runAction(async () => {
                                await api.cancelRoutineRun(routine.id, run.id);
                                const updated = await api.listRoutineRuns(routine.id, 25);
                                setRuns(updated);
                                toast("Run cancelled");
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-danger hover:underline"
                          >
                            <Square size={10} />
                            Cancel run
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleLoadActions(run.id)}
                          className="cursor-pointer text-[11px] text-muted hover:text-ink"
                        >
                          {actions ? `${actions.length} app action(s)` : "App actions"}
                        </button>
                      </div>

                      {expanded && (
                        <div className="space-y-2 border-t border-line/60 pt-2 text-[11px]">
                          {run.prompt && (
                            <div className="space-y-0.5">
                              <div className="font-medium text-muted">Effective prompt</div>
                              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-inset/40 p-2 font-sans text-ink">
                                {run.prompt}
                              </pre>
                            </div>
                          )}
                          {run.trigger_payload && (
                            <div className="space-y-0.5">
                              <div className="font-medium text-muted">Trigger payload</div>
                              <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-inset/40 p-2 font-mono text-[10px] text-ink">
                                {JSON.stringify(run.trigger_payload, null, 2)}
                              </pre>
                            </div>
                          )}
                          {run.outcome_details && (
                            <div className="space-y-0.5">
                              <div className="font-medium text-muted">Outcome details</div>
                              <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-inset/40 p-2 font-mono text-[10px] text-ink">
                                {JSON.stringify(run.outcome_details, null, 2)}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}

                      {editingRerun && (
                        <div className="space-y-2 border-t border-line/60 pt-2 text-[11px]">
                          <label className="block space-y-1">
                            <span className="font-medium text-muted">Override prompt</span>
                            <textarea
                              rows={2}
                              value={rerunPromptDraft}
                              onChange={(e) => setRerunPromptDraft(e.target.value)}
                              className="w-full rounded border border-line bg-canvas p-1.5 text-xs text-ink"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="font-medium text-muted">Payload override (optional)</span>
                            <textarea
                              rows={2}
                              value={rerunPayloadDraft}
                              onChange={(e) => setRerunPayloadDraft(e.target.value)}
                              placeholder='{"key": "value"}'
                              className="w-full rounded border border-line bg-canvas p-1.5 font-mono text-[11px] text-ink"
                            />
                          </label>
                          <div className="flex justify-end gap-1.5">
                            <Button size="sm" variant="ghost" onClick={() => setRerunEditRunId(null)}>
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busy}
                              onClick={() =>
                                runAction(async () => {
                                  await api.runRoutineNow(routine.id, {
                                    override_prompt: rerunPromptDraft.trim() || undefined,
                                    payload: rerunPayloadDraft.trim() || undefined,
                                  });
                                  setRerunEditRunId(null);
                                  const updated = await api.listRoutineRuns(routine.id, 25);
                                  setRuns(updated);
                                  toast("Custom rerun started");
                                })
                              }
                            >
                              Run now
                            </Button>
                          </div>
                        </div>
                      )}

                      {actions && actions.length > 0 && (
                        <div className="space-y-1 border-t border-line/60 pt-1">
                          {actions.map((act) => (
                            <div key={act.id} className="flex items-center justify-between text-[11px] text-muted">
                              <span className="font-mono">{act.tool}</span>
                              <span>{act.status}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </RightPanelShell>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${routine.name}”?`}
        description="This deletes future schedules and removes the webhook endpoint. Past conversation threads remain untouched."
        confirmLabel="Delete automation"
        danger
        loading={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.deleteRoutine(routine.id);
            setConfirmDelete(false);
            toast("Automation deleted");
            onDeletedRoutine(routine.id);
            onClose();
          } catch (err) {
            toast(err instanceof ApiError ? err.message : "Could not delete automation", "danger");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
