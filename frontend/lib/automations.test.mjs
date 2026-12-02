import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attentionCountForRoutines,
  automationNeedsAttention,
  automationNormalizedStatus,
  automationTriggerKind,
  filterAutomations,
  normalizeImportPayload,
  pauseAllTargets,
  sortAutomations,
} from "./automations.ts";

function makeRoutine(over = {}) {
  return {
    id: 1,
    agent_id: 10,
    name: "Inbox check",
    prompt: "Check inbox",
    schedule_kind: "weekdays",
    schedule_spec: { days: [1, 2, 3, 4, 5], time: "09:00" },
    timezone: "UTC",
    paused: false,
    paused_reason: null,
    next_run_at: "2026-10-19T09:00:00Z",
    run_limit_minutes: 15,
    approval_mode: "ask",
    approval_timeout_minutes: 15,
    catch_up_minutes: 60,
    retry_limit: 0,
    retry_delay_minutes: 5,
    last_run_at: null,
    created_at: "2026-10-18T00:00:00Z",
    updated_at: "2026-10-18T00:00:00Z",
    summary: "Weekdays at 09:00",
    next_dates: [],
    webhook_enabled: false,
    latest_run: null,
    connected_app_grants: [],
    uninterrupted_access: false,
    ...over,
  };
}

test("automation trigger kind, status normalization, and attention count match rules", () => {
  const webhook = makeRoutine({ id: 2, webhook_enabled: true });
  const appEv = makeRoutine({ id: 3, app_event: { app: "gmail", account_id: "a", debounce_minutes: 5, max_runs_per_day: 12 } });
  const reset = makeRoutine({ id: 4, schedule_kind: "limit_reset", next_run_at: null });
  const failing = makeRoutine({ id: 5, latest_run: { id: 9, routine_id: 5, trigger: "schedule", state: "failed", scheduled_for: null, thread_id: null, turn_id: null, result: null, error: "boom", waiting_since: null, waited_seconds: 0, attempt: 1, retry_of: null, started_at: null, finished_at: null, created_at: "2026-10-18T10:00:00Z" } });

  assert.equal(automationTriggerKind(webhook), "webhook");
  assert.equal(automationTriggerKind(appEv), "app_event");
  assert.equal(automationTriggerKind(reset), "limit_reset");
  assert.equal(automationNeedsAttention(failing), true);
  assert.equal(automationNeedsAttention(makeRoutine({ id: 6, failure_streak: 2 })), true);
  assert.equal(automationNormalizedStatus(failing), "error");
  assert.equal(attentionCountForRoutines([webhook, appEv, failing]), 1);
});

test("filtering, priority sorting, pause-all selection, and import payload normalization work", () => {
  const active = makeRoutine({ id: 1, name: "Daily standup", next_run_at: "2026-10-19T08:00:00Z" });
  const waiting = makeRoutine({
    id: 2,
    agent_id: 20,
    name: "Approval task",
    latest_run: { id: 12, routine_id: 2, trigger: "manual", state: "needs_input", scheduled_for: null, thread_id: 5, turn_id: 1, result: null, error: null, waiting_since: "2026-10-18T08:00:00Z", waited_seconds: 10, attempt: 1, retry_of: null, started_at: null, finished_at: null, created_at: "2026-10-18T08:00:00Z" },
  });
  const paused = makeRoutine({ id: 3, paused: true, next_run_at: null, name: "Nightly backup" });
  const done = makeRoutine({ id: 4, schedule_kind: "once", next_run_at: null, status: "done", name: "One shot" });

  assert.deepEqual(sortAutomations([paused, active, waiting], "priority").map((r) => r.id), [2, 1, 3]);
  assert.deepEqual(filterAutomations([active, waiting, paused], { agentId: 20 }).map((r) => r.id), [2]);
  assert.deepEqual(pauseAllTargets([active, waiting, paused, done]), [1, 2]);
  assert.equal(normalizeImportPayload({ automations: [{ name: "X" }, { name: "Y" }] }).length, 2);
});
