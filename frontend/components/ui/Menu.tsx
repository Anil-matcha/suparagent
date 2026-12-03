"use client";

import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

// A dropdown menu: arrow keys, type-ahead, Escape and focus return come from Radix.
export function Menu({
  trigger,
  children,
  align = "end",
  onCloseAutoFocus,
  open,
  onOpenChange,
}: {
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  // Called when the menu closes and focus is about to return to the trigger. preventDefault()
  // keeps focus where it is, for an item that moves focus itself (an inline rename field).
  onCloseAutoFocus?: (event: Event) => void;
  // Optional control, for opening the menu from a right-click or the ContextMenu key.
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <RadixMenu.Root open={open} onOpenChange={onOpenChange}>
      <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={onCloseAutoFocus}
          className="z-50 min-w-44 max-w-[calc(100vw-1rem)] animate-pop-in rounded-card border border-line bg-raised p-1 text-sm text-ink shadow-lg"
        >
          {children}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

export function MenuItem({
  onSelect,
  icon,
  children,
  danger,
  disabled,
}: {
  onSelect: () => void;
  icon?: ReactNode;
  children: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <RadixMenu.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-2 outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-hover touch:py-3",
        danger && "text-danger",
      )}
    >
      {icon ? <span className="shrink-0" aria-hidden="true">{icon}</span> : null}
      {children}
    </RadixMenu.Item>
  );
}

export function MenuSeparator() {
  return <RadixMenu.Separator className="my-1 h-px bg-line" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <RadixMenu.Label className="px-2.5 py-1 text-[11px] font-medium text-muted">{children}</RadixMenu.Label>;
}

export function MenuSub({
  label,
  icon,
  children,
}: {
  label: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <RadixMenu.Sub>
      <RadixMenu.SubTrigger className="flex cursor-pointer items-center gap-2 rounded-field px-2.5 py-2 outline-none data-[state=open]:bg-hover data-[highlighted]:bg-hover touch:py-3">
        {icon ? <span className="shrink-0" aria-hidden="true">{icon}</span> : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span aria-hidden="true" className="ml-2 text-xs text-muted">›</span>
      </RadixMenu.SubTrigger>
      <RadixMenu.Portal>
        <RadixMenu.SubContent
          sideOffset={4}
          collisionPadding={8}
          className="z-50 min-w-40 max-w-[calc(100vw-1rem)] animate-pop-in rounded-card border border-line bg-raised p-1 text-sm text-ink shadow-lg"
        >
          {children}
        </RadixMenu.SubContent>
      </RadixMenu.Portal>
    </RadixMenu.Sub>
  );
}
