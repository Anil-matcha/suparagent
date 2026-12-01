"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, ExternalLink, RefreshCw, Square } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api, type Agent, type Routine, type RoutineRun } from "@/lib/api";
import { isUnseenRun } from "@/lib/automations";
import {
  formatWhen,
  isActiveRun,
  runStateLabel,
  runStateTone,
  triggerLabel,
} from "@/lib/routines";

const PAGE_SIZE = 40;
const RUN_BADGE: Record<ReturnType<typeof runStateTone>, "success" | "warning" | "danger" | "accent" | "neutral"> = {
  ok: "success",
  warn: "warning",
  bad: "danger",
  busy: "accent",
  muted: "neutral",
};

export function GlobalActivityView({
  routines,
  agents,
  refreshVersion,
  onSelectRoutineId,
  onOpenThread,
  onRunsChanged,
}: {
  routines: readonly Routine[];
  agents: readonly Agent[];
  refreshVersion: number;
  onSelectRoutineId: (routineId: number) => void;
  onOpenThread?: (threadId: number) => void;
  onRunsChanged: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [routineFilter, setRoutineFilter] = useState<string>("all");
  const [agentFilter, setAgentFilter] = useState<string>("all");
  const [stateFilter, setStateFilter] = useState<string>("all");
  const [triggerFilter, setTriggerFilter] = useState<string>("all");
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);

  const loadRuns = useCallback(
    async (offset = 0, append = false) => {
      setLoading(true);
      try {
        const res = await api.listAllRoutineRuns({
          ...(routineFilter !== "all" ? { routine_id: Number(routineFilter) } : {}),
          ...(agentFilter !== "all" ? { agent_id: Number(agentFilter) } : {}),
          ...(stateFilter !== "all" ? { state: stateFilter } : {}),
          ...(triggerFilter !== "all" ? { trigger: triggerFilter } : {}),
          limit: PAGE_SIZE,
          offset,
        });
        setRuns((prev) => (append ? [...prev, ...res] : res));
        setHasMore(res.length === PAGE_SIZE);
      } catch {
        if (!append) setRuns([]);
        setHasMore(false);
      } finally {
        setLoading(false);
      }
    },
    [routineFilter, agentFilter, stateFilter, triggerFilter]
  );

  useEffect(() => {
    let cancelled = false;
    api
      .listAllRoutineRuns({
        ...(routineFilter !== "all" ? { routine_id: Number(routineFilter) } : {}),
        ...(agentFilter !== "all" ? { agent_id: Number(agentFilter) } : {}),
        ...(stateFilter !== "all" ? { state: stateFilter } : {}),
        ...(triggerFilter !== "all" ? { trigger: triggerFilter } : {}),
        limit: PAGE_SIZE,
        offset: 0,
      })
      .then((res) => {
        if (!cancelled) {
          setRuns(res);
          setHasMore(res.length === PAGE_SIZE);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRuns([]);
          setHasMore(false);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [routineFilter, agentFilter, stateFilter, triggerFilter, refreshVersion]);

  const routineMap = new Map(routines.map((r) => [r.id, r]));
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const unseenCount = runs.filter((r) => isUnseenRun(r)).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-raised px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={routineFilter} onChange={(e) => setRoutineFilter(e.target.value)} aria-label="Filter by automation" containerClassName="w-44">
            <option value="all">All automations</option>
            {routines.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name}
              </option>
            ))}
          </Select>

          <Select value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)} aria-label="Filter by agent" containerClassName="w-36">
            <option value="all">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </Select>

          <Select value={stateFilter} onChange={(e) => setStateFilter(e.target.value)} aria-label="Filter by run state" containerClassName="w-36">
            <option value="all">All states</option>
            <option value="running">Running</option>
            <option value="needs_input">Needs approval</option>
            <option value="completed">Completed</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
            <option value="missed">Missed</option>
            <option value="skipped">Skipped</option>
          </Select>

          <Select value={triggerFilter} onChange={(e) => setTriggerFilter(e.target.value)} aria-label="Filter by trigger" containerClassName="w-36">
            <option value="all">All triggers</option>
            <option value="schedule">Scheduled</option>
            <option value="manual">Manual</option>
            <option value="webhook">Webhook</option>
            <option value="app_event">App event</option>
            <option value="startup">On startup</option>
            <option value="retry">Retry</option>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          {unseenCount > 0 && (
            <Button
              size="sm"
              icon={<CheckCheck size={13} />}
              onClick={async () => {
                await api.markAllRoutineRunsSeen();
                toast("All runs marked seen");
                onRunsChanged();
                loadRuns(0, false);
              }}
            >
              Mark all seen ({unseenCount})
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} onClick={() => loadRuns(0, false)}>
            Refresh
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {runs.length === 0 && !loading ? (
          <EmptyState
            title="No automation runs found"
            description="Execution history across all automations will appear here as runs execute."
          />
        ) : (
          <div className="space-y-2">
            {runs.map((run) => {
              const routine = routineMap.get(run.routine_id);
              const agent = routine ? agentMap.get(routine.agent_id) : undefined;
              const tone = runStateTone(run.state);
              const unseen = isUnseenRun(run);
              const active = isActiveRun(run);

              return (
                <div
                  key={run.id}
                  className="flex flex-col gap-2 rounded-card border border-line bg-raised p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {agent && <Avatar agentId={agent.id} name={agent.name} size="sm" />}
                      <button
                        type="button"
                        onClick={() => onSelectRoutineId(run.routine_id)}
                        className="cursor-pointer truncate text-sm font-semibold text-ink hover:text-accent hover:underline"
                      >
                        {routine?.name ?? `Automation #${run.routine_id}`}
                      </button>
                      {unseen && <span className="size-2 rounded-full bg-accent" title="Unseen run" />}
                      <Badge tone={RUN_BADGE[tone]}>{runStateLabel(run.state)}</Badge>
                      <Badge>{triggerLabel(run.trigger)}</Badge>
                    </div>
                    {run.error && <div className="text-danger">{run.error}</div>}
                    {run.result && <div className="line-clamp-2 text-muted">{run.result}</div>}
                    <div className="text-[11px] text-muted">
                      {formatWhen(run.started_at || run.created_at, routine?.timezone)}
                      {run.attempt > 1 ? ` · Attempt #${run.attempt}` : ""}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {run.thread_id && (
                      <Button
                        size="sm"
                        icon={<ExternalLink size={12} />}
                        onClick={() => {
                          if (unseen) api.markRoutineRunSeen(run.id).catch(() => {});
                          if (onOpenThread) onOpenThread(run.thread_id!);
                          else router.push(`/chat?thread=${run.thread_id}`);
                        }}
                      >
                        Thread
                      </Button>
                    )}
                    {active && (
                      <Button
                        size="sm"
                        variant="danger"
                        icon={<Square size={11} />}
                        onClick={async () => {
                          try {
                            await api.cancelRoutineRun(run.routine_id, run.id);
                            toast("Run cancelled");
                            onRunsChanged();
                            loadRuns(0, false);
                          } catch (err) {
                            toast(err instanceof ApiError ? err.message : "Could not cancel run", "danger");
                          }
                        }}
                      >
                        Stop
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}

            {hasMore && (
              <div className="pt-2 text-center">
                <Button size="sm" loading={loading} onClick={() => loadRuns(runs.length, true)}>
                  Load older runs
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
