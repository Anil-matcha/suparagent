"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, PanelLeft, PhoneCall, Plus } from "lucide-react";
import { CalendarGrid } from "@/components/automations/CalendarGrid";
import {
  CalendarSidebar,
  type CalendarVisibilityFilter,
} from "@/components/automations/CalendarSidebar";
import type { AutomationPreset } from "@/components/automations/NewAutomationDialog";
import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import {
  ApiError,
  api,
  type Agent,
  type LimitResetEngine,
  type RoutineCalendarEvent,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  addDays,
  formatDateKey,
  formatTimeDisplay,
  getMonthGridDays,
  getWeekDays,
  groupEventsByDay,
  isTimeRangeInPast,
  localDateTimeToUtcIso,
} from "@/lib/routine-calendar";
import { browserTimezone } from "@/lib/routines";

type CalendarViewMode = "day" | "week" | "month";

export function AutomationsCalendar({
  agents,
  limitResets = [],
  refreshVersion,
  selectedEventId,
  onSelectEvent,
  onOpenNewAutomation,
  onOpenNewCall,
  onRefreshParent,
  onRunNow,
  onTogglePause,
  onOpenThread,
}: {
  agents: readonly Agent[];
  limitResets?: readonly LimitResetEngine[];
  refreshVersion: number;
  selectedEventId?: string | null;
  onSelectEvent: (event: RoutineCalendarEvent) => void;
  onOpenNewAutomation: (preset: AutomationPreset) => void;
  onOpenNewCall: (presetAtIso?: string | null) => void;
  onRefreshParent?: () => Promise<void> | void;
  onRunNow?: (routineId: number) => Promise<void> | void;
  onTogglePause?: (routineId: number, currentlyPaused: boolean) => Promise<void> | void;
  onOpenThread?: (threadId: number) => void;
}) {
  const toast = useToast();
  const timeZone = browserTimezone();

  const [view, setView] = useState<CalendarViewMode>("week");
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [monthCursor, setMonthCursor] = useState<Date>(() => new Date());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pendingSeriesMove, setPendingSeriesMove] = useState<{
    event: RoutineCalendarEvent;
    targetIso: string;
  } | null>(null);
  const [movingBusy, setMovingBusy] = useState(false);
  const [filter, setFilter] = useState<CalendarVisibilityFilter>({
    showRoutines: true,
    showRuns: true,
    showCalls: true,
    showPaused: false,
    agentId: "all",
  });

  const [events, setEvents] = useState<RoutineCalendarEvent[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const visibleDays = useMemo(() => {
    if (view === "day") return [anchorDate];
    if (view === "week") return getWeekDays(anchorDate, 0);
    return getMonthGridDays(anchorDate.getFullYear(), anchorDate.getMonth(), 0);
  }, [view, anchorDate]);

  const rangeStartIso = useMemo(() => {
    const first = visibleDays[0];
    return new Date(first.getFullYear(), first.getMonth(), first.getDate(), 0, 0, 0, 0).toISOString();
  }, [visibleDays]);

  const rangeEndIso = useMemo(() => {
    const last = visibleDays[visibleDays.length - 1];
    return new Date(last.getFullYear(), last.getMonth(), last.getDate(), 23, 59, 59, 999).toISOString();
  }, [visibleDays]);

  const fetchCalendar = useCallback(async () => {
    try {
      const res = await api.getRoutineCalendar({
        start: rangeStartIso,
        end: rangeEndIso,
        include_paused: filter.showPaused,
        ...(filter.agentId !== "all" ? { agent_id: filter.agentId } : {}),
      });
      setEvents(res.events);
      setWarnings(res.warnings ?? []);
      setCalendarError(null);
    } catch (err) {
      setEvents([]);
      setWarnings([]);
      setCalendarError(
        err instanceof ApiError
          ? err.status === 404
            ? "Calendar endpoint unavailable on the running backend (restart the app backend to apply updates)."
            : err.message
          : "Could not load calendar events."
      );
    } finally {
      setLoading(false);
    }
  }, [rangeStartIso, rangeEndIso, filter.showPaused, filter.agentId]);

  useEffect(() => {
    let cancelled = false;
    api
      .getRoutineCalendar({
        start: rangeStartIso,
        end: rangeEndIso,
        include_paused: filter.showPaused,
        ...(filter.agentId !== "all" ? { agent_id: filter.agentId } : {}),
      })
      .then((res) => {
        if (!cancelled) {
          setEvents(res.events);
          setWarnings(res.warnings ?? []);
          setCalendarError(null);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCalendarError(
            err instanceof ApiError
              ? err.status === 404
                ? "Calendar endpoint unavailable on the running backend (restart the app backend to apply updates)."
                : err.message
              : "Could not load calendar events."
          );
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rangeStartIso, rangeEndIso, filter.showPaused, filter.agentId, refreshVersion]);

  const filteredEvents = useMemo(
    () =>
      events.filter((ev) => {
        if (ev.kind === "routine" && !filter.showRoutines) return false;
        if (ev.kind === "run" && !filter.showRuns) return false;
        if (ev.kind === "call" && !filter.showCalls) return false;
        if (!filter.showPaused && ev.paused) return false;
        return true;
      }),
    [events, filter]
  );

  const eventCountsByDay = useMemo(() => {
    const grouped = groupEventsByDay(filteredEvents, timeZone);
    const counts = new Map<string, number>();
    for (const [k, list] of grouped.entries()) counts.set(k, list.length);
    return counts;
  }, [filteredEvents, timeZone]);

  const shiftAnchor = (delta: number) => {
    setAnchorDate((prev) => {
      if (view === "day") return addDays(prev, delta);
      if (view === "week") return addDays(prev, delta * 7);
      const next = new Date(prev.getFullYear(), prev.getMonth() + delta, 1);
      setMonthCursor(next);
      return next;
    });
  };

  const performMoveEvent = async (event: RoutineCalendarEvent, targetIso: string) => {
    try {
      if (event.kind === "call" && event.call_id) {
        await api.updateCalendarCall(event.call_id, {
          schedule_kind: "once",
          schedule_spec: { at: targetIso },
          timezone: timeZone,
        });
        toast(`Moved call “${event.title}”`);
      } else if (event.kind === "routine" && event.routine_id) {
        await api.moveRoutine(event.routine_id, targetIso, event.at);
        toast(`Rescheduled “${event.title}”`);
      }
      await fetchCalendar();
      await onRefreshParent?.();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not reschedule item.", "danger");
    }
  };

  const handleDropCalendarEvent = async (event: RoutineCalendarEvent, targetIso: string) => {
    if (isTimeRangeInPast(targetIso)) {
      toast("Cannot reschedule into the past.", "danger");
      return;
    }
    if (
      event.kind === "routine" &&
      event.routine_id &&
      event.schedule_kind &&
      event.schedule_kind !== "once"
    ) {
      setPendingSeriesMove({ event, targetIso });
      return;
    }
    await performMoveEvent(event, targetIso);
  };

  const handleResizeCall = async (callId: number, durationMinutes: number) => {
    try {
      await api.updateCalendarCall(callId, { duration_minutes: durationMinutes });
      toast(`Call duration updated to ${durationMinutes}m`);
      await fetchCalendar();
      await onRefreshParent?.();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update duration.", "danger");
    }
  };

  const handleResizeRoutine = async (routineId: number, durationMinutes: number) => {
    try {
      await api.updateRoutine(routineId, { duration_minutes: durationMinutes });
      toast(`Automation duration updated to ${durationMinutes}m`);
      await fetchCalendar();
      await onRefreshParent?.();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update duration.", "danger");
    }
  };

  const handleDropRoutineAtLimitReset = async (routineId: number, engine: LimitResetEngine) => {
    try {
      await api.moveRoutineAfterReset({
        routine_id: routineId,
        engine: engine.engine,
        reset_at: engine.resets_at,
      });
      toast(`Scheduled after ${engine.name} quota reset`);
      await fetchCalendar();
      await onRefreshParent?.();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not move routine after reset.", "danger");
    }
  };

  const rangeLabel = useMemo(() => {
    if (view === "day") {
      return new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(anchorDate);
    }
    if (view === "month") {
      return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(anchorDate);
    }
    const first = visibleDays[0];
    const last = visibleDays[visibleDays.length - 1];
    const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    return `${fmt.format(first)} – ${fmt.format(last)}, ${last.getFullYear()}`;
  }, [view, anchorDate, visibleDays]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Calendar Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-raised px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            icon={<PanelLeft size={14} aria-hidden="true" />}
            onClick={() => setSidebarOpen((s) => !s)}
            aria-label="Toggle calendar sidebar"
          />
          <Button
            size="sm"
            onClick={() => {
              const now = new Date();
              setAnchorDate(now);
              setMonthCursor(now);
            }}
          >
            Today
          </Button>
          <div className="flex items-center gap-0.5">
            <Button size="sm" variant="ghost" icon={<ChevronLeft size={15} />} onClick={() => shiftAnchor(-1)} aria-label="Previous period" />
            <Button size="sm" variant="ghost" icon={<ChevronRight size={15} />} onClick={() => shiftAnchor(1)} aria-label="Next period" />
          </div>
          <h3 className="text-sm font-semibold text-ink">{rangeLabel}</h3>
          {loading && <span className="text-xs text-muted">Syncing…</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-field border border-line bg-inset p-0.5">
            {(["day", "week", "month"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setView(mode)}
                className={cn(
                  "cursor-pointer rounded-field px-2.5 py-1 text-xs font-medium capitalize",
                  view === mode ? "bg-raised text-ink shadow-xs" : "text-muted hover:text-ink"
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            icon={<PhoneCall size={13} aria-hidden="true" />}
            onClick={() => onOpenNewCall(localDateTimeToUtcIso(formatDateKey(anchorDate, timeZone), 10 * 60, timeZone))}
          >
            Schedule call
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={13} aria-hidden="true" />}
            onClick={() =>
              onOpenNewAutomation({
                triggerCategory: "schedule",
                scheduleKind: "weekdays",
                agentId: filter.agentId !== "all" ? filter.agentId : undefined,
              })
            }
          >
            Add
          </Button>
        </div>
      </div>

      {calendarError && (
        <div className="border-b border-line px-4 py-2">
          <Banner tone="danger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{calendarError}</span>
              <Button size="sm" variant="secondary" onClick={() => void fetchCalendar()}>
                Retry
              </Button>
            </div>
          </Banner>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="border-b border-line px-4 py-2">
          <Banner tone="info">{warnings.join(" ")}</Banner>
        </div>
      )}

      {/* Body: Left mini-calendar/filters + Main Day/Week/Month grid */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <CalendarSidebar
            selectedDate={anchorDate}
            onSelectDate={(d) => {
              setAnchorDate(d);
              setMonthCursor(d);
              if (view === "month") setView("day");
            }}
            monthCursor={monthCursor}
            onChangeMonth={setMonthCursor}
            eventCountsByDay={eventCountsByDay}
            agents={agents}
            filter={filter}
            onChangeFilter={setFilter}
            onQuickScheduleAgent={(agentId) =>
              onOpenNewAutomation({ agentId, triggerCategory: "schedule", scheduleKind: "weekdays" })
            }
          />
        )}

        {view === "month" ? (
          <MonthGrid
            days={visibleDays}
            monthIndex={anchorDate.getMonth()}
            events={filteredEvents}
            timeZone={timeZone}
            onSelectEvent={onSelectEvent}
            onClickDay={(day) => {
              setAnchorDate(day);
              setView("day");
            }}
            onCreateOnDay={(day) => {
              const key = formatDateKey(day, timeZone);
              onOpenNewAutomation({
                triggerCategory: "schedule",
                scheduleKind: "once",
                atIso: localDateTimeToUtcIso(key, 9 * 60, timeZone),
                agentId: filter.agentId !== "all" ? filter.agentId : undefined,
              });
            }}
          />
        ) : (
          <CalendarGrid
            days={visibleDays}
            events={filteredEvents}
            agents={agents}
            limitResets={limitResets}
            timeZone={timeZone}
            selectedEventId={selectedEventId}
            onSelectEvent={onSelectEvent}
            onClickSlot={(utcIso, _key, hhmm, weekday, durationMinutes) =>
              onOpenNewAutomation({
                triggerCategory: "schedule",
                scheduleKind: durationMinutes && durationMinutes !== 30 ? "once" : "weekdays",
                atIso: utcIso,
                scheduleTime: hhmm,
                scheduleDays: [weekday],
                durationMinutes,
                agentId: filter.agentId !== "all" ? filter.agentId : undefined,
              })
            }
            onDropCalendarEvent={handleDropCalendarEvent}
            onDropAgentAtSlot={(agentId, utcIso, hhmm, weekday) =>
              onOpenNewAutomation({
                agentId,
                triggerCategory: "schedule",
                scheduleKind: "weekdays",
                atIso: utcIso,
                scheduleTime: hhmm,
                scheduleDays: [weekday],
              })
            }
            onDropAgentLimitReset={(agentId) =>
              onOpenNewAutomation({
                agentId,
                triggerCategory: "limit_reset",
                scheduleKind: "limit_reset",
              })
            }
            onDropRoutineAtLimitReset={handleDropRoutineAtLimitReset}
            onResizeCall={handleResizeCall}
            onResizeRoutine={handleResizeRoutine}
            onRunNow={onRunNow}
            onTogglePause={onTogglePause}
            onOpenThread={onOpenThread}
          />
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingSeriesMove)}
        onOpenChange={(open) => {
          if (!open) setPendingSeriesMove(null);
        }}
        title={pendingSeriesMove ? `Move recurring schedule “${pendingSeriesMove.event.title}”?` : "Move schedule?"}
        description={
          pendingSeriesMove
            ? `This updates its recurring schedule to run around ${formatTimeDisplay(pendingSeriesMove.targetIso, timeZone)} in ${timeZone}.`
            : ""
        }
        confirmLabel="Move schedule"
        loading={movingBusy}
        onConfirm={async () => {
          if (!pendingSeriesMove) return;
          setMovingBusy(true);
          try {
            await performMoveEvent(pendingSeriesMove.event, pendingSeriesMove.targetIso);
            setPendingSeriesMove(null);
          } finally {
            setMovingBusy(false);
          }
        }}
      />
    </div>
  );
}

function MonthGrid({
  days,
  monthIndex,
  events,
  timeZone,
  onSelectEvent,
  onClickDay,
  onCreateOnDay,
}: {
  days: readonly Date[];
  monthIndex: number;
  events: readonly RoutineCalendarEvent[];
  timeZone: string;
  onSelectEvent: (event: RoutineCalendarEvent) => void;
  onClickDay: (day: Date) => void;
  onCreateOnDay: (day: Date) => void;
}) {
  const byDay = useMemo(() => groupEventsByDay(events, timeZone), [events, timeZone]);
  const todayKey = formatDateKey(new Date(), timeZone);
  const weekLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      <div className="grid grid-cols-7 border-b border-line bg-raised text-center text-xs font-medium text-muted">
        {weekLabels.map((lbl) => (
          <div key={lbl} className="border-r border-line py-2 last:border-r-0">
            {lbl}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-y-auto">
        {days.map((day) => {
          const key = formatDateKey(day, timeZone);
          const dayEvents = byDay.get(key) ?? [];
          const inMonth = day.getMonth() === monthIndex;
          const isToday = key === todayKey;
          const visible = dayEvents.slice(0, 3);
          const overflow = dayEvents.length - visible.length;

          return (
            <div
              key={key}
              onClick={() => onCreateOnDay(day)}
              className={cn(
                "flex min-h-24 cursor-pointer flex-col gap-1 border-b border-r border-line p-1.5 text-xs hover:bg-hover/40",
                !inMonth && "bg-inset/30 text-muted"
              )}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClickDay(day);
                  }}
                  className={cn(
                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-xs font-medium",
                    isToday ? "bg-accent text-accent-fg" : "hover:bg-hover"
                  )}
                >
                  {day.getDate()}
                </button>
              </div>
              <div className="space-y-0.5">
                {visible.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectEvent(ev);
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[11px]",
                      ev.kind === "call"
                        ? "bg-accent/15 text-accent"
                        : ev.paused
                          ? "bg-inset text-muted"
                          : "bg-raised text-ink shadow-2xs"
                    )}
                  >
                    <span className="shrink-0 text-[10px] text-muted">{formatTimeDisplay(ev.at, timeZone)}</span>
                    <span className="truncate font-medium">{ev.title}</span>
                  </button>
                ))}
                {overflow > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClickDay(day);
                    }}
                    className="cursor-pointer px-1 text-[10px] font-medium text-accent hover:underline"
                  >
                    +{overflow} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
