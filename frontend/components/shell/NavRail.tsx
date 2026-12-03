"use client";

import {
  BarChart3,
  Bot,
  CalendarCheck2,
  CalendarClock,
  HelpCircle,
  LayoutGrid,
  MoreHorizontal,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { openCommandPalette } from "@/components/shell/CommandPalette";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { ThemeCycleButton } from "@/components/ui/ThemeToggle";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/use-i18n";
import { useVersionUpdate } from "@/lib/use-version-update";

const RAIL_ITEM =
  "relative flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted transition-colors duration-(--dur-fast) hover:bg-hover/70 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
const RAIL_ITEM_ACTIVE =
  "bg-hover text-ink ring-1 ring-inset ring-ink/[0.08] shadow-xs";

/** Far-left global navigation rail for top-level workspace tools and utilities. */
export function NavRail({
  onSelectChat,
  onOpenWorkflows,
  onOpenPlanner,
  onOpenRoutines,
  automationsAttentionCount = 0,
  workflowsOpen = false,
  plannerOpen = false,
  routinesOpen = false,
  showApps = true,
  onUsage,
  onToday,
  onApprovals,
}: {
  onSelectChat?: () => void;
  onOpenWorkflows?: () => void;
  onOpenPlanner?: () => void;
  onOpenRoutines?: () => void;
  automationsAttentionCount?: number;
  workflowsOpen?: boolean;
  plannerOpen?: boolean;
  routinesOpen?: boolean;
  showApps?: boolean;
  onUsage?: () => void;
  onToday?: () => void;
  onApprovals?: () => void;
}) {
  const t = useT();
  const { updateAvailable, latestVersion } = useVersionUpdate();
  const chatActive = !workflowsOpen && !plannerOpen && !routinesOpen;
  const hasSecondaryActions = Boolean(onUsage || onToday || onApprovals);

  return (
    <nav
      aria-label="Workspace navigation"
      className="flex h-full w-12 shrink-0 select-none flex-col items-center justify-between border-r border-line bg-surface py-2.5"
    >
      <div className="flex flex-col items-center gap-1.5">
        <Tooltip
          side="right"
          content="Agents & Chats"
          description="Browse active chats and switch agents"
        >
          <button
            type="button"
            onClick={onSelectChat}
            aria-label={t("sidebar.agents")}
            aria-current={chatActive ? "page" : undefined}
            className={cn(RAIL_ITEM, chatActive && RAIL_ITEM_ACTIVE)}
          >
            <Bot size={18} aria-hidden="true" />
          </button>
        </Tooltip>

        {onOpenWorkflows && (
          <Tooltip
            side="right"
            content="Workflows"
            description="Design and run multi-step agent pipelines"
          >
            <button
              type="button"
              onClick={onOpenWorkflows}
              aria-label="Workflows"
              aria-pressed={workflowsOpen}
              className={cn(RAIL_ITEM, workflowsOpen && RAIL_ITEM_ACTIVE)}
            >
              <Workflow size={17} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        {onOpenPlanner && (
          <Tooltip
            side="right"
            content={t("sidebar.planner")}
            description="Manage planned tasks and scheduled items"
          >
            <button
              type="button"
              onClick={onOpenPlanner}
              aria-label={t("sidebar.planner")}
              aria-pressed={plannerOpen}
              className={cn(RAIL_ITEM, plannerOpen && RAIL_ITEM_ACTIVE)}
            >
              <CalendarCheck2 size={17} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        {onOpenRoutines && (
          <Tooltip
            side="right"
            content="Automations"
            description={
              automationsAttentionCount > 0
                ? `${automationsAttentionCount} automation${automationsAttentionCount === 1 ? "" : "s"} need attention`
                : "Scheduled routines, webhooks & triggers"
            }
          >
            <button
              type="button"
              onClick={onOpenRoutines}
              aria-label={
                automationsAttentionCount > 0
                  ? `Automations (${automationsAttentionCount})`
                  : "Automations"
              }
              aria-pressed={routinesOpen}
              className={cn(RAIL_ITEM, routinesOpen && RAIL_ITEM_ACTIVE)}
            >
              <CalendarClock size={17} aria-hidden="true" />
              {automationsAttentionCount > 0 && (
                <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger ring-2 ring-surface" />
              )}
            </button>
          </Tooltip>
        )}

        {showApps && (
          <Tooltip
            side="right"
            content={t("sidebar.apps")}
            description="Launch and manage connected workspace apps"
          >
            <Link
              href="/apps/"
              aria-label={t("sidebar.apps")}
              className={RAIL_ITEM}
            >
              <LayoutGrid size={17} aria-hidden="true" />
            </Link>
          </Tooltip>
        )}

        <Menu
          side="right"
          align="start"
          tooltip="More tools"
          tooltipDescription="Quick search, usage, today briefing & approvals"
          tooltipSide="right"
          trigger={
            <button
              type="button"
              aria-label="More tools"
              className={RAIL_ITEM}
            >
              <MoreHorizontal size={17} aria-hidden="true" />
            </button>
          }
        >
          <MenuItem
            icon={<Search size={15} />}
            onSelect={() => openCommandPalette()}
          >
            {t("search.label")}
          </MenuItem>
          {hasSecondaryActions && <MenuSeparator />}
          {onUsage && (
            <MenuItem icon={<BarChart3 size={15} />} onSelect={onUsage}>
              Usage
            </MenuItem>
          )}
          {onToday && (
            <MenuItem icon={<Sparkles size={15} />} onSelect={onToday}>
              Today
            </MenuItem>
          )}
          {onApprovals && (
            <MenuItem icon={<ShieldCheck size={15} />} onSelect={onApprovals}>
              Approvals
            </MenuItem>
          )}
        </Menu>
      </div>

      <div className="flex flex-col items-center gap-1.5 pb-[max(0px,env(safe-area-inset-bottom))]">
        <ThemeCycleButton tooltipSide="right" />

        <Tooltip
          side="right"
          content="Marketplace"
          description="Browse and install plugins, MCP servers & skills"
        >
          <Link
            href="/marketplace/"
            aria-label="Marketplace"
            className={RAIL_ITEM}
          >
            <Store size={17} aria-hidden="true" />
          </Link>
        </Tooltip>

        <Tooltip
          side="right"
          content="Help & Docs"
          description="Guides, keyboard shortcuts & documentation"
        >
          <Link
            href="/docs/"
            aria-label="Help & Docs"
            className={RAIL_ITEM}
          >
            <HelpCircle size={17} aria-hidden="true" />
          </Link>
        </Tooltip>

        <Tooltip
          side="right"
          content={t("sidebar.settings")}
          shortcut="Ctrl+,"
          description={
            updateAvailable
              ? `Suparagent ${latestVersion ?? ""} update available`
              : "Preferences, engines, channels & account"
          }
        >
          <Link
            href="/settings/"
            aria-label={t("sidebar.settings")}
            className={RAIL_ITEM}
          >
            <Settings size={17} aria-hidden="true" />
            {updateAvailable && (
              <span
                className="absolute right-1.5 top-1.5 size-2 rounded-full bg-accent ring-2 ring-surface"
                aria-hidden="true"
              />
            )}
          </Link>
        </Tooltip>
      </div>
    </nav>
  );
}
