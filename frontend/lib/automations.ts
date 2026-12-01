// Automation hub filtering, sorting, classification, status badges, and import/undo helpers. Pure: no React, no network.
import type { Routine, RoutineRun } from "./api.ts";
import { isActiveRun, routineStatus } from "./routines.ts";

export type AutomationTriggerKind = "schedule" | "webhook" | "app_event" | "limit_reset" | "manual";
export type AutomationStatusFilter = "all" | "active" | "paused" | "completed" | "error";
export type AutomationSortKey = "priority" | "next_run" | "last_run" | "name";
export type AutomationTab = "list" | "calendar" | "activity";

export function automationTriggerKind(
  routine: Pick<Routine, "schedule_kind" | "webhook_enabled" | "app_event">
): AutomationTriggerKind {
  if (routine.app_event) return "app_event";
  if (routine.webhook_enabled) return "webhook";
  if (routine.schedule_kind === "limit_reset") return "limit_reset";
  if (routine.schedule_kind === "manual") return "manual";
  return "schedule";
}

export function automationTriggerLabel(kind: AutomationTriggerKind): string {
  switch (kind) {
    case "app_event":
      return "App trigger";
    case "webhook":
      return "Webhook";
    case "limit_reset":
      return "Limit reset";
    case "manual":
      return "Manual";
    default:
      return "Schedule";
  }
}

export function isUnseenRun(run: Pick<RoutineRun, "state" | "seen_at"> | null | undefined): boolean {
  if (!run) return false;
  if (run.seen_at) return false;
  return run.state === "completed" || run.state === "failed" || run.state === "missed" || run.state === "interrupted" || run.state === "needs_input";
}

export function automationNeedsAttention(routine: Pick<Routine, "paused_reason" | "latest_run" | "failure_streak" | "app_event_status">): boolean {
  if (routine.paused_reason) return true;
  if (routine.app_event_status?.state === "error") return true;
  if ((routine.failure_streak ?? 0) > 0) return true;
  const state = routine.latest_run?.state;
  return state === "failed" || state === "needs_input" || state === "interrupted" || state === "missed";
}

export function automationNormalizedStatus(
  routine: Pick<Routine, "paused" | "next_run_at" | "schedule_kind" | "status" | "paused_reason" | "latest_run" | "failure_streak" | "app_event_status">
): Exclude<AutomationStatusFilter, "all"> {
  const status = routineStatus(routine);
  if (status === "done") return "completed";
  if (automationNeedsAttention(routine)) return "error";
  if (routine.paused) return "paused";
  return "active";
}

export function automationStatusTone(status: Exclude<AutomationStatusFilter, "all">): "success" | "neutral" | "accent" | "danger" {
  switch (status) {
    case "active":
      return "success";
    case "paused":
      return "neutral";
    case "completed":
      return "accent";
    case "error":
      return "danger";
  }
}

export type AutomationFilterCriteria = {
  query?: string;
  agentId?: number | "all";
  triggerKind?: AutomationTriggerKind | "all";
  status?: AutomationStatusFilter;
};

export function filterAutomations<T extends Routine>(items: readonly T[], criteria: AutomationFilterCriteria): T[] {
  const q = (criteria.query ?? "").trim().toLowerCase();
  const agentId = criteria.agentId ?? "all";
  const triggerKind = criteria.triggerKind ?? "all";
  const status = criteria.status ?? "all";

  return items.filter((item) => {
    if (agentId !== "all" && item.agent_id !== agentId) return false;
    if (triggerKind !== "all" && automationTriggerKind(item) !== triggerKind) return false;
    if (status !== "all" && automationNormalizedStatus(item) !== status) return false;
    if (q) {
      const hay = `${item.name}\n${item.prompt}\n${item.summary ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function priorityScore(routine: Routine): number {
  const run = routine.latest_run;
  if (run?.state === "needs_input") return 0;
  if (automationNeedsAttention(routine)) return 1;
  if (isActiveRun(run)) return 2;
  if (!routine.paused && routine.next_run_at) return 3;
  if (!routine.paused) return 4;
  if (routineStatus(routine) === "done") return 6;
  return 5;
}

export function sortAutomations<T extends Routine>(items: readonly T[], sortBy: AutomationSortKey): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    if (sortBy === "name") {
      return a.name.localeCompare(b.name);
    }
    if (sortBy === "last_run") {
      const at = a.last_run_at ? Date.parse(a.last_run_at) : 0;
      const bt = b.last_run_at ? Date.parse(b.last_run_at) : 0;
      return bt - at || a.name.localeCompare(b.name);
    }
    if (sortBy === "next_run") {
      const at = !a.paused && a.next_run_at ? Date.parse(a.next_run_at) : Number.POSITIVE_INFINITY;
      const bt = !b.paused && b.next_run_at ? Date.parse(b.next_run_at) : Number.POSITIVE_INFINITY;
      return at - bt || a.name.localeCompare(b.name);
    }
    const pa = priorityScore(a);
    const pb = priorityScore(b);
    if (pa !== pb) return pa - pb;
    const at = !a.paused && a.next_run_at ? Date.parse(a.next_run_at) : Number.POSITIVE_INFINITY;
    const bt = !b.paused && b.next_run_at ? Date.parse(b.next_run_at) : Number.POSITIVE_INFINITY;
    return at - bt || a.name.localeCompare(b.name);
  });
  return copy;
}

export function pauseAllTargets(routines: readonly Pick<Routine, "id" | "paused" | "schedule_kind" | "next_run_at" | "status">[]): number[] {
  return routines
    .filter((r) => !r.paused && routineStatus(r) !== "done")
    .map((r) => r.id);
}

export function normalizeImportPayload(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.automations)) return normalizeImportPayload(obj.automations);
    if (Array.isArray(obj.routines)) return normalizeImportPayload(obj.routines);
    return [obj];
  }
  return [];
}

export function attentionCountForRoutines(routines: readonly Routine[]): number {
  return routines.filter(
    (r) => automationNeedsAttention(r) || isUnseenRun(r.latest_run)
  ).length;
}
