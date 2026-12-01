"use client";

import { useState, type PointerEvent } from "react";
import { PhoneCall } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import type { Agent, RoutineCalendarEvent } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  HOUR_HEIGHT_PX,
  clampCallDuration,
  formatDurationLabel,
  formatTimeDisplay,
  isDraggableCalendarEvent,
  isResizableCalendarEvent,
  type PlacedCalendarEvent,
} from "@/lib/routine-calendar";

function eventToneClass(event: RoutineCalendarEvent): string {
  if (event.paused) {
    return "border-line bg-inset/80 text-muted";
  }
  if (event.kind === "call") {
    return "border-accent bg-accent/15 text-ink";
  }
  if (event.kind === "run") {
    if (event.state === "failed" || event.state === "missed" || event.state === "interrupted") {
      return "border-danger bg-danger/15 text-ink";
    }
    if (event.state === "needs_input") {
      return "border-warning bg-warning/15 text-ink";
    }
    if (event.state === "completed") {
      return "border-success/70 bg-success/10 text-ink";
    }
    return "border-accent bg-accent/15 text-ink";
  }
  return "border-l-2 border-accent bg-raised text-ink shadow-xs";
}

export function CalendarEventCard({
  placed,
  agents,
  selected,
  timeZone,
  onSelect,
  onResizeCall,
}: {
  placed: PlacedCalendarEvent;
  agents: readonly Agent[];
  selected?: boolean;
  timeZone?: string;
  onSelect: (event: RoutineCalendarEvent) => void;
  onResizeCall?: (callId: number, durationMinutes: number) => void;
}) {
  const { event, startMinutes, endMinutes, column, totalColumns } = placed;
  const durationMinutes = Math.max(15, endMinutes - startMinutes);
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const effectiveDuration = previewDuration ?? durationMinutes;

  const topPx = (startMinutes / 60) * HOUR_HEIGHT_PX;
  const heightPx = Math.max(20, (effectiveDuration / 60) * HOUR_HEIGHT_PX);
  const widthPct = 100 / Math.max(1, totalColumns);
  const leftPct = column * widthPct;

  const draggable = isDraggableCalendarEvent(event);
  const resizable = isResizableCalendarEvent(event);
  const agent = agents.find((a) => a.id === event.agent_id);
  const compact = heightPx < 34;
  const medium = heightPx >= 34 && heightPx < 54;

  const handleResizePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!resizable || !event.call_id || !onResizeCall) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const initialDuration = durationMinutes;
    let latestDuration = initialDuration;

    const onMove = (ev: globalThis.PointerEvent) => {
      const deltaMinutes = ((ev.clientY - startY) / HOUR_HEIGHT_PX) * 60;
      latestDuration = clampCallDuration(initialDuration + deltaMinutes);
      setPreviewDuration(latestDuration);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setPreviewDuration(null);
      if (latestDuration !== initialDuration && event.call_id) {
        onResizeCall(event.call_id, latestDuration);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) return;
        e.dataTransfer.setData("application/x-calendar-event", JSON.stringify(event));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(event);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(event);
        }
      }}
      style={{
        top: `${topPx}px`,
        height: `${heightPx}px`,
        left: `${leftPct}%`,
        width: `calc(${widthPct}% - 2px)`,
      }}
      className={cn(
        "group absolute z-10 flex select-none flex-col justify-between overflow-hidden rounded border px-1.5 py-0.5 text-left text-[11px] transition-shadow",
        draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        eventToneClass(event),
        selected && "ring-2 ring-accent"
      )}
      title={`${event.title} (${formatTimeDisplay(event.at, timeZone)} · ${formatDurationLabel(effectiveDuration)})`}
    >
      <div className="flex min-w-0 items-center gap-1">
        {event.kind === "call" ? (
          <PhoneCall size={11} aria-hidden="true" className="shrink-0 text-accent" />
        ) : agent ? (
          <Avatar agentId={agent.id} name={agent.name} size="sm" className="size-4 text-[9px]" />
        ) : null}
        <span className="min-w-0 flex-1 truncate font-medium">{event.title}</span>
        {compact && (
          <span className="shrink-0 text-[10px] text-muted">{formatTimeDisplay(event.at, timeZone)}</span>
        )}
      </div>

      {!compact && (
        <div className="flex items-center justify-between gap-1 text-[10px] text-muted">
          <span className="truncate">
            {formatTimeDisplay(event.at, timeZone)}
            {!medium && ` · ${formatDurationLabel(effectiveDuration)}`}
          </span>
          {event.paused && <span>Paused</span>}
        </div>
      )}

      {resizable && (
        <div
          onPointerDown={handleResizePointerDown}
          title="Drag bottom edge to resize call duration"
          className="h-1.5 w-full shrink-0 cursor-ns-resize rounded-b hover:bg-accent/40"
        />
      )}
    </div>
  );
}
