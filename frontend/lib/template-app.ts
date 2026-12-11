import { AGENT_APPS, appLabel, type ComposioAccount } from "./connected-apps.ts";

// Bundled apps whose Composio slug reads badly as a label.
const NAMES: Record<string, string> = { twitter: "X (Twitter)" };

// The name shown for a template's one suggested app.
export function templateAppLabel(slug: string): string {
  return AGENT_APPS.find((app) => app.slug === slug)?.label ?? NAMES[slug] ?? appLabel(slug);
}

// The connected accounts of the app that are ready to use.
export function activeAccounts(accounts: ComposioAccount[] | null | undefined, slug: string): ComposioAccount[] {
  return (accounts ?? []).filter((account) => account.toolkit === slug && account.status === "ACTIVE");
}

// What to save on a new agent when the person keeps the template's app: read only, for every account of that app
// already connected. Null when there is nothing to grant yet (the app is not connected), so nothing is sent and
// nothing can be refused.
export function templateAppGrant(slug: string, accounts: ComposioAccount[] | null | undefined):
  { connector_scopes: Record<string, string>; connector_account_scopes: Record<string, string[]> } | null {
  const ready = activeAccounts(accounts, slug);
  if (ready.length === 0) return null;
  return { connector_scopes: { [slug]: "read" }, connector_account_scopes: { [slug]: ready.map((account) => account.id) } };
}
