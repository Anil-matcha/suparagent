"use client";

import { usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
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
  if (isAuthRoute(pathname)) {
    return <>{children}</>;
  }

  return (
    <div className="flex h-dvh min-h-0 w-full overflow-hidden bg-app text-ink">
      <RailSlot />
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        {children}
      </div>
    </div>
  );
}
