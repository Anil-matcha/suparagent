// A hosted workspace that went away while a chat was open: the hosted router answers 503 with the code below
// (BL-189). Kept free of imports so it can be tested on its own.
export const WORKSPACE_OFFLINE_CODE = "sandbox_unreachable";

export function isWorkspaceOffline(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { status, code } = err as { status?: unknown; code?: unknown };
  return status === 503 && code === WORKSPACE_OFFLINE_CODE;
}
