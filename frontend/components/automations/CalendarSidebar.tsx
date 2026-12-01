"use client";

import { GripVertical } from "lucide-react";
import { MiniMonth } from "@/components/automations/MiniMonth";
import { Avatar } from "@/components/ui/Avatar";
import { activeAgents } from "@/lib/agents";
import type { Agent } from "@/lib/api";

export type CalendarVisibilityFilter = {
  showRoutines: boolean;
  showRuns: boolean;
  showCalls: boolean;
  showPaused: boolean;
  agentId: number | "all";
};

export function CalendarSidebar({
  selectedDate,
  onSelectDate,
  monthCursor,
  onChangeMonth,
  eventCountsByDay,
  agents,
  filter,
  onChangeFilter,
  onQuickScheduleAgent,
}: {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  monthCursor: Date;
  onChangeMonth: (date: Date) => void;
  eventCountsByDay: Map<string, number>;
  agents: readonly Agent[];
  filter: CalendarVisibilityFilter;
  onChangeFilter: (next: CalendarVisibilityFilter) => void;
  onQuickScheduleAgent?: (agentId: number) => void;
}) {
  const selectable = activeAgents(agents);

  return (
    <aside className="w-60 shrink-0 space-y-4 border-r border-line bg-inset/20 p-3">
      <MiniMonth
        selectedDate={selectedDate}
        onSelectDate={onSelectDate}
        monthCursor={monthCursor}
        onChangeMonth={onChangeMonth}
        eventCountsByDay={eventCountsByDay}
      />

      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Show on calendar</div>
        {(
          [
            ["showRoutines", "Scheduled automations"],
            ["showCalls", "Scheduled calls"],
            ["showRuns", "Past runs & history"],
            ["showPaused", "Paused automations"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs text-ink hover:bg-hover">
            <input
              type="checkbox"
              checked={filter[key]}
              onChange={(e) => onChangeFilter({ ...filter, [key]: e.target.checked })}
              className="accent-accent"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Agents (drag to grid)</span>
          {filter.agentId !== "all" && (
            <button
              type="button"
              onClick={() => onChangeFilter({ ...filter, agentId: "all" })}
              className="cursor-pointer text-[11px] text-accent hover:underline"
            >
              All
            </button>
          )}
        </div>

        <div className="space-y-1">
          {selectable.map((agent) => {
            const active = filter.agentId === agent.id;
            return (
              <div
                key={agent.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-agent-id", String(agent.id));
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() =>
                  onChangeFilter({
                    ...filter,
                    agentId: active ? "all" : agent.id,
                  })
                }
                onDoubleClick={() => onQuickScheduleAgent?.(agent.id)}
                className={`flex cursor-grab items-center gap-2 rounded-field border px-2 py-1.5 text-xs transition-colors active:cursor-grabbing ${
                  active
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-transparent bg-raised/70 text-ink hover:border-line hover:bg-hover"
                }`}
                title="Click to filter or drag onto calendar slot to schedule"
              >
                <GripVertical size={12} aria-hidden="true" className="shrink-0 text-muted" />
                <Avatar agentId={agent.id} name={agent.name} size="sm" />
                <span className="min-w-0 flex-1 truncate font-medium">{agent.name}</span>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
