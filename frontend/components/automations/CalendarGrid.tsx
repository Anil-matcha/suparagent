"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { CalendarEventCard } from "@/components/automations/CalendarEventCard";
import type { Agent, RoutineCalendarEvent } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  HOUR_HEIGHT_PX,
  assignEventColumns,
  formatDateKey,
  formatMinutesAsTime,
  groupEventsByDay,
  localDateTimeToUtcIso,
  minutesFromMidnight,
  snapMinutes,
} from "@/lib/routine-calendar";

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function formatHourLabel(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

export function CalendarGrid({
  days,
  events,
  agents,
  timeZone,
  selectedEventId,
  onSelectEvent,
  onClickSlot,
  onDropCalendarEvent,
  onDropAgentAtSlot,
  onDropAgentLimitReset,
  onResizeCall,
}: {
  days: readonly Date[];
  events: readonly RoutineCalendarEvent[];
  agents: readonly Agent[];
  timeZone?: string;
  selectedEventId?: string | null;
  onSelectEvent: (event: RoutineCalendarEvent) => void;
  onClickSlot: (utcIso: string, dateKey: string, hhmm: string, weekday: number) => void;
  onDropCalendarEvent: (event: RoutineCalendarEvent, targetIso: string) => void;
  onDropAgentAtSlot: (agentId: number, utcIso: string, hhmm: string, weekday: number) => void;
  onDropAgentLimitReset?: (agentId: number) => void;
  onResizeCall: (callId: number, durationMinutes: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [hoverSlot, setHoverSlot] = useState<{ dayKey: string; minutes: number } | null>(null);
  const [limitDropActive, setLimitDropActive] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      const currentHour = new Date().getHours();
      const targetHour = Math.max(0, Math.min(18, currentHour > 2 ? currentHour - 2 : 7));
      el.scrollTop = targetHour * HOUR_HEIGHT_PX;
    }
    const timer = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const byDay = groupEventsByDay(events, timeZone);
  const todayKey = formatDateKey(new Date(nowTick), timeZone);
  const nowMinutes = minutesFromMidnight(new Date(nowTick).toISOString(), timeZone);
  const nowTopPx = (nowMinutes / 60) * HOUR_HEIGHT_PX;

  const resolveMinutesFromPointer = (clientY: number, containerTop: number): number => {
    const offsetY = Math.max(0, clientY - containerTop);
    return snapMinutes((offsetY / HOUR_HEIGHT_PX) * 60);
  };

  const handleColumnDragOver = (dayKey: string, e: DragEvent<HTMLDivElement>) => {
    const types = e.dataTransfer.types;
    if (types.includes("application/x-calendar-event") || types.includes("application/x-agent-id")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = types.includes("application/x-agent-id") ? "copy" : "move";
      const rect = e.currentTarget.getBoundingClientRect();
      setHoverSlot({ dayKey, minutes: resolveMinutesFromPointer(e.clientY, rect.top) });
    }
  };

  const handleColumnDrop = (day: Date, dayKey: string, e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setHoverSlot(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const minutes = resolveMinutesFromPointer(e.clientY, rect.top);
    const utcIso = localDateTimeToUtcIso(dayKey, minutes, timeZone);

    const agentIdRaw = e.dataTransfer.getData("application/x-agent-id");
    if (agentIdRaw) {
      const agentId = Number(agentIdRaw);
      if (Number.isFinite(agentId) && agentId > 0) {
        onDropAgentAtSlot(agentId, utcIso, formatMinutesAsTime(minutes), day.getDay());
      }
      return;
    }

    const eventRaw = e.dataTransfer.getData("application/x-calendar-event");
    if (eventRaw) {
      try {
        const parsed = JSON.parse(eventRaw) as RoutineCalendarEvent;
        onDropCalendarEvent(parsed, utcIso);
      } catch {
        // Ignore malformed drag payload.
      }
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {onDropAgentLimitReset && (
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/x-agent-id")) {
              e.preventDefault();
              setLimitDropActive(true);
            }
          }}
          onDragLeave={() => setLimitDropActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setLimitDropActive(false);
            const id = Number(e.dataTransfer.getData("application/x-agent-id"));
            if (Number.isFinite(id) && id > 0) onDropAgentLimitReset(id);
          }}
          className={cn(
            "shrink-0 border-b border-line px-4 py-1.5 text-center text-xs transition-colors",
            limitDropActive
              ? "bg-accent/15 font-medium text-accent"
              : "bg-inset/30 text-muted"
          )}
        >
          Tip: Drop an agent here to schedule an automation when a usage limit resets, or click any time slot below.
        </div>
      )}

      {/* Day Header Row */}
      <div className="flex shrink-0 border-b border-line bg-raised">
        <div className="w-16 shrink-0 border-r border-line" />
        <div
          className="grid flex-1"
          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        >
          {days.map((day) => {
            const key = formatDateKey(day, timeZone);
            const isToday = key === todayKey;
            const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(day);
            return (
              <div
                key={key}
                className={cn(
                  "flex items-center justify-center gap-1.5 border-r border-line py-2 text-xs last:border-r-0",
                  isToday ? "bg-accent/5 font-semibold text-accent" : "text-ink"
                )}
              >
                <span className="uppercase tracking-wide text-muted">{weekday}</span>
                <span
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded-full",
                    isToday && "bg-accent text-accent-fg"
                  )}
                >
                  {day.getDate()}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 24h Scrollable Time Grid */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-canvas">
        <div className="relative flex" style={{ height: `${24 * HOUR_HEIGHT_PX}px` }}>
          {/* Hour Gutter */}
          <div className="w-16 shrink-0 select-none border-r border-line bg-raised/60">
            {HOURS.map((hour) => (
              <div
                key={hour}
                style={{ height: `${HOUR_HEIGHT_PX}px` }}
                className="relative pr-2 text-right text-[10px] text-muted"
              >
                <span className="-top-2 relative">{hour === 0 ? "" : formatHourLabel(hour)}</span>
              </div>
            ))}
          </div>

          {/* Day Columns */}
          <div
            className="relative grid flex-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((day) => {
              const key = formatDateKey(day, timeZone);
              const dayEvents = byDay.get(key) ?? [];
              const placed = assignEventColumns(dayEvents, timeZone);
              const isToday = key === todayKey;
              const activeHover = hoverSlot?.dayKey === key ? hoverSlot.minutes : null;

              return (
                <div
                  key={key}
                  onDragOver={(e) => handleColumnDragOver(key, e)}
                  onDragLeave={() => setHoverSlot(null)}
                  onDrop={(e) => handleColumnDrop(day, key, e)}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const minutes = resolveMinutesFromPointer(e.clientY, rect.top);
                    const utcIso = localDateTimeToUtcIso(key, minutes, timeZone);
                    onClickSlot(utcIso, key, formatMinutesAsTime(minutes), day.getDay());
                  }}
                  className={cn(
                    "relative cursor-crosshair border-r border-line last:border-r-0",
                    isToday && "bg-accent/[0.02]"
                  )}
                >
                  {/* Hour horizontal grid lines */}
                  {HOURS.map((hour) => (
                    <div
                      key={hour}
                      style={{ height: `${HOUR_HEIGHT_PX}px` }}
                      className="pointer-events-none border-b border-line/50"
                    />
                  ))}

                  {/* Drop hover snap guide */}
                  {activeHover !== null && (
                    <div
                      style={{ top: `${(activeHover / 60) * HOUR_HEIGHT_PX}px` }}
                      className="pointer-events-none absolute inset-x-1 z-20 rounded border border-dashed border-accent bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent"
                    >
                      {formatMinutesAsTime(activeHover)}
                    </div>
                  )}

                  {/* Current time red/accent indicator */}
                  {isToday && (
                    <div
                      style={{ top: `${nowTopPx}px` }}
                      className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                    >
                      <span className="-ml-1 size-2 rounded-full bg-danger" />
                      <span className="h-px flex-1 bg-danger" />
                    </div>
                  )}

                  {/* Placed overlapping events */}
                  {placed.map((p) => (
                    <CalendarEventCard
                      key={p.event.id}
                      placed={p}
                      agents={agents}
                      timeZone={timeZone}
                      selected={selectedEventId === p.event.id}
                      onSelect={onSelectEvent}
                      onResizeCall={onResizeCall}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
