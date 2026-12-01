"use client";

import { useEffect, useState } from "react";
import { RoutineNewMailSection } from "@/components/chat/RoutineNewMailSection";
import { Banner } from "@/components/ui/Banner";
import { Select } from "@/components/ui/Select";
import {
  api,
  type Agent,
  type AppEventCatalogItem,
  type ConnectedAppGrant,
} from "@/lib/api";
import {
  choicesForToolkit,
  connectedAppToolkits,
  type AppEventDraft,
  type AppEventStatus,
  type GenericAppEventConfig,
} from "@/lib/app-event";
import type { ComposioAccount } from "@/lib/connected-apps";

export type MultiAppEventDraft = {
  app: string;
  accountId: string;
  triggerSlug: string;
  delivery: "run" | "post";
  filterJson: string;
  configJson: string;
};

export function multiAppDraftOf(config: Record<string, unknown> | null | undefined): MultiAppEventDraft {
  if (!config) {
    return { app: "gmail", accountId: "", triggerSlug: "", delivery: "run", filterJson: "", configJson: "" };
  }
  const app = typeof config.app === "string" && config.app ? config.app.toLowerCase() : "gmail";
  return {
    app,
    accountId: typeof config.account_id === "string" ? config.account_id : "",
    triggerSlug:
      typeof config.trigger_slug === "string"
        ? config.trigger_slug
        : typeof config.event_slug === "string"
          ? config.event_slug
          : "",
    delivery: config.delivery === "post" ? "post" : "run",
    filterJson: config.filter && typeof config.filter === "object" ? JSON.stringify(config.filter, null, 2) : "",
    configJson: config.config && typeof config.config === "object" ? JSON.stringify(config.config, null, 2) : "",
  };
}

export function AppEventEditor({
  agent,
  accounts,
  gmailDraft,
  onChangeGmailDraft,
  grants,
  uninterruptedAccess,
  timezone,
  appStatus,
  multiDraft,
  onChangeMultiDraft,
  disabled,
}: {
  agent: Agent | undefined;
  accounts: ComposioAccount[] | null;
  gmailDraft: AppEventDraft;
  onChangeGmailDraft: (next: AppEventDraft) => void;
  grants: ConnectedAppGrant[];
  uninterruptedAccess: boolean;
  timezone: string;
  appStatus: AppEventStatus | null;
  multiDraft: MultiAppEventDraft;
  onChangeMultiDraft: (next: MultiAppEventDraft) => void;
  disabled?: boolean;
}) {
  const [catalog, setCatalog] = useState<AppEventCatalogItem[]>([]);
  const [readinessReason, setReadinessReason] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listAppEventCatalog(agent?.id ?? null)
      .then((res) => {
        if (!cancelled) setCatalog(res.events ?? []);
      })
      .catch(() => {
        if (!cancelled) setCatalog([]);
      });
    api
      .getAppEventReadiness()
      .then((res) => {
        if (!cancelled) setReadinessReason(res.can_receive ? null : (res.reason ?? null));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [agent?.id]);

  const availableToolkits = connectedAppToolkits(agent, accounts);
  const toolkitChoices = [...new Set(["gmail", ...availableToolkits, multiDraft.app].filter(Boolean))];
  const toolkitAccounts = choicesForToolkit(multiDraft.app, agent, accounts);
  const toolkitEvents = catalog.filter((item) => item.toolkit.toLowerCase() === multiDraft.app.toLowerCase());

  return (
    <div className="space-y-3 rounded-field border border-line bg-inset/40 p-3">
      {readinessReason && (
        <Banner tone="info">{readinessReason}</Banner>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-ink">Connected app</span>
          <Select
            value={multiDraft.app}
            disabled={disabled}
            onChange={(e) => {
              const nextApp = e.target.value.toLowerCase();
              const firstAccount = choicesForToolkit(nextApp, agent, accounts)[0]?.id ?? "";
              onChangeMultiDraft({
                ...multiDraft,
                app: nextApp,
                accountId: firstAccount,
                triggerSlug: "",
              });
              if (nextApp === "gmail") {
                onChangeGmailDraft({ ...gmailDraft, enabled: true, accountId: firstAccount || gmailDraft.accountId });
              }
            }}
            aria-label="Connected app"
          >
            {toolkitChoices.map((toolkit) => (
              <option key={toolkit} value={toolkit}>
                {toolkit.toUpperCase()}
              </option>
            ))}
          </Select>
        </label>

        {multiDraft.app !== "gmail" && (
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-ink">Account</span>
            <Select
              value={multiDraft.accountId}
              disabled={disabled || toolkitAccounts.length === 0}
              onChange={(e) => onChangeMultiDraft({ ...multiDraft, accountId: e.target.value })}
              aria-label="Connected app account"
            >
              <option value="">
                {toolkitAccounts.length === 0 ? `Connect a ${multiDraft.app} account first` : "Any active account"}
              </option>
              {toolkitAccounts.map((acct) => (
                <option key={acct.id} value={acct.id}>
                  {acct.alias || acct.id}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>

      {multiDraft.app === "gmail" ? (
        <RoutineNewMailSection
          value={{ ...gmailDraft, enabled: true }}
          onChange={(next) => onChangeGmailDraft({ ...next, enabled: true })}
          agent={agent}
          accounts={accounts}
          grants={grants}
          uninterruptedAccess={uninterruptedAccess}
          timezone={timezone}
          status={appStatus}
          disabled={disabled}
        />
      ) : (
        <div className="space-y-3">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-ink">Trigger event</span>
            {toolkitEvents.length > 0 ? (
              <Select
                value={multiDraft.triggerSlug}
                disabled={disabled}
                onChange={(e) => onChangeMultiDraft({ ...multiDraft, triggerSlug: e.target.value })}
                aria-label="App event trigger slug"
              >
                <option value="">Choose an event…</option>
                {toolkitEvents.map((item) => (
                  <option key={item.slug} value={item.slug}>
                    {item.name} ({item.slug})
                  </option>
                ))}
              </Select>
            ) : (
              <input
                type="text"
                value={multiDraft.triggerSlug}
                disabled={disabled}
                onChange={(e) => onChangeMultiDraft({ ...multiDraft, triggerSlug: e.target.value })}
                placeholder={`e.g. ${multiDraft.app.toUpperCase()}_NEW_MESSAGE`}
                className="w-full rounded-field border border-line bg-raised px-2.5 py-1.5 font-mono text-xs text-ink"
              />
            )}
          </label>

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-ink">Delivery behavior</span>
            <Select
              value={multiDraft.delivery}
              disabled={disabled}
              onChange={(e) =>
                onChangeMultiDraft({ ...multiDraft, delivery: e.target.value === "post" ? "post" : "run" })
              }
              aria-label="App event delivery"
            >
              <option value="run">Run automation with event context</option>
              <option value="post">Post notification directly to thread</option>
            </Select>
          </label>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="text-muted">Event config JSON (optional)</span>
              <textarea
                rows={2}
                value={multiDraft.configJson}
                disabled={disabled}
                onChange={(e) => onChangeMultiDraft({ ...multiDraft, configJson: e.target.value })}
                placeholder='{"channel_id": "C123"}'
                className="w-full rounded-field border border-line bg-raised px-2 py-1 font-mono text-xs text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-muted">Payload filter JSON (optional)</span>
              <textarea
                rows={2}
                value={multiDraft.filterJson}
                disabled={disabled}
                onChange={(e) => onChangeMultiDraft({ ...multiDraft, filterJson: e.target.value })}
                placeholder='{"type": "mention"}'
                className="w-full rounded-field border border-line bg-raised px-2 py-1 font-mono text-xs text-ink"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

export function buildMultiAppPayload(
  multiDraft: MultiAppEventDraft
): { config: GenericAppEventConfig | null; error: string | null } {
  const app = multiDraft.app.trim().toLowerCase();
  if (!app) return { config: null, error: "Choose a connected app." };
  if (!multiDraft.triggerSlug.trim()) {
    return { config: null, error: "Select or enter an event trigger slug." };
  }
  const parseObj = (raw: string, label: string): { obj?: Record<string, unknown>; err?: string } => {
    const t = raw.trim();
    if (!t) return {};
    try {
      const p = JSON.parse(t);
      if (!p || typeof p !== "object" || Array.isArray(p)) return { err: `${label} must be a JSON object.` };
      return { obj: p as Record<string, unknown> };
    } catch {
      return { err: `${label} must be valid JSON.` };
    }
  };
  const cfg = parseObj(multiDraft.configJson, "Event config");
  if (cfg.err) return { config: null, error: cfg.err };
  const flt = parseObj(multiDraft.filterJson, "Event filter");
  if (flt.err) return { config: null, error: flt.err };

  return {
    config: {
      app,
      ...(multiDraft.accountId ? { account_id: multiDraft.accountId } : {}),
      trigger_slug: multiDraft.triggerSlug.trim(),
      delivery: multiDraft.delivery,
      ...(cfg.obj ? { config: cfg.obj } : {}),
      ...(flt.obj ? { filter: flt.obj } : {}),
    },
    error: null,
  };
}
