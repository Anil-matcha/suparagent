"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatDateKey, getMonthGridDays } from "@/lib/routine-calendar";

const WEEKDAY_INITIALS = ["S", "M", "T", "W", "T", "F", "S"] as const;

export function MiniMonth({
  selectedDate,
  onSelectDate,
  eventCountsByDay,
  monthCursor,
  onChangeMonth,
}: {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  eventCountsByDay?: Map<string, number>;
  monthCursor: Date;
  onChangeMonth: (next: Date) => void;
}) {
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const days = getMonthGridDays(year, month, 0);
  const selectedKey = formatDateKey(selectedDate);
  const todayKey = formatDateKey(new Date());

  const monthLabel = new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
  }).format(monthCursor);

  return (
    <div className="space-y-2 rounded-field border border-line bg-raised p-2.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold text-ink">{monthLabel}</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => onChangeMonth(new Date(year, month - 1, 1))}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => onChangeMonth(new Date(year, month + 1, 1))}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-muted">
        {WEEKDAY_INITIALS.map((ch, idx) => (
          <div key={idx} className="py-0.5">
            {ch}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5">
        {days.map((day) => {
          const key = formatDateKey(day);
          const inMonth = day.getMonth() === month;
          const isSelected = key === selectedKey;
          const isToday = key === todayKey;
          const hasEvents = (eventCountsByDay?.get(key) ?? 0) > 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectDate(day)}
              className={cn(
                "relative flex h-7 w-full cursor-pointer flex-col items-center justify-center rounded text-[11px] transition-colors",
                isSelected
                  ? "bg-accent font-semibold text-accent-fg"
                  : isToday
                    ? "border border-accent/60 font-semibold text-accent hover:bg-hover"
                    : inMonth
                      ? "text-ink hover:bg-hover"
                      : "text-muted/50 hover:bg-hover"
              )}
            >
              <span>{day.getDate()}</span>
              {hasEvents && (
                <span
                  className={cn(
                    "absolute bottom-0.5 size-1 rounded-full",
                    isSelected ? "bg-accent-fg" : "bg-accent"
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
