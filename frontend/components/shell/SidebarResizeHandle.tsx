"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { cn } from "@/lib/cn";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  maxSidebarWidth,
  saveSidebarWidth,
} from "@/lib/sidebar-resize";

function holdPageCursor(held: boolean) {
  if (typeof document === "undefined") return;
  document.body.style.cursor = held ? "col-resize" : "";
  document.body.style.userSelect = held ? "none" : "";
}

export function SidebarResizeHandle({
  sidebarRef,
  width,
  rightPanelOpen,
  onWidthChange,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  width: number;
  rightPanelOpen: boolean;
  onWidthChange: (next: number) => void;
}) {
  const draggingRef = useRef(false);
  const latestWidthRef = useRef(width);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    latestWidthRef.current = width;
  }, [width]);

  useEffect(() => () => holdPageCursor(false), []);

  const currentMax = typeof window !== "undefined"
    ? maxSidebarWidth(window.innerWidth, rightPanelOpen)
    : 480;

  const commit = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    holdPageCursor(false);
    saveSidebarWidth(latestWidthRef.current);
  };

  return (
    <div
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={currentMax}
      aria-valuenow={width}
      tabIndex={0}
      data-sidebar-resize={dragging ? "dragging" : ""}
      className={cn(
        "absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize touch-none outline-none",
        "after:absolute after:inset-y-0 after:left-[5px] after:w-0.5 after:transition-colors",
        dragging
          ? "after:bg-accent"
          : "hover:after:bg-accent/50 focus-visible:after:bg-focus",
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        draggingRef.current = true;
        setDragging(true);
        holdPageCursor(true);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const left = sidebarRef.current?.getBoundingClientRect().left ?? 0;
        const next = clampSidebarWidth(
          event.clientX - left,
          typeof window !== "undefined" ? window.innerWidth : undefined,
          rightPanelOpen,
        );
        latestWidthRef.current = next;
        onWidthChange(next);
      }}
      onPointerUp={commit}
      onPointerCancel={commit}
      onDoubleClick={() => {
        const next = clampSidebarWidth(
          SIDEBAR_DEFAULT_WIDTH,
          typeof window !== "undefined" ? window.innerWidth : undefined,
          rightPanelOpen,
        );
        latestWidthRef.current = next;
        onWidthChange(next);
        saveSidebarWidth(next);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const delta = event.key === "ArrowRight" ? 16 : -16;
        const next = clampSidebarWidth(
          latestWidthRef.current + delta,
          typeof window !== "undefined" ? window.innerWidth : undefined,
          rightPanelOpen,
        );
        latestWidthRef.current = next;
        onWidthChange(next);
        saveSidebarWidth(next);
      }}
    />
  );
}
