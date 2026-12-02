"use client";

import { useState } from "react";
import {
  Copy,
  Download,
  MoreHorizontal,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Select } from "@/components/ui/Select";
import { activeAgents } from "@/lib/agents";
import type { Agent, CalendarCall, Routine } from "@/lib/api";
import {
  automationNeedsAttention,
  automationNormalizedStatus,
  automationStatusTone,
  automationTriggerKind,
  automationTriggerLabel,
  filterAutomations,
  isUnseenRun,
  sortAutomations,
  type AutomationSortKey,
  type AutomationStatusFilter,
  type AutomationTriggerKind,
} from "@/lib/automations";
import { cn } from "@/lib/cn";
import { formatWhen, isActiveRun, nextRunText } from "@/lib/routines";

export function AutomationList({
  routines,
  calls,
  agents,
  selectedRoutineId,
  selectedCallId,
  onSelectRoutine,
  onSelectCall,
  onCreateNew,
  onEditRoutine,
  onRunNow,
  onTogglePause,
  onBulkPause,
  onDuplicate,
  onExport,
  onDelete,
}: {
  routines: readonly Routine[];
  calls: readonly CalendarCall[];
  agents: readonly Agent[];
  selectedRoutineId: number | null;
  selectedCallId: number | null;
  onSelectRoutine: (routine: Routine) => void;
  onSelectCall: (call: CalendarCall) => void;
  onCreateNew: () => void;
  onEditRoutine: (routine: Routine) => void;
  onRunNow: (routine: Routine) => void;
  onTogglePause: (routine: Routine) => void;
  onBulkPause?: (routineIds: number[], paused: boolean) => Promise<void> | void;
  onDuplicate: (routine: Routine) => void;
  onExport: (routine: Routine) => void;
  onDelete: (routine: Routine) => void;
}) {
  const [query, setQuery] = useState("");
  const [agentId, setAgentId] = useState<number | "all">("all");
  const [triggerKind, setTriggerKind] = useState<AutomationTriggerKind | "all">("all");
  const [status, setStatus] = useState<AutomationStatusFilter>("all");
  const [sortBy, setSortBy] = useState<AutomationSortKey>("priority");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const selectableAgents = activeAgents(agents);
  const filtered = sortAutomations(
    filterAutomations(routines, { query, agentId, triggerKind, status }),
    sortBy
  );
  const visibleSelected = selectedIds.filter((id) => filtered.some((r) => r.id === id));
  const toggleSelected = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raised px-4 py-2.5">
        <div className="relative min-w-48 flex-1">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search automations by title or prompt…"
            aria-label="Search automations"
            className="w-full rounded-field border border-line bg-canvas py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-muted"
          />
        </div>

        <Select
          value={agentId === "all" ? "all" : String(agentId)}
          onChange={(e) => setAgentId(e.target.value === "all" ? "all" : Number(e.target.value))}
          aria-label="Filter by agent"
          containerClassName="w-40"
        >
          <option value="all">All agents</option>
          {selectableAgents.map((a) => (
            <option key={a.id} value={String(a.id)}>
              {a.name}
            </option>
          ))}
        </Select>

        <Select
          value={triggerKind}
          onChange={(e) => setTriggerKind(e.target.value as AutomationTriggerKind | "all")}
          aria-label="Filter by trigger"
          containerClassName="w-36"
        >
          <option value="all">All triggers</option>
          <option value="schedule">Schedule</option>
          <option value="webhook">Webhook</option>
          <option value="app_event">App trigger</option>
          <option value="limit_reset">Limit reset</option>
          <option value="manual">Manual</option>
        </Select>

        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value as AutomationStatusFilter)}
          aria-label="Filter by status"
          containerClassName="w-36"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="error">Needs attention</option>
          <option value="completed">Completed</option>
        </Select>

        <Select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as AutomationSortKey)}
          aria-label="Sort automations"
          containerClassName="w-36"
        >
          <option value="priority">Sort: Priority</option>
          <option value="next_run">Sort: Next run</option>
          <option value="last_run">Sort: Last run</option>
          <option value="name">Sort: Name</option>
        </Select>
      </div>

      {/* Batch Selection Toolbar */}
      {onBulkPause && visibleSelected.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-accent/10 px-4 py-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-ink">
            <span>{visibleSelected.length} selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds(filtered.map((r) => r.id))}
              className="cursor-pointer text-accent hover:underline"
            >
              Select all visible ({filtered.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="cursor-pointer text-muted hover:text-ink"
            >
              Clear
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              disabled={bulkBusy}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkPause(visibleSelected, true);
                  setSelectedIds([]);
                } finally {
                  setBulkBusy(false);
                }
              }}
            >
              Pause selected
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={bulkBusy}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkPause(visibleSelected, false);
                  setSelectedIds([]);
                } finally {
                  setBulkBusy(false);
                }
              }}
            >
              Resume selected
            </Button>
          </div>
        </div>
      )}

      {/* Main List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {routines.length === 0 && calls.length === 0 ? (
          <EmptyState
            title="No automations yet"
            description="Create a recurring schedule, webhook listener, Gmail/Composio app trigger, or rate-limit reset job."
            action={
              <Button variant="primary" icon={<Plus size={14} />} onClick={onCreateNew}>
                New automation
              </Button>
            }
          />
        ) : filtered.length === 0 && calls.length === 0 ? (
          <EmptyState
            title="No matching automations"
            description="Adjust your search query or filters to see your automations."
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setAgentId("all");
                  setTriggerKind("all");
                  setStatus("all");
                }}
              >
                Reset filters
              </Button>
            }
          />
        ) : (
          <div className="space-y-6">
            <div className="space-y-2">
              {filtered.map((routine) => {
                const agent = agents.find((a) => a.id === routine.agent_id);
                const normStatus = automationNormalizedStatus(routine);
                const trig = automationTriggerKind(routine);
                const attention = automationNeedsAttention(routine);
                const unseen = isUnseenRun(routine.latest_run);
                const active = isActiveRun(routine.latest_run);

                return (
                  <div
                    key={routine.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectRoutine(routine)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectRoutine(routine);
                      }
                    }}
                    className={cn(
                      "flex cursor-pointer flex-col gap-2 rounded-card border bg-raised p-3.5 transition-colors hover:border-accent/50 sm:flex-row sm:items-center sm:justify-between",
                      selectedRoutineId === routine.id ? "border-accent ring-1 ring-accent" : "border-line"
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {onBulkPause && (
                          <input
                            type="checkbox"
                            checked={visibleSelected.includes(routine.id)}
                            aria-label={`Select ${routine.name}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSelected(routine.id)}
                            className="cursor-pointer accent-accent"
                          />
                        )}
                        {agent && <Avatar agentId={agent.id} name={agent.name} size="sm" />}
                        <span className="truncate text-sm font-semibold text-ink">{routine.name}</span>
                        {unseen && <span className="size-2 rounded-full bg-accent" title="Unseen run update" />}
                        <Badge tone={automationStatusTone(normStatus)}>
                          {normStatus === "error"
                            ? "Needs attention"
                            : normStatus.charAt(0).toUpperCase() + normStatus.slice(1)}
                        </Badge>
                        <Badge>{automationTriggerLabel(trig)}</Badge>
                        {active && <Badge tone="accent">Running</Badge>}
                        {(routine.failure_streak ?? 0) > 0 && (
                          <Badge tone="danger">{routine.failure_streak}× failed</Badge>
                        )}
                        {routine.model_override && <Badge>{routine.model_override}</Badge>}
                        {routine.computer && <Badge>{routine.computer}</Badge>}
                        {routine.run_on_startup && <Badge>Startup</Badge>}
                      </div>

                      <p className="line-clamp-1 text-xs text-muted">{routine.prompt}</p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                        <span>{agent?.name ?? `Agent #${routine.agent_id}`}</span>
                        <span>• {routine.summary}</span>
                        <span>• {nextRunText(routine)}</span>
                        {routine.last_run_at && (
                          <span>• Last: {formatWhen(routine.last_run_at, routine.timezone)}</span>
                        )}
                        {routine.webhook_enabled && (routine.webhook_delivery_count ?? 0) > 0 && (
                          <span>• {routine.webhook_delivery_count} webhook{routine.webhook_delivery_count === 1 ? "" : "s"}</span>
                        )}
                        {attention && routine.latest_run?.error && (
                          <span className="text-danger">• {routine.latest_run.error}</span>
                        )}
                      </div>
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Play size={12} aria-hidden="true" />}
                        onClick={() => onRunNow(routine)}
                        title="Run now"
                      >
                        Run
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={routine.paused ? <Play size={13} /> : <Pause size={13} />}
                        onClick={() => onTogglePause(routine)}
                        title={routine.paused ? "Resume automation" : "Pause automation"}
                      >
                        {routine.paused ? "Resume" : "Pause"}
                      </Button>

                      <Menu
                        trigger={
                          <Button size="sm" variant="ghost" aria-label={`More actions for ${routine.name}`}>
                            <MoreHorizontal size={15} />
                          </Button>
                        }
                      >
                        <MenuItem icon={<Pencil size={13} />} onSelect={() => onEditRoutine(routine)}>
                          Edit
                        </MenuItem>
                        <MenuItem icon={<Copy size={13} />} onSelect={() => onDuplicate(routine)}>
                          Duplicate
                        </MenuItem>
                        <MenuItem icon={<Download size={13} />} onSelect={() => onExport(routine)}>
                          Export JSON
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem icon={<Trash2 size={13} />} danger onSelect={() => onDelete(routine)}>
                          Delete
                        </MenuItem>
                      </Menu>
                    </div>
                  </div>
                );
              })}
            </div>

            {calls.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Scheduled calls ({calls.length})
                </h3>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {calls.map((call) => {
                    const participants = agents.filter((a) => call.agent_ids.includes(a.id));
                    return (
                      <div
                        key={call.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectCall(call)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectCall(call);
                          }
                        }}
                        className={cn(
                          "flex cursor-pointer items-center justify-between gap-3 rounded-card border bg-raised p-3 transition-colors hover:border-accent/50",
                          selectedCallId === call.id ? "border-accent ring-1 ring-accent" : "border-line"
                        )}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <PhoneCall size={14} className="shrink-0 text-accent" aria-hidden="true" />
                            <span className="truncate text-sm font-semibold text-ink">{call.name}</span>
                            {call.paused && <Badge>Paused</Badge>}
                          </div>
                          {call.description && (
                            <p className="line-clamp-1 text-xs text-muted">{call.description}</p>
                          )}
                          <div className="text-xs text-muted">
                            {call.duration_minutes}m · {call.next_run_at ? formatWhen(call.next_run_at, call.timezone) : "On demand"}
                            {call.last_run_at ? ` · Last: ${formatWhen(call.last_run_at, call.timezone)}` : ""}
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {participants.map((p) => (
                              <span key={p.id} className="inline-flex items-center gap-1 text-[11px] text-muted">
                                <Avatar agentId={p.id} name={p.name} size="sm" className="size-4 text-[9px]" />
                                {p.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
