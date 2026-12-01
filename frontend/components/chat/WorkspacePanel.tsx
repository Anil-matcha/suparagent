"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { CalendarClock, Database, Globe, Monitor, Settings, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Agent } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/use-i18n";
import {
  CHAT_MIN_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH_KEY,
  clampPanelWidth,
  readPanelWidth,
} from "@/lib/workspace-panel-resize";
import {
  WORKSPACE_TABS,
  WORKSPACE_TAB_LABELS,
  moveWorkspaceTab,
  scrollTabsOnWheel,
  workspacePanelAriaProps,
  workspaceTabAriaProps,
  type WorkspaceTab,
} from "@/lib/workspace-panel-tabs";
import { BrowserPanel } from "./BrowserPanel";
import { WorkspaceRoutines } from "./WorkspaceRoutines";
import { DataPanel } from "./DataPanel";

const TAB_ICONS: Record<WorkspaceTab, typeof Monitor> = {
  screen: Monitor,
  routines: CalendarClock,
  browser: Globe,
  data: Database,
};

const CLOSE_BTN =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink touch:size-10";

export function WorkspacePanel({
  agent,
  agents = [],
  onSelectAgent,
  inline,
  activeTab,
  onSelectTab,
  onClose,
  onAskAgent,
  computerLive,
  screenContent,
}: {
  agent: Agent | null;
  agents?: Agent[];
  onSelectAgent?: (agentId: number) => void;
  inline: boolean;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onClose: () => void;
  onAskAgent?: (prompt: string) => void;
  computerLive?: boolean;
  screenContent: ReactNode;
}) {
  const t = useT();
  const [browserLive, setBrowserLive] = useState(false);
  const [width, setWidth] = useState<number>(() => readPanelWidth());
  const [maxWidth, setMaxWidth] = useState<number>(PANEL_MAX_WIDTH);
  const [dragging, setDragging] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const latestWidthRef = useRef(width);
  const draggingRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    latestWidthRef.current = width;
  }, [width]);

  useEffect(
    () => () => {
      if (typeof document !== "undefined") {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    },
    [],
  );

  useLayoutEffect(() => {
    if (!inline) return;
    const panel = asideRef.current;
    const row = panel?.parentElement;
    if (!panel || !row) return;
    const measure = () => {
      const chat = row.querySelector<HTMLElement>(":scope > main");
      if (!chat) return;
      const room = Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, panel.offsetWidth + chat.offsetWidth - CHAT_MIN_WIDTH));
      setMaxWidth(room);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [inline]);

  const effectiveWidth = Math.min(maxWidth, Math.max(PANEL_MIN_WIDTH, width));

  const saveWidth = (next: number) => {
    try {
      window.localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(next)));
    } catch {
      // storage unavailable
    }
  };

  const holdCursor = (held: boolean) => {
    if (typeof document === "undefined") return;
    document.body.style.cursor = held ? "col-resize" : "";
    document.body.style.userSelect = held ? "none" : "";
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = { startX: event.clientX, startWidth: effectiveWidth };
    setDragging(true);
    holdCursor(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const delta = draggingRef.current.startX - event.clientX;
    const next = Math.min(maxWidth, clampPanelWidth(draggingRef.current.startWidth + delta, maxWidth));
    latestWidthRef.current = next;
    setWidth(next);
  };

  const onPointerUp = () => {
    if (draggingRef.current) {
      draggingRef.current = null;
      setDragging(false);
      holdCursor(false);
      saveWidth(latestWidthRef.current);
    }
  };

  const onSeparatorKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      const next = Math.min(maxWidth, clampPanelWidth(effectiveWidth + 40, maxWidth));
      latestWidthRef.current = next;
      setWidth(next);
      saveWidth(next);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = Math.min(maxWidth, clampPanelWidth(effectiveWidth - 40, maxWidth));
      latestWidthRef.current = next;
      setWidth(next);
      saveWidth(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      latestWidthRef.current = maxWidth;
      setWidth(maxWidth);
      saveWidth(maxWidth);
    } else if (event.key === "End") {
      event.preventDefault();
      latestWidthRef.current = PANEL_MIN_WIDTH;
      setWidth(PANEL_MIN_WIDTH);
      saveWidth(PANEL_MIN_WIDTH);
    }
  };

  const header = (
    <header className="relative flex shrink-0 items-center justify-center px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
      {!inline ? (
        <RadixDialog.Title className="sr-only">
          {agent ? `Workspace · ${agent.name}` : "Workspace"}
        </RadixDialog.Title>
      ) : null}
      <Link
        href="/settings/engines"
        title="Computer & engine settings"
        aria-label="Computer & engine settings"
        className={cn(CLOSE_BTN, "absolute left-2 top-1/2 -translate-y-1/2")}
      >
        <Settings size={16} aria-hidden="true" />
      </Link>
      <div className="mx-9 flex min-w-0 justify-center">
        <div
          role="tablist"
          aria-label="Workspace views"
          onWheel={scrollTabsOnWheel}
          onKeyDown={(event) => moveWorkspaceTab(event, activeTab, onSelectTab)}
          className="inline-flex max-w-full touch-pan-x items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-full bg-inset p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {WORKSPACE_TABS.map((tab) => {
            const Icon = TAB_ICONS[tab];
            const selected = activeTab === tab;
            const liveDot = (tab === "screen" && computerLive) || (tab === "browser" && browserLive);
            return (
              <button
                key={tab}
                type="button"
                {...workspaceTabAriaProps(tab, selected)}
                onClick={() => onSelectTab(tab)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  selected
                    ? "bg-raised text-ink shadow-xs"
                    : "text-muted hover:text-ink",
                )}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{WORKSPACE_TAB_LABELS[tab]}</span>
                {liveDot ? (
                  <span
                    className="size-1.5 rounded-full bg-success"
                    role="img"
                    aria-label="Live"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {inline ? (
        <button
          type="button"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={onClose}
          className={cn(CLOSE_BTN, "absolute right-2 top-1/2 -translate-y-1/2")}
        >
          <X size={17} aria-hidden="true" />
        </button>
      ) : (
        <RadixDialog.Close
          aria-label={t("common.close")}
          title={t("common.close")}
          className={cn(CLOSE_BTN, "absolute right-2 top-1/2 -translate-y-1/2")}
        >
          <X size={17} aria-hidden="true" />
        </RadixDialog.Close>
      )}
    </header>
  );

  const noAgentNotice = (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted">
      <p className="text-sm font-medium text-ink">No agent selected</p>
      <p className="max-w-xs">
        {agents.length > 0
          ? "Select an agent to use its Screen, Routines, Browser, and Data workspace."
          : "Create an agent in Settings to use the workspace panel."}
      </p>
      {agents.length > 0 && onSelectAgent ? (
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          {agents.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              onClick={() => onSelectAgent(candidate.id)}
              className="cursor-pointer rounded-full border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/20"
            >
              Use {candidate.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const body = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {activeTab === "screen" && (
        <div {...workspacePanelAriaProps("screen")} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none">
          {screenContent}
        </div>
      )}
      {activeTab === "browser" && (
        <div {...workspacePanelAriaProps("browser")} className="flex min-h-0 flex-1 flex-col p-3 outline-none">
          {agent ? (
            <BrowserPanel
              key={agent.id}
              agentId={agent.id}
              agentName={agent.name}
              onLiveChange={setBrowserLive}
              onAskAgent={onAskAgent}
            />
          ) : (
            noAgentNotice
          )}
        </div>
      )}
      {activeTab === "routines" && (
        <div {...workspacePanelAriaProps("routines")} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none">
          {agent ? <WorkspaceRoutines agent={agent} /> : noAgentNotice}
        </div>
      )}
      {activeTab === "data" && (
        <div {...workspacePanelAriaProps("data")} className="flex min-h-0 flex-1 flex-col outline-none">
          {agent ? <DataPanel agentId={agent.id} agentName={agent.name} /> : noAgentNotice}
        </div>
      )}
    </div>
  );

  if (inline) {
    return (
      <aside
        ref={asideRef}
        suppressHydrationWarning
        aria-label={agent ? `Workspace · ${agent.name}` : "Workspace"}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        style={{ width: effectiveWidth }}
        className="relative flex shrink-0 flex-col border-l border-line bg-surface"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize workspace panel"
          aria-valuemin={PANEL_MIN_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={effectiveWidth}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onSeparatorKeyDown}
          className={cn(
            "absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none select-none outline-none",
            "after:absolute after:inset-y-0 after:left-[5px] after:w-0.5 after:transition-colors",
            dragging
              ? "after:bg-accent"
              : "hover:after:bg-accent/50 focus-visible:after:bg-focus",
          )}
        />
        {header}
        {body}
      </aside>
    );
  }

  return (
    <RadixDialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 animate-fade-in bg-scrim" />
        <RadixDialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-[min(32rem,100vw)] animate-inspector-in flex-col border-l border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-xl"
        >
          {header}
          {body}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
