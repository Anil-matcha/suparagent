"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, type ReactNode } from "react";
import { NavRail } from "./NavRail";

const AUTH_PREFIXES = ["/login", "/onboarding", "/pair", "/join"];

function isAuthRoute(pathname: string): boolean {
  return AUTH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function RailSlot() {
  const pathname = usePathname() ?? "/";
  if (isAuthRoute(pathname)) return null;
  return (
    <Suspense fallback={<div className="h-full w-12 shrink-0 border-r border-line bg-surface" />}>
      <NavRail />
    </Suspense>
  );
}

/** Global persistent chrome wrapping all non-auth routes with the left NavRail. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const contentScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo(0, 0);
    }
    if (contentScrollRef.current && typeof window !== "undefined" && !window.location.hash) {
      contentScrollRef.current.scrollTop = 0;
    }
  }, [pathname]);

  if (isAuthRoute(pathname)) {
    return <>{children}</>;
  }

  return (
    <div className="fixed inset-0 flex min-h-0 overflow-hidden bg-app text-ink">
      <RailSlot />
      <div
        ref={contentScrollRef}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
      >
        {children}
      </div>
    </div>
  );
}
