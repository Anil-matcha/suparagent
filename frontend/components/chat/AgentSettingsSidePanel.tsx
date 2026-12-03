"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import {
  BookOpen,
  Brain,
  CalendarClock,
  ChevronDown,
  Coins,
  Cpu,
  History,
  LayoutDashboard,
  Library,
  Mic,
  Monitor,
  Network,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User,
  Volume2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import {
  api,
  ApiError,
  isLocalApiEndpoint,
  type Agent,
  type AgentInput,
  type ApprovalMode,
  type CheckWorkConfig,
  type ClaudeAccount,
  type Engine,
  type NotificationPreferences,
  type OutboundPolicy,
  type ReplyStyle,
  type ToolScope,
} from "@/lib/api";
import { approvalModesForProvider } from "@/lib/agents";
import {
  AGENT_INSPECTOR_SECTIONS,
  agentInspectorSectionMatches,
  type AgentInspectorSectionId,
} from "@/lib/agent-inspector-sections";
import { collaboration, type TeamState } from "@/lib/collaboration";
import { cn } from "@/lib/cn";
import {
  accountScopesToSend,
  scopesToSend,
  sharesToSend,
  supportsConnectedApps,
  type AccountScopes,
  type ComposioAccount,
  type Scopes,
  type Shares,
} from "@/lib/connected-apps";
import { listSavedApps, type SavedApp } from "@/lib/saved-apps";
import { type SpeechVoices } from "@/lib/speechReplies";
import { useT } from "@/lib/use-i18n";
import { useSession } from "@/components/AuthGate";
import { ApprovalRules } from "@/components/approvals/ApprovalRules";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import { AgentHistory } from "./AgentHistory";
import { DataPanel } from "./DataPanel";
import { EngineModelFields } from "./EngineModelFields";
import { MemoryPanel } from "./MemoryPanel";
import { RightPanelShell } from "./RightPanelShell";
import { SkillsPanel } from "./SkillsPanel";
import { UsageView } from "./UsagePanel";
import { WorkspaceRoutines } from "./WorkspaceRoutines";
import { AgentOverviewSection } from "./agents/AgentOverviewSection";
import { type EditorSection } from "./agents/AgentSettingsSections";
import { CheckWorkSetting } from "./agents/CheckWorkSetting";
import { ConnectedAppsSection } from "./agents/ConnectedAppsSection";
import { HistoryLearningPanel, LessonsPanel } from "./agents/HistoryLearningPanel";
import { OutboundPolicyControl } from "./agents/OutboundPolicyControl";
import { ReplyStyleField } from "./agents/ReplyStyleField";
import { ShadowResultsPanel } from "./agents/ShadowResultsPanel";
import { ToolScopeSection } from "./agents/ToolScopeSection";
import { WorkerLabelsPanel } from "./agents/WorkerLabelsPanel";

const ICON_BTN =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink touch:size-10";
const FIELD =
  "w-full rounded-md border border-line bg-transparent px-3 py-1.5 text-sm placeholder:text-muted focus:border-accent focus:outline-none";

const SECTION_ICONS: Record<AgentInspectorSectionId, ComponentType<{ size?: number; className?: string }>> = {
  overview: LayoutDashboard,
  identity: User,
  soul: Sparkles,
  skills: BookOpen,
  memory: Brain,
  library: Library,
  routines: CalendarClock,
  access: Network,
  model: Cpu,
  permissions: ShieldCheck,
  voice: Mic,
  history: History,
  usage: Coins,
};

const EDITOR_TO_ACCORDION: Record<EditorSection, AgentInspectorSectionId> = {
  overview: "overview",
  basics: "soul",
  model: "model",
  permissions: "permissions",
  apps: "access",
  memory: "memory",
  advanced: "model",
};

function makeDraft(agent: Agent) {
  return {
    name: agent.name,
    title: agent.title ?? "",
    description: agent.description ?? "",
    instructions: agent.instructions ?? "",
    reply_style: (agent.reply_style ?? "default") as ReplyStyle,
    provider: agent.provider,
    model: agent.model ?? null,
    effort: agent.effort ?? null,
    claude_account: agent.claude_account ?? null,
    fallback_provider: agent.fallback_provider ?? null,
    fallback_model: agent.fallback_model ?? null,
    use_helper: agent.use_helper !== false,
    cache_keep_warm: agent.cache_keep_warm ?? null,
    check_work: (agent.check_work ?? null) as CheckWorkConfig,
    workspace_path: agent.workspace_path ?? "",
    works_on: agent.works_on ?? "local",
    approval_mode: agent.approval_mode,
    outbound_policy: (agent.outbound_policy ?? "ask") as OutboundPolicy,
    tool_scope: (agent.tool_scope ?? null) as ToolScope,
    tools_off: [...(agent.tools_off ?? [])],
    section: agent.section ?? "",
    memory_enabled: agent.memory_enabled !== false,
    recall_enabled: agent.recall_enabled !== false,
    memory_upkeep: agent.memory_upkeep !== false,
    compaction_summary: agent.compaction_summary !== false,
    connector_scopes: { ...(agent.connector_scopes ?? {}) } as Scopes,
    connector_account_scopes: { ...(agent.connector_account_scopes ?? {}) } as AccountScopes,
    connector_shares: { ...(agent.connector_shares ?? {}) } as Shares,
  };
}

type Draft = ReturnType<typeof makeDraft>;

/** Reusable searchable 13-section accordion + unsaved-changes bar shared by Advanced Mode and Simple Mode's Settings subview. */
export function AgentSettingsAccordion({
  agent,
  agents,
  engines,
  onOpenFiles,
  onChanged,
  topSlot,
}: {
  agent: Agent;
  agents: Agent[];
  engines: Engine[];
  onOpenFiles?: () => void;
  onChanged: () => void;
  topSlot?: React.ReactNode;
}) {
  const toast = useToast();
  const { session } = useSession();
  const admin = session === null || session.scopes.includes("admin");

  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Partial<Record<AgentInspectorSectionId, boolean>>>({});
  const [draft, setDraft] = useState<Draft>(() => makeDraft(agent));
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() => JSON.stringify(makeDraft(agent)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [claudeAccounts, setClaudeAccounts] = useState<ClaudeAccount[]>([]);
  const [appAccounts, setAppAccounts] = useState<ComposioAccount[] | null>(null);
  const [team, setTeam] = useState<TeamState | null>(null);
  const [savedApps, setSavedApps] = useState<SavedApp[] | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null);
  const [voices, setVoices] = useState<SpeechVoices | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);

  const dirty = JSON.stringify(draft) !== savedSnapshot;

  useEffect(() => {
    if (!admin) return;
    let live = true;
    api
      .listClaudeAccounts()
      .then((rows) => { if (live) setClaudeAccounts(rows); })
      .catch(() => {});
    api
      .getComposioStatus()
      .then((status) => (status.configured ? api.listComposioAccounts() : []))
      .then((rows) => { if (live) setAppAccounts(rows); })
      .catch(() => { if (live) setAppAccounts([]); });
    api
      .getNotificationPreferences()
      .then((prefs) => { if (live) setNotifPrefs(prefs); })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [admin]);

  useEffect(() => {
    let live = true;
    collaboration.team().then((res) => { if (live) setTeam(res); }).catch(() => {});
    listSavedApps()
      .then((rows) => { if (live) setSavedApps(rows.filter((app) => app.agent_id === agent.id)); })
      .catch(() => { if (live) setSavedApps([]); });
    api
      .speechVoices()
      .then((res) => { if (live) setVoices(res); })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [agent.id]);

  const toggleSection = (id: AgentInspectorSectionId) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const navigateFromOverview = (editorSection: EditorSection) => {
    const target = EDITOR_TO_ACCORDION[editorSection];
    setExpanded((prev) => ({ ...prev, [target]: true }));
  };

  const saveDraft = async () => {
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setError("Name cannot be empty.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const input: AgentInput = {
        name: trimmedName,
        title: draft.title.trim() || null,
        description: draft.description.trim() || null,
        instructions: draft.instructions,
        reply_style: draft.reply_style,
        provider: draft.provider,
        model: draft.model || null,
        effort: draft.effort || null,
        workspace_path: draft.workspace_path.trim() || null,
        works_on: draft.works_on,
        approval_mode: draft.approval_mode,
        memory_enabled: draft.memory_enabled,
        recall_enabled: draft.recall_enabled,
        memory_upkeep: draft.memory_upkeep,
        compaction_summary: draft.compaction_summary,
        use_helper: draft.use_helper,
        cache_keep_warm: draft.cache_keep_warm,
        tools_off: draft.tools_off,
        section: draft.section.trim() || null,
        fallback_provider:
          draft.fallback_provider && draft.fallback_provider !== draft.provider
            ? draft.fallback_provider
            : null,
        fallback_model:
          draft.fallback_provider && draft.fallback_provider !== draft.provider
            ? draft.fallback_model?.trim() || null
            : null,
      };
      if (admin) {
        input.claude_account = draft.provider === "claude" ? draft.claude_account : null;
        input.tool_scope = draft.tool_scope;
        input.outbound_policy = draft.outbound_policy;
        input.check_work = draft.check_work;
      }
      input.connector_scopes = scopesToSend(draft.connector_scopes, draft.provider);
      input.connector_account_scopes = accountScopesToSend(
        draft.connector_account_scopes,
        draft.connector_scopes,
        draft.provider,
      );
      input.connector_shares = sharesToSend(
        draft.connector_shares,
        draft.connector_account_scopes,
        draft.connector_scopes,
        draft.provider,
      );

      await api.updateAgent(agent.id, input);
      setSavedSnapshot(JSON.stringify(draft));
      onChanged();
      toast("Saved agent settings");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save agent settings.");
    } finally {
      setBusy(false);
    }
  };

  const toggleLead = async () => {
    setBusy(true);
    setError(null);
    try {
      const nextLead = team?.team?.lead_agent_id === agent.id;
      const updated = await (nextLead
        ? collaboration.clearLead(agent.id)
        : collaboration.lead(agent.id));
      setTeam(updated);
      onChanged();
      toast(nextLead ? "Removed Lead role" : `${agent.name} is now Team Lead`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update team role.");
    } finally {
      setBusy(false);
    }
  };

  const updateAlertPref = async (patch: Partial<NotificationPreferences>) => {
    if (!notifPrefs) return;
    const next = { ...notifPrefs, ...patch };
    setNotifPrefs(next);
    try {
      setNotifPrefs(await api.updateNotificationPreferences(next));
    } catch {
      setNotifPrefs(notifPrefs);
    }
  };

  const playVoiceSample = async () => {
    setTestingVoice(true);
    try {
      const res = await api.speak({ text: `Hi, I'm ${draft.name || agent.name}. Ready to help.` });
      const audio = new Audio(res.url);
      audio.onended = () => URL.revokeObjectURL(res.url);
      await audio.play();
    } catch {
      toast("Could not play voice preview.", "danger");
    } finally {
      setTestingVoice(false);
    }
  };

  const connectedAppNames = (appAccounts ?? []).map((a) => `${a.toolkit} ${a.alias ?? ""}`).join(" ");
  const needle = query.trim();
  const visibleSections = AGENT_INSPECTOR_SECTIONS.filter((sec) =>
    agentInspectorSectionMatches(sec, needle, sec.id === "access" ? connectedAppNames : undefined),
  );
  const canEditApps = admin && supportsConnectedApps(draft.provider);
  const isLead = team?.team?.lead_agent_id === agent.id;
  const approvalModes = approvalModesForProvider(draft.provider);

  const renderSectionBody = (id: AgentInspectorSectionId) => {
    switch (id) {
      case "overview":
        return <AgentOverviewSection agentId={agent.id} onNavigate={navigateFromOverview} />;

      case "identity":
        return (
          <div className="space-y-3 text-xs">
            <label className="block text-muted">
              Name
              <input
                type="text"
                value={draft.name}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className={cn(FIELD, "mt-1")}
              />
            </label>
            <label className="block text-muted">
              Short role / title
              <input
                type="text"
                value={draft.title}
                disabled={busy}
                placeholder="e.g. Executive Assistant, Research Analyst"
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className={cn(FIELD, "mt-1")}
              />
            </label>
            <label className="block text-muted">
              Description
              <textarea
                rows={3}
                value={draft.description}
                disabled={busy}
                placeholder="What this agent specializes in (shown to you and teammates)."
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                className={cn(FIELD, "mt-1 resize-y")}
              />
            </label>
          </div>
        );

      case "soul":
        return (
          <div className="space-y-3 text-xs">
            <label className="block text-muted">
              Instructions
              <textarea
                rows={7}
                value={draft.instructions}
                disabled={busy}
                placeholder="Write how this agent thinks, prioritizes, and formats answers…"
                onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                className={cn(FIELD, "mt-1 resize-y font-mono text-xs")}
              />
            </label>
            <ReplyStyleField
              value={draft.reply_style}
              disabled={busy}
              onChange={(reply_style) => setDraft({ ...draft, reply_style })}
            />
          </div>
        );

      case "skills":
        return <SkillsPanel agent={agent} onChanged={onChanged} />;

      case "memory":
        return (
          <div className="space-y-3 text-xs">
            <div className="space-y-2 rounded-field border border-line/80 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  checked={draft.memory_enabled}
                  disabled={busy}
                  onChange={() => setDraft({ ...draft, memory_enabled: !draft.memory_enabled })}
                />
                Load MEMORY.md notes into each conversation
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  checked={draft.recall_enabled}
                  disabled={busy}
                  onChange={() => setDraft({ ...draft, recall_enabled: !draft.recall_enabled })}
                />
                Recall past conversations and notes automatically
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-ink">
                <input
                  type="checkbox"
                  checked={draft.memory_upkeep}
                  disabled={busy}
                  onChange={() => setDraft({ ...draft, memory_upkeep: !draft.memory_upkeep })}
                />
                Propose memory updates after quiet conversations
              </label>
            </div>
            <MemoryPanel
              agent={agent}
              onAgentChange={(patch) => {
                setDraft((prev) => ({
                  ...prev,
                  memory_enabled: patch.memory_enabled ?? prev.memory_enabled,
                  recall_enabled: patch.recall_enabled ?? prev.recall_enabled,
                  memory_upkeep: patch.memory_upkeep ?? prev.memory_upkeep,
                }));
                onChanged();
              }}
              onNotesChanged={onChanged}
            />
          </div>
        );

      case "library":
        return (
          <div className="space-y-3 text-xs">
            {onOpenFiles && (
              <div className="flex items-center justify-between rounded-field border border-line/80 px-3 py-2">
                <span className="text-muted">Thread workspace files</span>
                <Button size="sm" variant="secondary" onClick={onOpenFiles}>
                  Browse files
                </Button>
              </div>
            )}
            {savedApps && savedApps.length > 0 && (
              <div className="space-y-1.5 rounded-field border border-line/80 p-3">
                <p className="font-medium text-ink">Saved apps ({savedApps.length})</p>
                <ul className="space-y-1">
                  {savedApps.map((app) => (
                    <li key={app.id} className="flex items-center justify-between gap-2">
                      <Link href={`/app?id=${encodeURIComponent(app.id)}`} className="truncate text-accent hover:underline">
                        {app.name}
                      </Link>
                      <span className="text-[11px] text-muted">r{app.rev}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="overflow-hidden rounded-field border border-line/80">
              <DataPanel agentId={agent.id} agentName={agent.name} />
            </div>
          </div>
        );

      case "routines":
        return <WorkspaceRoutines agent={agent} />;

      case "access":
        return (
          <div className="space-y-4 text-xs">
            <label className="block text-muted">
              Workspace folder
              <input
                type="text"
                value={draft.workspace_path}
                disabled={busy}
                placeholder="Default workspace folder"
                onChange={(e) => setDraft({ ...draft, workspace_path: e.target.value })}
                className={cn(FIELD, "mt-1 font-mono text-xs")}
              />
            </label>
            <fieldset className="space-y-1.5">
              <legend className="text-muted">Runs commands on</legend>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "local", label: "This computer" },
                    { id: "cloud", label: "Agent computer" },
                    { id: "browser", label: "Browser only" },
                    { id: "off", label: "Off" },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.id}
                    className={cn(
                      "cursor-pointer rounded-md border px-3 py-1.5",
                      draft.works_on === opt.id ? "border-accent bg-inset text-ink" : "border-line text-muted",
                    )}
                  >
                    <input
                      type="radio"
                      name="inspector-works-on"
                      className="sr-only"
                      checked={draft.works_on === opt.id}
                      disabled={busy}
                      onChange={() => setDraft({ ...draft, works_on: opt.id })}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </fieldset>

            {canEditApps && (
              <div className="space-y-3 border-t border-line/60 pt-3">
                <p className="font-medium text-ink">Connected apps</p>
                <ConnectedAppsSection
                  appAccounts={appAccounts}
                  connectorScopes={draft.connector_scopes}
                  connectorAccountScopes={draft.connector_account_scopes}
                  connectorShares={draft.connector_shares}
                  busy={busy}
                  onScopesChange={(connector_scopes) => setDraft({ ...draft, connector_scopes })}
                  onAccountScopesChange={(connector_account_scopes) =>
                    setDraft({ ...draft, connector_account_scopes })
                  }
                  onSharesChange={(connector_shares) => setDraft({ ...draft, connector_shares })}
                />
                <ShadowResultsPanel
                  agentId={agent.id}
                  connectorScopes={draft.connector_scopes}
                  onSharesChanged={(connector_shares) =>
                    setDraft((cur) => ({ ...cur, connector_shares }))
                  }
                />
                <WorkerLabelsPanel agentId={agent.id} connectorScopes={draft.connector_scopes} />
                <HistoryLearningPanel agentId={agent.id} connectorScopes={draft.connector_scopes} />
                <LessonsPanel agentId={agent.id} connectorScopes={draft.connector_scopes} />
              </div>
            )}

            {admin && (
              <div className="border-t border-line/60 pt-3">
                <ToolScopeSection
                  toolScope={draft.tool_scope}
                  toolsOff={draft.tools_off}
                  disabled={busy}
                  onToolScopeChange={(tool_scope) => setDraft({ ...draft, tool_scope })}
                  onToolsOffChange={(tools_off) => setDraft({ ...draft, tools_off })}
                />
              </div>
            )}
          </div>
        );

      case "model":
        return (
          <div className="space-y-4 text-xs">
            <EngineModelFields
              engines={engines}
              provider={draft.provider}
              model={draft.model}
              effort={draft.effort}
              hasComputer={Boolean(agent.computer_id)}
              disabled={busy}
              onChange={(provider, model, effort) =>
                setDraft({ ...draft, provider, model, effort: effort ?? null })
              }
            />
            {admin && draft.provider === "claude" && claudeAccounts.length > 0 && (
              <label className="block text-muted">
                Claude account
                <Select
                  value={draft.claude_account ?? ""}
                  disabled={busy}
                  onChange={(e) => setDraft({ ...draft, claude_account: e.target.value || null })}
                  className="mt-1 h-8 w-full text-xs"
                >
                  <option value="">Default account</option>
                  {claudeAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label || acc.id}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label className="block text-muted">
              Fallback engine (on rate limits)
              <Select
                value={draft.fallback_provider ?? ""}
                disabled={busy}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    fallback_provider: e.target.value || null,
                    fallback_model: null,
                  })
                }
                className="mt-1 h-8 w-full text-xs"
              >
                <option value="">None</option>
                {engines
                  .filter((eng) => eng.id !== draft.provider)
                  .map((eng) => (
                    <option key={eng.id} value={eng.id}>
                      {eng.label}
                    </option>
                  ))}
              </Select>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-ink">
              <input
                type="checkbox"
                checked={draft.use_helper}
                disabled={busy}
                onChange={() => setDraft({ ...draft, use_helper: !draft.use_helper })}
              />
              Use fast helper model for summaries and titles
            </label>
            {admin && (
              <CheckWorkSetting
                value={draft.check_work}
                agents={agents}
                currentAgentId={agent.id}
                disabled={busy}
                onChange={(check_work) => setDraft({ ...draft, check_work })}
              />
            )}
          </div>
        );

      case "permissions":
        return (
          <div className="space-y-4 text-xs">
            <label className="block text-muted">
              Approval mode
              <Select
                value={draft.approval_mode}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, approval_mode: e.target.value as ApprovalMode })}
                className="mt-1 h-8 w-full text-xs"
              >
                {approvalModes.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </Select>
            </label>
            {admin && (
              <OutboundPolicyControl
                value={draft.outbound_policy}
                disabled={busy}
                onChange={(outbound_policy) => setDraft({ ...draft, outbound_policy })}
              />
            )}
            <div className="flex items-center justify-between rounded-field border border-line/80 p-3">
              <div>
                <p className="font-medium text-ink">Team lead role</p>
                <p className="text-muted">Allow this agent to delegate tasks to teammates.</p>
              </div>
              <Button size="sm" variant={isLead ? "primary" : "secondary"} disabled={busy} onClick={() => void toggleLead()}>
                {isLead ? "Lead" : "Make lead"}
              </Button>
            </div>
            <label className="block text-muted">
              Sidebar section
              <input
                type="text"
                value={draft.section}
                disabled={busy}
                placeholder="e.g. Work, Personal, Research"
                onChange={(e) => setDraft({ ...draft, section: e.target.value })}
                className={cn(FIELD, "mt-1")}
              />
            </label>
            {admin && isLocalApiEndpoint() && (
              <div className="space-y-2 rounded-field border border-line/80 p-3">
                <p className="font-medium text-ink">Saved command allowlist</p>
                <ApprovalRules workspace={draft.workspace_path.trim() || null} />
              </div>
            )}
          </div>
        );

      case "voice":
        return (
          <div className="space-y-3 text-xs">
            <div className="rounded-field border border-line/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-medium text-ink">Spoken replies</p>
                  <p className="text-muted">
                    {voices?.available
                      ? `Active voice: ${voices.voices.find((v) => v.id === voices.default)?.label ?? voices.default}`
                      : "Configure voice synthesis in global settings."}
                  </p>
                </div>
                {voices?.available && (
                  <Button size="sm" variant="secondary" disabled={testingVoice} onClick={() => void playVoiceSample()}>
                    <Volume2 size={13} className="mr-1 inline" />
                    {testingVoice ? "Playing…" : "Test"}
                  </Button>
                )}
              </div>
            </div>
            {notifPrefs && (
              <div className="space-y-2 rounded-field border border-line/80 p-3">
                <p className="font-medium text-ink">Desktop & audio alerts</p>
                <label className="flex cursor-pointer items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={notifPrefs.sound_enabled}
                    onChange={(e) => void updateAlertPref({ sound_enabled: e.target.checked })}
                  />
                  Play sound alerts
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={notifPrefs.desktop_enabled}
                    onChange={(e) => void updateAlertPref({ desktop_enabled: e.target.checked })}
                  />
                  Desktop notifications
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={notifPrefs.notify_needs_you}
                    onChange={(e) => void updateAlertPref({ notify_needs_you: e.target.checked })}
                  />
                  Notify when approval is needed
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={Boolean(notifPrefs.notify_turn_completed)}
                    onChange={(e) => void updateAlertPref({ notify_turn_completed: e.target.checked })}
                  />
                  Notify when replies complete
                </label>
              </div>
            )}
            <Link href="/settings/" className="inline-block text-accent hover:underline">
              Open global voice & alert settings →
            </Link>
          </div>
        );

      case "history":
        return <AgentHistory agent={agent} onRestored={onChanged} />;

      case "usage":
        return <UsageView />;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {topSlot}
      <div className="shrink-0 border-b border-line/60 px-4 py-2.5">
        <label className="relative block">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search agent settings"
            className="h-8 w-full rounded-full border border-line/80 bg-inset/70 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {visibleSections.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-muted">
            No settings matching &ldquo;{query}&rdquo;.
          </p>
        ) : (
          <ul className="divide-y divide-line/60">
            {visibleSections.map((sec) => {
              const Icon = SECTION_ICONS[sec.id];
              const isOpen = needle ? true : Boolean(expanded[sec.id]);
              return (
                <li key={sec.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleSection(sec.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2.5 px-4 py-3 text-left text-[13px] font-medium text-ink transition-colors hover:bg-hover/50"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <Icon size={15} className="shrink-0 text-muted" />
                      <span className="truncate">{sec.label}</span>
                    </span>
                    <ChevronDown
                      size={15}
                      aria-hidden="true"
                      className={cn(
                        "shrink-0 text-muted transition-transform duration-150",
                        isOpen && "rotate-180",
                      )}
                    />
                  </button>
                  {isOpen && (
                    <div className="bg-inset/25 px-4 pb-4 pt-1">
                      {renderSectionBody(sec.id)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(dirty || error) && (
        <div className="shrink-0 border-t border-line bg-surface px-4 py-2.5">
          {error && <p className="mb-2 text-xs text-danger">{error}</p>}
          {dirty && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">Unsaved changes</span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const reset = makeDraft(agent);
                    setDraft(reset);
                    setError(null);
                  }}
                >
                  Discard
                </Button>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void saveDraft()}>
                  {busy ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AgentSettingsSidePanel({
  agent,
  agents,
  engines,
  inline,
  onSelectAgent,
  onOpenWorkspace,
  onOpenModalEditor,
  onOpenFiles,
  onChanged,
  onClose,
}: {
  agent: Agent;
  agents: Agent[];
  engines: Engine[];
  inline: boolean;
  onSelectAgent?: (agentId: number) => void;
  onOpenWorkspace?: () => void;
  onOpenModalEditor?: (agent: Agent) => void;
  onOpenFiles?: () => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const t = useT();

  const header = (
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <div className="flex min-w-0 items-center gap-2">
        <Avatar agentId={agent.id} name={agent.name} size="sm" />
        {agents.length > 1 && onSelectAgent ? (
          <Select
            aria-label="Select agent to inspect"
            value={String(agent.id)}
            onChange={(e) => onSelectAgent(Number(e.target.value))}
            className="h-7 min-w-0 max-w-44 truncate border-0 bg-transparent px-1 text-[15px] font-semibold text-ink focus:ring-0"
          >
            {agents.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        ) : inline ? (
          <h2 className="truncate text-[15px] font-semibold text-ink">{agent.name}</h2>
        ) : (
          <RadixDialog.Title className="truncate text-[15px] font-semibold text-ink">
            {agent.name}
          </RadixDialog.Title>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {onOpenWorkspace && (
          <button
            type="button"
            onClick={onOpenWorkspace}
            title="Open Workspace (Screen, Routines, Browser, Data)"
            aria-label="Open Workspace"
            className={ICON_BTN}
          >
            <Monitor size={15} aria-hidden="true" />
          </button>
        )}
        {onOpenModalEditor && (
          <button
            type="button"
            onClick={() => onOpenModalEditor(agent)}
            title="Open full settings dialog"
            aria-label="Open full settings dialog"
            className={ICON_BTN}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
          </button>
        )}
        {inline ? (
          <button
            type="button"
            aria-label={t("common.close")}
            title={t("common.close")}
            onClick={onClose}
            className={ICON_BTN}
          >
            <X size={16} aria-hidden="true" />
          </button>
        ) : (
          <RadixDialog.Close
            aria-label={t("common.close")}
            title={t("common.close")}
            className={ICON_BTN}
          >
            <X size={16} aria-hidden="true" />
          </RadixDialog.Close>
        )}
      </div>
    </header>
  );

  return (
    <RightPanelShell
      inline={inline}
      ariaLabel={`Agent settings · ${agent.name}`}
      resizeLabel="Resize agent settings panel"
      onClose={onClose}
      header={header}
    >
      <AgentSettingsAccordion
        key={agent.id}
        agent={agent}
        agents={agents}
        engines={engines}
        onOpenFiles={onOpenFiles}
        onChanged={onChanged}
      />
    </RightPanelShell>
  );
}
